const ROLE_LABELS: Record<string, string> = {
  USER: 'Member',
  ORG_MEMBER: 'Organization member',
  ORG_ADMIN: 'Organization admin',
  ADMIN: 'Administrator',
  SUPERADMIN: 'Super administrator',
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}
