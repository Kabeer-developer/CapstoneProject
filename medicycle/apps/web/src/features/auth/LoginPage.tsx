import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { loginSchema } from '@medicycle/shared';
import { applyServerErrors } from '../../api/form-errors';
import { Banner, Button, Card, Page, TextField } from '../../components';
import { loginRequest } from './auth-api';
import { useAuthStore } from './auth-store';
import { safeNextPath } from './redirects';
import { startSession } from './session';

export function LoginPage() {
  const notice = useAuthStore((state) => state.notice);
  const dismissNotice = useAuthStore((state) => state.dismissNotice);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      startSession(await loginRequest(values));
      navigate(safeNextPath(params.get('next')), { replace: true });
    } catch (error) {
      setFormError(applyServerErrors(error, setError, ['email', 'password']));
    }
  });

  const registerHref = params.get('next')
    ? `/register?next=${encodeURIComponent(params.get('next')!)}`
    : '/register';

  return (
    <Page title="Sign in">
      <div className="mx-auto flex w-full max-w-md flex-col gap-4">
        {notice && (
          <Banner variant="info" onDismiss={dismissNotice}>
            {notice}
          </Banner>
        )}
        <Card>
          <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
            {formError && <Banner variant="error">{formError}</Banner>}
            <TextField
              label="Email"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              error={errors.email?.message}
              {...register('email')}
            />
            <TextField
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              error={errors.password?.message}
              {...register('password')}
            />
            <Button type="submit" loading={isSubmitting} fullWidth>
              Sign in
            </Button>
          </form>
        </Card>
        <p className="text-center text-ink-muted">
          <Link to="/forgot-password" className="font-medium text-primary underline underline-offset-2">
            Forgot your password?
          </Link>
        </p>
        <p className="text-center text-ink-muted">
          New to MediCycle?{' '}
          <Link to={registerHref} className="font-medium text-primary underline underline-offset-2">
            Create an account
          </Link>
        </p>
      </div>
    </Page>
  );
}
