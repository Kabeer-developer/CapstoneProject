import { Card, LinkButton, Page } from '../../components';

/** Password reset by email needs an email provider, which is not part of the free-tier stack yet. */
export function ForgotPasswordPage() {
  return (
    <Page title="Forgot your password?">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <Card title="Still signed in somewhere?">
          <p className="text-ink">
            If MediCycle is open on another device or browser, go to{' '}
            <strong>Settings → Change password</strong> there to set a new one.
          </p>
        </Card>
        <Card title="Signed out everywhere?">
          <p className="text-ink">
            Self-service password reset by email is not available in this pilot. Ask your MediCycle
            administrator to help you recover your account. For your security they will verify that the
            account is yours first.
          </p>
        </Card>
        <Card title="Locked out after several attempts?">
          <p className="text-ink">
            After too many wrong passwords the account is locked for a short time. Wait for the time shown on
            the sign-in page, then try again.
          </p>
        </Card>
        <div>
          <LinkButton to="/login" variant="secondary">
            Back to sign in
          </LinkButton>
        </div>
      </div>
    </Page>
  );
}
