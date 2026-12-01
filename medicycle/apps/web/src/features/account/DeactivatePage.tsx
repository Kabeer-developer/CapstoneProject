import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import {
  DEACTIVATE_CONFIRMATION,
  deactivateAccountSchema,
  type DeactivateAccountInput,
} from '@medicycle/shared';
import { applyServerErrors } from '../../api/form-errors';
import { Banner, Button, Card, LinkButton, Modal, Page, TextField } from '../../components';
import { deactivateRequest } from '../auth/auth-api';
import { endSession } from '../auth/session';

export function DeactivatePage() {
  const navigate = useNavigate();
  const [pending, setPending] = useState<DeactivateAccountInput | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(deactivateAccountSchema),
    defaultValues: { password: '', confirmation: '' as typeof DEACTIVATE_CONFIRMATION },
  });

  const confirm = async () => {
    if (!pending) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await deactivateRequest(pending);
      endSession('Your account has been deactivated. Contact support if you want to use MediCycle again.');
      navigate('/login', { replace: true });
    } catch (error) {
      setPending(null);
      setFormError(applyServerErrors(error, setError, ['password', 'confirmation']));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Page title="Deactivate account">
      <Card>
        <div className="flex max-w-xl flex-col gap-4">
          <Banner variant="warning" title="This signs you out everywhere">
            You will not be able to sign in again. Your medicines and history are kept but hidden. To use
            MediCycle again later, contact support.
          </Banner>
          <form
            className="flex flex-col gap-4"
            onSubmit={handleSubmit((values) => setPending(values))}
            noValidate
          >
            {formError && <Banner variant="error">{formError}</Banner>}
            <TextField
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              error={errors.password?.message}
              {...register('password')}
            />
            <TextField
              label={`Type ${DEACTIVATE_CONFIRMATION} to confirm`}
              autoComplete="off"
              autoCapitalize="characters"
              required
              error={errors.confirmation?.message}
              {...register('confirmation')}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger">
                Deactivate account
              </Button>
              <LinkButton to="/settings" variant="ghost">
                Cancel
              </LinkButton>
            </div>
          </form>
        </div>
      </Card>
      <Modal
        open={pending !== null}
        onClose={() => setPending(null)}
        title="Deactivate your account?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPending(null)}>
              Keep my account
            </Button>
            <Button variant="danger" loading={submitting} onClick={() => void confirm()}>
              Yes, deactivate
            </Button>
          </>
        }
      >
        This cannot be undone from the app.
      </Modal>
    </Page>
  );
}
