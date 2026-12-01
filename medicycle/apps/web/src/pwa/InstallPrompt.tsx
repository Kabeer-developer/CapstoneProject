import { useEffect, useState } from 'react';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const INSTALL_DISMISSED_KEY = 'medicycle.installPromptDismissed';

/** Offers "Install app" on browsers that support it (Chrome/Edge/Android). */
export function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (localStorage.getItem(INSTALL_DISMISSED_KEY) === '1') return undefined;
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setDeferred(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (!deferred) return null;

  const install = async () => {
    await deferred.prompt();
    await deferred.userChoice;
    setDeferred(null);
  };

  const dismiss = () => {
    localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
    setDeferred(null);
  };

  return (
    <Banner
      variant="info"
      title="Install MediCycle"
      className="mx-4 mt-3"
      actions={
        <>
          <Button size="sm" onClick={() => void install()}>
            Install
          </Button>
          <Button size="sm" variant="ghost" onClick={dismiss}>
            Not now
          </Button>
        </>
      }
    >
      Add MediCycle to your home screen for quick access and expiry reminders.
    </Banner>
  );
}
