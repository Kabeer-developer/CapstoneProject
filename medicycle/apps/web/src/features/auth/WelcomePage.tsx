import { Card, LinkButton, Page } from '../../components';

const FEATURES = [
  'Track household and organization medicines in one place.',
  'Get reminders before medicines expire so less goes to waste.',
  'Scan medicine packs with AI-assisted reading that you always confirm.',
  'Donate eligible, unexpired medicines through a verified marketplace with secure QR handover.',
];

export function WelcomePage() {
  return (
    <Page
      title="Welcome to MediCycle AI"
      description="Manage medicines, prevent waste, and share safely with your community."
      actions={
        <>
          <LinkButton to="/register">Create account</LinkButton>
          <LinkButton to="/login" variant="secondary">
            Sign in
          </LinkButton>
        </>
      }
    >
      <Card title="What MediCycle helps you do">
        <ul className="list-disc space-y-1 pl-5 text-ink">
          {FEATURES.map((feature) => (
            <li key={feature}>{feature}</li>
          ))}
        </ul>
      </Card>
      <Card title="Safety first">
        <p className="text-ink">
          Safety rules decide what can be donated. AI only helps read labels and suggest actions, and you
          always confirm what it finds.
        </p>
      </Card>
    </Page>
  );
}
