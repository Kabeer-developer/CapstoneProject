import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Banner, Button, Card, EmptyState, ErrorState, LoadingState, Page, TextField } from './index';

describe('Button', () => {
  it('fires onClick and defaults to type="button"', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('is disabled and busy while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button onClick={onClick} loading>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('TextField', () => {
  it('associates label, hint and error with the input', () => {
    render(<TextField label="Medicine name" hint="As printed on the pack" error="Required" required />);
    const input = screen.getByLabelText(/Medicine name/);
    expect(input).toBeRequired();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('As printed on the pack Required');
  });

  it('is not marked invalid without an error and accepts typing', async () => {
    render(<TextField label="Batch" />);
    const input = screen.getByLabelText('Batch');
    expect(input).not.toHaveAttribute('aria-invalid');
    await userEvent.type(input, 'AB123');
    expect(input).toHaveValue('AB123');
  });
});

describe('layout components', () => {
  it('Page renders an h1 and sets the document title', () => {
    render(<Page title="Inventory">content</Page>);
    expect(screen.getByRole('heading', { level: 1, name: 'Inventory' })).toBeInTheDocument();
    expect(document.title).toBe('Inventory | MediCycle AI');
  });

  it('Card is a labelled region', () => {
    render(<Card title="Stats">body</Card>);
    expect(screen.getByRole('region', { name: 'Stats' })).toHaveTextContent('body');
  });
});

describe('state components', () => {
  it('LoadingState announces politely', () => {
    render(<LoadingState label="Loading medicines…" />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading medicines…');
  });

  it('EmptyState shows title, description and action', () => {
    render(
      <EmptyState title="No medicines yet" description="Add your first one." action={<Button>Add</Button>} />,
    );
    expect(screen.getByRole('heading', { name: 'No medicines yet' })).toBeInTheDocument();
    expect(screen.getByText('Add your first one.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });

  it('ErrorState is an alert with reference id and retry', async () => {
    const onRetry = vi.fn();
    render(<ErrorState message="Server unavailable" requestId="req-123" onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Server unavailable');
    expect(screen.getByText('Reference: req-123')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('ErrorState hides retry when no handler is given', () => {
    render(<ErrorState message="Nope" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('Banner', () => {
  it('uses alert role for errors and status role for info', () => {
    const { rerender } = render(<Banner variant="error" title="Failed" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
    rerender(<Banner variant="info" title="FYI" />);
    expect(screen.getByRole('status')).toHaveTextContent('FYI');
  });

  it('can be dismissed', async () => {
    const onDismiss = vi.fn();
    render(<Banner title="Heads up" onDismiss={onDismiss} />);
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
