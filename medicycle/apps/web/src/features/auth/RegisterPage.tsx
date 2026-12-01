import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { PASSWORD_MIN_LENGTH, emailSchema, passwordSchema, personNameSchema } from '@medicycle/shared';
import { applyServerErrors } from '../../api/form-errors';
import { Banner, Button, Card, Page, TextField } from '../../components';
import { registerRequest } from './auth-api';
import { safeNextPath } from './redirects';
import { startSession } from './session';

const registerFormSchema = z
  .object({
    name: personNameSchema,
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string().min(1, 'Re-enter your password'),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export function RegisterPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(registerFormSchema),
    defaultValues: { name: '', email: '', password: '', confirmPassword: '' },
  });

  const onSubmit = handleSubmit(async ({ name, email, password }) => {
    setFormError(null);
    try {
      startSession(await registerRequest({ name, email, password }));
      navigate(safeNextPath(params.get('next')), { replace: true });
    } catch (error) {
      setFormError(applyServerErrors(error, setError, ['name', 'email', 'password']));
    }
  });

  return (
    <Page title="Create your account">
      <div className="mx-auto flex w-full max-w-md flex-col gap-4">
        <Card>
          <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
            {formError && <Banner variant="error">{formError}</Banner>}
            <TextField
              label="Full name"
              autoComplete="name"
              required
              error={errors.name?.message}
              {...register('name')}
            />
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
              autoComplete="new-password"
              hint={`At least ${PASSWORD_MIN_LENGTH} characters, with a letter and a number.`}
              required
              error={errors.password?.message}
              {...register('password')}
            />
            <TextField
              label="Confirm password"
              type="password"
              autoComplete="new-password"
              required
              error={errors.confirmPassword?.message}
              {...register('confirmPassword')}
            />
            <Button type="submit" loading={isSubmitting} fullWidth>
              Create account
            </Button>
          </form>
        </Card>
        <p className="text-center text-ink-muted">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-primary underline underline-offset-2">
            Sign in
          </Link>
        </p>
      </div>
    </Page>
  );
}
