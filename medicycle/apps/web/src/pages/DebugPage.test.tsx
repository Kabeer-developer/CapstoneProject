import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw/http';
import { describe, expect, it } from 'vitest';
import { server } from '../test/server';
import { renderWithProviders } from '../test/render';
import { DebugPage } from './DebugPage';

const readyBody = {
  status: 'ready',
  checks: { database: 'up' },
  version: '0.1.0',
  environment: 'development',
  timestamp: '2026-12-01T04:00:00.000Z',
};

describe('DebugPage', () => {
  it('shows a loading state, then healthy backend details', async () => {
    server.use(http.get('*/health/ready', () => HttpResponse.json(readyBody)));
    renderWithProviders(<DebugPage />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking the backend');
    expect(await screen.findByText('All systems ready')).toBeInTheDocument();
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.getByText('0.1.0')).toBeInTheDocument();
    expect(screen.getByText('development')).toBeInTheDocument();
  });

  it('shows a warning when the database is down', async () => {
    server.use(
      http.get('*/health/ready', () =>
        HttpResponse.json(
          { ...readyBody, status: 'not_ready', checks: { database: 'down' } },
          { status: 503 },
        ),
      ),
    );
    renderWithProviders(<DebugPage />);
    expect(await screen.findByText('Backend is not ready')).toBeInTheDocument();
    expect(screen.getByText('Not connected')).toBeInTheDocument();
  });

  it('shows an error with retry when the backend is unreachable, then recovers', async () => {
    server.use(http.get('*/health/ready', () => HttpResponse.error()));
    renderWithProviders(<DebugPage />);
    expect(await screen.findByText('Cannot reach the backend')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Cannot reach the server/);

    server.use(http.get('*/health/ready', () => HttpResponse.json(readyBody)));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('All systems ready')).toBeInTheDocument());
  });

  it('validates the sample form and shows a toast on success', async () => {
    server.use(http.get('*/health/ready', () => HttpResponse.json(readyBody)));
    renderWithProviders(<DebugPage />);
    const input = screen.getByLabelText('Sample medicine name');
    await userEvent.click(screen.getByRole('button', { name: 'Validate' }));
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter at least 2 characters.')).toBeInTheDocument();

    await userEvent.type(input, 'Paracetamol');
    await userEvent.click(screen.getByRole('button', { name: 'Validate' }));
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(await screen.findByText('Saved “Paracetamol”.')).toBeInTheDocument();
  });
});
