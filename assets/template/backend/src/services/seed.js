/**
 * The seed itself: one administrator to sign in with and the reference
 * languages, plus the dev data when asked for. Idempotent, so running it twice
 * changes nothing.
 *
 * It lives here rather than in scripts/seed.js because two callers need it —
 * `npm run db:seed` and the server's own start-up when SEED_DEV_DATA=true.
 * It takes repositories and knows nothing about connections or process exit.
 */
import crypto from 'node:crypto';
import { redactUri } from '../config/env.js';
import { hashToken } from './accountTokens.js';
import { hashPassword } from './passwords.js';
import { seal } from './secretBox.js';
import { DEV_LANGUAGES, DEV_UI_TEXTS, DEV_USERS, REFERENCE_LANGUAGES } from '../../seeds/data.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Seeding is only ever allowed against a database on this machine. */
export function isLocalUri(uri) {
  try {
    return LOCAL_HOSTS.has(
      new URL(String(uri).replace(/^mongodb(\+srv)?:\/\//, 'http://')).hostname,
    );
  } catch {
    return false;
  }
}

/**
 * The one rule about where the seed may run: a database on this machine, or
 * anywhere at all once SEED_ALLOW_REMOTE says so. Returns null when seeding may
 * go ahead, or the reason it may not — the caller decides what to do about it.
 *
 * The override warns rather than staying silent: a remote seed writes the
 * generated admin, and with SEED_DEV_DATA the test accounts too, so it should
 * never pass unnoticed in a log.
 */
export function seedTargetRefusal({ uri, seedAllowRemote = false }, log = console.warn) {
  if (isLocalUri(uri)) return null;
  if (!seedAllowRemote) {
    return `refusing to seed ${redactUri(uri)}: not a local database (set SEED_ALLOW_REMOTE=true to override)`;
  }
  log(`SEED_ALLOW_REMOTE is set: seeding ${redactUri(uri)}, which is not a local database`);
  return null;
}

/**
 * The portal's own first admin. Its password comes from the environment, or is
 * generated once and printed, and is never stored anywhere else.
 *
 * `generated` is what decides whether the password is printed: one the operator
 * supplied is already in their hands, and printing it would only copy a live
 * credential into the log.
 */
export function adminFromEnv(source = process.env) {
  const chosen = source.SEED_ADMIN_PASSWORD;
  return {
    name: source.SEED_ADMIN_NAME ?? 'Portal Administrator',
    email: (source.SEED_ADMIN_EMAIL ?? 'admin@example.com').toLowerCase(),
    password: chosen ?? crypto.randomBytes(12).toString('base64url'),
    generated: !chosen,
  };
}

/** Creates the user if the address is free, and reports which happened. */
async function ensureUser(users, { name, email, password, status, expiresAt, role, twoStepRequired, twoStep }) {
  const subject = email.toLowerCase();
  if (await users.findByIdentity({ provider: 'email', subject })) return 'exists';

  await users.create({
    name,
    status,
    expiresAt,
    role,
    twoStepRequired,
    identities: [
      {
        provider: 'email',
        subject,
        // An invited account has no password until its link is redeemed.
        ...(password ? { passwordHash: await hashPassword(password) } : {}),
      },
    ],
    // A fixture with two-step on: its known secret sealed, its known backup codes hashed, as setup would store them.
    ...(twoStep
      ? { twoStep: { enabled: true, enabledAt: new Date(), secret: seal(twoStep.secret), backupCodes: twoStep.backupCodes.map(hashToken) } }
      : {}),
  });
  return 'created';
}

export async function seedDatabase({
  users,
  languages,
  uiTexts,
  devData = false,
  admin = adminFromEnv(),
  log = console.log,
} = {}) {
  // --- Reference data: the first administrator, always seeded. ---

  const adminResult = await ensureUser(users, { ...admin, role: 'admin' });
  if (adminResult !== 'created') {
    log(`admin ${admin.email} already exists, left untouched`);
  } else if (admin.generated) {
    log(`admin created: ${admin.email} / ${admin.password}`);
  } else {
    log(`admin created: ${admin.email} (password as supplied)`);
  }

  // Inserted only when missing: the portal admins' changes to a language are kept.
  const languagesCreated = await languages.insertMissing(REFERENCE_LANGUAGES);
  log(`languages: ${languagesCreated} of ${REFERENCE_LANGUAGES.length} created`);

  // --- Dev data: only when asked for, and unmistakable when present. ---

  if (!devData) {
    log('dev data: skipped (set SEED_DEV_DATA=true to load it)');
    return { admin: adminResult, languagesCreated, devUsersCreated: null };
  }

  await languages.insertMissing(DEV_LANGUAGES);
  const textsCreated = await uiTexts.insertMissing(DEV_UI_TEXTS);
  log(`dev data: ${DEV_LANGUAGES.length} disabled test language, ${textsCreated} of ${DEV_UI_TEXTS.length} test translations created`);

  const results = [];
  for (const user of DEV_USERS) {
    results.push(await ensureUser(users, user));
  }

  const created = results.filter((result) => result === 'created').length;
  log(`dev data: ${created} of ${DEV_USERS.length} test users created`);
  for (const user of DEV_USERS) {
    // Says why, for the two fixtures that deliberately cannot sign in.
    const note =
      user.status === 'disabled'
        ? ' (disabled)'
        : user.status === 'invited'
          ? ' (invited — no password until the link is redeemed)'
          : user.expiresAt
            ? ` (expired ${new Date(user.expiresAt).toISOString().slice(0, 10)})`
            : user.twoStep
              ? ` (two-step on: secret ${user.twoStep.secret})`
              : '';
    log(`  ${user.role} ${user.email} / ${user.password ?? '—'}${note}`);
  }
  log('dev data is loaded — this database is not fit for production');

  return { admin: adminResult, languagesCreated, devUsersCreated: created };
}
