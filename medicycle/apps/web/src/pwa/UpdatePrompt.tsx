import { useRegisterSW } from 'virtual:pwa-register/react';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { useToast } from '../components/toast-context';

/** Tells the user when a new version is ready instead of silently swapping code under them. */
export function UpdatePrompt() {
  const toast = useToast();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onOfflineReady() {
      toast.show({ message: 'MediCycle is ready to open even without a connection.', variant: 'success' });
    },
  });

  if (!needRefresh) return null;

  return (
    <Banner
      variant="info"
      title="A new version of MediCycle is available"
      className="mx-4 mt-3"
      actions={
        <>
          <Button size="sm" onClick={() => void updateServiceWorker(true)}>
            Update now
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setNeedRefresh(false)}>
            Later
          </Button>
        </>
      }
    >
      Update to get the latest fixes. It only takes a moment.
    </Banner>
  );
}
