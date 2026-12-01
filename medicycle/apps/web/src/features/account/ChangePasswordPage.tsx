import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { PASSWORD_MIN_LENGTH, passwordSchema } from '@medicycle/shared';
import { applyServerErrors } from '../../api/form-errors';
import { Banner, Button, Card, LinkButton, Page, TextField, useToast } from '../../components';
import { changePasswordRequest } from '../auth/auth-api';
import { useAuthStore } from '../auth/auth-store';

const changePasswordFormSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, 'Re-enter the new password'),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password different from your current one',
  });

export function ChangePasswordPage() {
  const setSession = useAuthStore((state) => state.setSession);
  const toast = useToast();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(changePasswordFormSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const onSubmit = handleSubmit(async ({ currentPassword, newPassword }) => {
    setFormError(null);
    try {
      setSession(await changePasswordRequest({ currentPassword, newPassword }));
      toast.show({
        message: 'Password changed. Your other devices have been signed out.',
        variant: 'success',
      });
      navigate('/settings', { replace: true });
    } catch (error) {
      setFormError(applyServerErrors(error, setError, ['currentPassword', 'newPassword']));
    }
  });

  return (
    <Page title="Change password">
      <Card>
        <form className="flex max-w-md flex-col gap-4" onSubmit={onSubmit} noValidate>
          <Banner variant="info">Changing your password signs you out on every other device.</Banner>
          {formError && <Banner variant="error">{formError}</Banner>}
          <TextField
            label="Current password"
            type="password"
            autoComplete="current-password"
            required
            error={errors.currentPassword?.message}
            {...register('currentPassword')}
          />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            hint={`At least ${PASSWORD_MIN_LENGTH} characters, with a letter and a number.`}
            required
            error={errors.newPassword?.message}
            {...register('newPassword')}
          />
          <TextField
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            required
            error={errors.confirmPassword?.message}
            {...register('confirmPassword')}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={isSubmitting}>
              Change password
            </Button>
            <LinkButton to="/settings" variant="ghost">
              Cancel
            </LinkButton>
          </div>
        </form>
      </Card>
    </Page>
  );
}
