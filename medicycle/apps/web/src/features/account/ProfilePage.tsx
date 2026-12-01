import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { areaSchema, personNameSchema, phoneSchema, type PublicUser } from '@medicycle/shared';
import { toApiError } from '../../api/client';
import { applyServerErrors } from '../../api/form-errors';
import { Banner, Button, Card, Page, TextField, useToast } from '../../components';
import { removeAvatarRequest, updateProfileRequest, uploadAvatarRequest } from '../auth/auth-api';
import { useAuthStore } from '../auth/auth-store';
import { Avatar } from './Avatar';
import { roleLabel } from './roles';
import { prepareImageForUpload } from './image-upload';

const profileFormSchema = z.object({
  name: personNameSchema,
  phone: z.union([z.literal(''), phoneSchema]),
  area: z.union([z.literal(''), areaSchema]),
});

function AvatarSection({ user }: { user: PublicUser }) {
  const setUser = useAuthStore((state) => state.setUser);
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const upload = useMutation({
    mutationFn: async (file: File) => uploadAvatarRequest(await prepareImageForUpload(file), 'avatar.jpg'),
    onSuccess: (updated) => {
      setUser(updated);
      setError(null);
      toast.show({ message: 'Profile photo updated.', variant: 'success' });
    },
    onError: (err) => setError(err instanceof Error ? err.message : 'The photo could not be uploaded.'),
  });

  const remove = useMutation({
    mutationFn: removeAvatarRequest,
    onSuccess: (updated) => {
      setUser(updated);
      setError(null);
      toast.show({ message: 'Profile photo removed.' });
    },
    onError: (err) => setError(toApiError(err).message),
  });

  return (
    <Card title="Profile photo">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar user={user} size="lg" />
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
            data-testid="avatar-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) upload.mutate(file);
            }}
          />
          <Button variant="secondary" onClick={() => fileInput.current?.click()} loading={upload.isPending}>
            {user.avatarUrl ? 'Change photo' : 'Add photo'}
          </Button>
          {user.avatarUrl && (
            <Button variant="ghost" onClick={() => remove.mutate()} loading={remove.isPending}>
              Remove photo
            </Button>
          )}
        </div>
      </div>
      {error && (
        <Banner variant="error" className="mt-3">
          {error}
        </Banner>
      )}
    </Card>
  );
}

function DetailsForm({ user }: { user: PublicUser }) {
  const setUser = useAuthStore((state) => state.setUser);
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({
    resolver: zodResolver(profileFormSchema),
    defaultValues: { name: user.name, phone: user.phone ?? '', area: user.area ?? '' },
  });

  const onSubmit = handleSubmit(async ({ name, phone, area }) => {
    setFormError(null);
    try {
      const updated = await updateProfileRequest({ name, phone: phone || null, area: area || null });
      setUser(updated);
      reset({ name: updated.name, phone: updated.phone ?? '', area: updated.area ?? '' });
      toast.show({ message: 'Profile saved.', variant: 'success' });
    } catch (error) {
      setFormError(applyServerErrors(error, setError, ['name', 'phone', 'area']));
    }
  });

  return (
    <Card title="Your details">
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        {formError && <Banner variant="error">{formError}</Banner>}
        <TextField
          label="Full name"
          autoComplete="name"
          required
          error={errors.name?.message}
          {...register('name')}
        />
        <div>
          <p className="font-medium text-ink">Email</p>
          <p className="text-ink-muted">{user.email}</p>
        </div>
        <TextField
          label="Phone (optional)"
          type="tel"
          autoComplete="tel"
          hint="Only shared when you choose to, for example during a donation handover."
          error={errors.phone?.message}
          {...register('phone')}
        />
        <TextField
          label="Area (optional)"
          autoComplete="address-level2"
          hint="Neighbourhood or city only - never your exact address."
          error={errors.area?.message}
          {...register('area')}
        />
        <div>
          <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
            Save changes
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function ProfilePage() {
  const user = useAuthStore((state) => state.user);
  if (!user) return null;
  return (
    <Page title="Profile" description={`Signed in as ${roleLabel(user.role).toLowerCase()}.`}>
      <AvatarSection user={user} />
      <DetailsForm user={user} />
    </Page>
  );
}
