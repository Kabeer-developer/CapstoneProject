import bcrypt from 'bcryptjs';

let dummyHash: Promise<string> | undefined;

export function hashPassword(password: string, rounds: number): Promise<string> {
  return bcrypt.hash(password, rounds);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/**
 * Burns the same CPU time as a real check when the account does not exist, so response timing
 * does not reveal which emails are registered.
 */
export async function verifyAgainstDummy(password: string, rounds: number): Promise<false> {
  dummyHash ??= bcrypt.hash('medicycle-dummy-password-0', rounds);
  await bcrypt.compare(password, await dummyHash);
  return false;
}
