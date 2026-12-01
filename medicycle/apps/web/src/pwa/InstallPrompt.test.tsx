import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { INSTALL_DISMISSED_KEY, InstallPrompt } from './InstallPrompt';

function fireInstallPrompt() {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: string }>;
  };
  event.prompt = vi.fn(() => Promise.resolve());
  event.userChoice = Promise.resolve({ outcome: 'accepted' });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

describe('InstallPrompt', () => {
  it('renders nothing until the browser offers installation', () => {
    render(<InstallPrompt />);
    expect(screen.queryByText('Install MediCycle')).not.toBeInTheDocument();
  });

  it('offers installation and calls the browser prompt', async () => {
    render(<InstallPrompt />);
    const event = fireInstallPrompt();
    expect(event.defaultPrevented).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Install' }));
    expect(event.prompt).toHaveBeenCalledOnce();
    expect(screen.queryByText('Install MediCycle')).not.toBeInTheDocument();
  });

  it('remembers "Not now"', async () => {
    const { unmount } = render(<InstallPrompt />);
    fireInstallPrompt();
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe('1');
    unmount();

    render(<InstallPrompt />);
    fireInstallPrompt();
    expect(screen.queryByText('Install MediCycle')).not.toBeInTheDocument();
  });
});
