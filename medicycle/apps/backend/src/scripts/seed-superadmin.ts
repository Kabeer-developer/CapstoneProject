/**
 * Creates (or promotes) the first SUPERADMIN. Privileged roles can never be obtained through the API.
 *
 *   SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_NAME="Your Name" SEED_ADMIN_PASSWORD=... \
 *     npm run seed:superadmin -w @medicycle/backend
 *
 * If the email already belongs to a user, that user is promoted to SUPERADMIN and re-activated
 * (the password is left unchanged).
 */
import { emailSchema, passwordSchema, personNameSchema } from '@medicycle/shared';
import { z } from 'zod';
import { loadEnvFile, parseEnv } from '../config/env.js';
import { connectWithRetry, disconnectDatabase } from '../db/mongo.js';
import { createLogger } from '../lib/logger.js';
import { AuditService } from '../modules/audit/audit.service.js';
import { hashPassword } from '../modules/auth/passwords.js';
import { User } from '../modules/users/user.model.js';

const seedSchema = z.object({
  SEED_ADMIN_EMAIL: emailSchema,
  SEED_ADMIN_NAME: personNameSchema.default('Platform Admin'),
  SEED_ADMIN_PASSWORD: passwordSchema.optional(),
});

async function main(): Promise<void> {
  loadEnvFile();
  const env = parseEnv();
  const seed = seedSchema.safeParse(process.env);
  if (!seed.success) {
    console.error('Invalid seed input:');
    for (const issue of seed.error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    process.exit(1);
  }
  const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_NAME: name, SEED_ADMIN_PASSWORD: password } = seed.data;

  await connectWithRetry(env.MONGODB_URI, createLogger({ level: 'error' }), { maxAttempts: 3 });
  const audit = new AuditService(env, createLogger({ level: 'error' }));
  try {
    const existing = await User.findOne({ email });
    if (existing) {
      await User.updateOne(
        { _id: existing._id },
        { $set: { role: 'SUPERADMIN', status: 'active', suspendedAt: null, suspensionReason: null } },
      );
      await audit.append({
        action: 'admin.superadmin.seeded',
        subjectUserId: existing._id,
        metadata: { mode: 'promoted', previousRole: existing.role, via: 'cli' },
      });
      console.log(`Promoted existing user ${email} to SUPERADMIN.`);
      return;
    }
    if (!password) {
      console.error('SEED_ADMIN_PASSWORD is required to create a new account.');
      process.exitCode = 1;
      return;
    }
    const created = await User.create({
      name,
      email,
      role: 'SUPERADMIN',
      passwordHash: await hashPassword(password, env.BCRYPT_ROUNDS),
    });
    await audit.append({
      action: 'admin.superadmin.seeded',
      subjectUserId: created._id,
      metadata: { mode: 'created', via: 'cli' },
    });
    console.log(`Created SUPERADMIN ${email}.`);
  } finally {
    await disconnectDatabase();
  }
}

await main();
