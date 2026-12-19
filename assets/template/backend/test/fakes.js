import { ConflictError } from '../src/db/errors.js';
import { hashToken } from '../src/services/accountTokens.js';
import { hashPassword } from '../src/services/passwords.js';
import { DEV_LANGUAGES, DEV_UI_TEXTS, REFERENCE_LANGUAGES } from '../seeds/data.js';
import { containsAll } from '../src/lib/search/words.js';

/**
 * In-memory stand-ins for the repositories, with the same contract as the
 * Mongoose-backed ones: plain objects in, plain objects out, ConflictError on a
 * duplicate identity. Keeping the fake at the repository boundary means the
 * service and route logic under test is the real thing.
 *
 * `users` take the seed's shape (seeds/data.js): a fixture with `twoStep`
 * holds its secret sealed and its backup codes hashed, as the seed stores them.
 * One with `memberships` and no `role` is an account from before milestone 2,
 * for the migration (`memberships: [{ organization: 'portal-team', role }]`).
 */
export async function fakeRepositories({ users = [] } = {}) {
  // secretBox reads AUTH_SECRET when it loads: imported here, after setup.js has set it.
  const { seal } = await import('../src/services/secretBox.js');

  const stored = [];
  for (const [index, user] of users.entries()) {
    stored.push({
      id: `user${index + 1}`,
      name: user.name,
      status: user.status ?? 'active',
      expiresAt: user.expiresAt ?? null,
      identities: [
        {
          provider: 'email',
          subject: user.email.toLowerCase(),
          // An invited account has no password yet, which is what stops it
          // signing in. Hashing `undefined` would throw, so it stays absent.
          ...(user.password ? { passwordHash: await hashPassword(user.password) } : {}),
        },
      ],
      ...(user.role
        ? {
            role: user.role,
            twoStepRequired: user.twoStepRequired === true,
            twoStep: user.twoStep
              ? {
                  enabled: true,
                  enabledAt: new Date(),
                  secret: seal(user.twoStep.secret),
                  pendingSecret: null,
                  backupCodes: user.twoStep.backupCodes.map(hashToken),
                  lastStep: null,
                }
              : { enabled: false, enabledAt: null },
          }
        : { memberships: user.memberships.map(({ organization, role }) => ({ role, portalTeam: organization === 'portal-team' })) }),
    });
  }

  const withSecrets = (user) =>
    user && {
      ...structuredClone(user),
      twoStepRequired: user.twoStepRequired === true,
      twoStep: {
        enabled: user.twoStep?.enabled === true,
        enabledAt: user.twoStep?.enabledAt ?? null,
        secret: user.twoStep?.secret ?? null,
        pendingSecret: user.twoStep?.pendingSecret ?? null,
        backupCodes: [...(user.twoStep?.backupCodes ?? [])],
        lastStep: user.twoStep?.lastStep ?? null,
      },
    };
  const withoutSecrets = (user) =>
    user && {
      ...withSecrets(user),
      identities: user.identities.map(({ provider, subject }) => ({ provider, subject })),
      twoStep: { enabled: user.twoStep?.enabled === true, enabledAt: user.twoStep?.enabledAt ?? null },
    };
  const byId = (id) => stored.find((user) => user.id === id);

  return {
    languages: fakeLanguagesRepository(),
    uiTexts: fakeUiTextsRepository(),
    settings: fakeSettings(),

    users: {
      stored,

      findByIdentity: async ({ provider, subject }, { withSecrets: secrets = false } = {}) => {
        const found = stored.find((user) =>
          user.identities.some(
            (identity) => identity.provider === provider && identity.subject === subject,
          ),
        );
        return (secrets ? withSecrets(found) : withoutSecrets(found)) ?? null;
      },

      findById: async (id, { withSecrets: secrets = false } = {}) => (secrets ? withSecrets(byId(id)) : withoutSecrets(byId(id))) ?? null,

      list: async ({ role, twoStepEnabled, twoStepRequired, limit = 50, skip = 0, name, email } = {}) => {
        // Case-insensitive "contains", the same semantics the real repository's
        // $regex query gives — a plain substring check, no special characters
        // in the caller's value ever treated as a pattern.
        const has = (haystack, needle) => haystack.toLowerCase().includes(needle.trim().toLowerCase());
        const emailOfUser = (user) => user.identities.find((i) => i.provider === 'email')?.subject ?? '';

        return stored
          .filter((user) => typeof role !== 'string' || user.role === role)
          .filter((user) => typeof twoStepEnabled !== 'boolean' || (user.twoStep?.enabled === true) === twoStepEnabled)
          .filter((user) => typeof twoStepRequired !== 'boolean' || (user.twoStepRequired === true) === twoStepRequired)
          .filter((user) => typeof name !== 'string' || !name.trim() || has(user.name, name))
          .filter((user) => typeof email !== 'string' || !email.trim() || has(emailOfUser(user), email))
          .sort((a, b) => a.name.localeCompare(b.name))
          .slice(skip, skip + Math.min(limit, 100))
          .map(withoutSecrets);
      },

      update: async (id, fields) => {
        const user = byId(id);
        if (!user) return null;
        Object.assign(user, fields);
        return withoutSecrets(user);
      },

      setEmail: async (id, email) => {
        const user = byId(id);
        if (!user) return null;

        const taken = stored.some(
          (other) =>
            other.id !== id &&
            other.identities.some((identity) => identity.provider === 'email' && identity.subject === email),
        );
        if (taken) throw new ConflictError();

        const identity = user.identities.find((candidate) => candidate.provider === 'email');
        identity.subject = email;
        return withoutSecrets(user);
      },

      remove: async (id) => {
        const index = stored.findIndex((user) => user.id === id);
        if (index === -1) return false;
        stored.splice(index, 1);
        return true;
      },

      reinvite: async (id) => {
        const user = byId(id);
        if (!user) return null;
        user.status = 'invited';
        for (const identity of user.identities) delete identity.passwordHash;
        return withoutSecrets(user);
      },

      countActiveAdmins: async (now = new Date()) =>
        stored.filter(
          (user) => user.role === 'admin' && user.status === 'active' && !(user.expiresAt && new Date(user.expiresAt) <= now),
        ).length,

      updateTwoStep: async (id, changes) => {
        const user = byId(id);
        if (!user) return null;
        user.twoStep ??= {};
        for (const [key, value] of Object.entries(changes)) {
          if (value === null || value === undefined) delete user.twoStep[key];
          else user.twoStep[key] = structuredClone(value);
        }
        return withoutSecrets(user);
      },

      acceptTwoStepStep: async (id, step) => {
        const user = byId(id);
        if (!user || (user.twoStep?.lastStep ?? null) !== null && user.twoStep.lastStep >= step) return false;
        user.twoStep.lastStep = step;
        return true;
      },

      spendBackupCode: async (id, codeHash) => {
        const codes = byId(id)?.twoStep?.backupCodes ?? [];
        const index = codes.indexOf(codeHash);
        if (index === -1) return false;
        codes.splice(index, 1);
        return true;
      },

      migrateLegacyRoles: async (roleFor) => {
        let migrated = 0;
        for (const user of stored) {
          if (!user.role) {
            user.role = roleFor(user.memberships ?? []);
            user.twoStep ??= { enabled: false, enabledAt: null };
            migrated += 1;
          }
          delete user.memberships;
        }
        return migrated;
      },

      create: async ({ name, identities, role, status = 'active', expiresAt = null, twoStepRequired = false, twoStep }) => {
        const taken = stored.some((user) =>
          user.identities.some((existing) =>
            identities.some(
              (identity) =>
                identity.provider === existing.provider && identity.subject === existing.subject,
            ),
          ),
        );
        if (taken) throw new ConflictError();

        const created = {
          id: `user${stored.length + 1}`,
          name,
          status,
          expiresAt,
          identities: structuredClone(identities),
          role,
          twoStepRequired,
          twoStep: twoStep ? structuredClone(twoStep) : { enabled: false, enabledAt: null },
        };
        stored.push(created);
        return withoutSecrets(created);
      },

      setPassword: async (id, { provider, subject }, passwordHash) => {
        const user = byId(id);
        const identity = user?.identities.find(
          (candidate) => candidate.provider === provider && candidate.subject === subject,
        );
        if (!identity) return null;

        identity.passwordHash = passwordHash;
        // Having a password is what activates an invitation — and only an
        // invitation: a disabled account must not re-enable itself this way.
        if (user.status === 'invited') user.status = 'active';
        return withoutSecrets(user);
      },
    },
  };
}

/** Site-wide settings in memory: one row per name, null when never saved. */
export function fakeSettings() {
  const rows = new Map();
  return {
    rows,
    get: async (name) => (rows.has(name) ? { ...rows.get(name) } : null),
    set: async (name, fields) => {
      rows.set(name, { ...rows.get(name), ...fields });
      return { ...rows.get(name) };
    },
  };
}

/**
 * The one-time links, in memory. Same contract as the Mongoose-backed
 * repository: hashes in and out, single-use redemption, and issuing retires
 * whatever was outstanding for that person and purpose.
 */
export function fakeAuthTokens() {
  const rows = [];
  return {
    rows,
    create: async (row) => {
      const created = { id: `token${rows.length + 1}`, usedAt: null, ...row };
      rows.push(created);
      return created;
    },
    findLive: async (tokenHash, now) =>
      rows.find((row) => row.tokenHash === tokenHash && !row.usedAt && row.expiresAt > now) ?? null,
    redeem: async (tokenHash, now) => {
      const row = rows.find(
        (candidate) => candidate.tokenHash === tokenHash && !candidate.usedAt && candidate.expiresAt > now,
      );
      if (!row) return null;
      row.usedAt = now;
      return row;
    },
    removeAll: async (user) => {
      let removed = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].user === user) {
          rows.splice(i, 1);
          removed += 1;
        }
      }
      return removed;
    },
    removeFor: async (user, purpose) => {
      let removed = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].user === user && rows[i].purpose === purpose) {
          rows.splice(i, 1);
          removed += 1;
        }
      }
      return removed;
    },
  };
}

/**
 * The activity log, in memory, with the same read semantics as the Mongoose
 * repository: newest first, paging by time with `before` exclusive.
 */
export function fakeAuditEvents() {
  const rows = [];
  let next = 0;
  return {
    rows,
    insertMany: async (events) => {
      for (const event of events) rows.push({ id: `event${++next}`, ...structuredClone(event) });
    },
    list: async ({ actorId, action, before, limit = 50 } = {}) => {
      return rows
        .filter((row) => typeof actorId !== 'string' || row.actor?.id === actorId)
        .filter((row) => typeof action !== 'string' || row.action === action)
        .filter((row) => !(before instanceof Date) || row.at < before)
        .sort((a, b) => b.at - a.at)
        .slice(0, Math.min(limit, 100))
        .map((row) => ({
          id: row.id,
          at: row.at,
          actor: row.actor ?? null,
          action: row.action,
          target: row.target ?? null,
          ip: row.ip ?? '',
          outcome: row.outcome,
          status: row.status ?? null,
          meta: row.meta ?? null,
        }));
    },
  };
}

/** Site notices in memory, with the repository's contract: a row per saved key. */
export function fakeNoticesRepository() {
  const rows = new Map();
  return {
    rows,
    async find(key) {
      return rows.has(key) ? structuredClone(rows.get(key)) : null;
    },
    async save(key, { text, reviewed, translations, updatedBy }) {
      const kept = translations !== undefined ? structuredClone(translations) : (rows.get(key)?.translations ?? {});
      rows.set(key, { key, text, reviewed, translations: kept, updatedBy, updatedAt: new Date() });
      return structuredClone(rows.get(key));
    },
  };
}

/**
 * Languages in memory, with the repository's contract: plain objects out, by
 * position then code, ConflictError on a taken code. `reads` counts the
 * enabled-codes queries, so the service's cache can be watched.
 */
export function fakeLanguagesRepository(initial = []) {
  const rows = initial.map((row) => structuredClone(row));
  const order = (a, b) => a.position - b.position || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
  const copy = (row) => row && structuredClone(row);
  const repository = {
    rows,
    reads: 0,
    list: async ({ enabledOnly = false } = {}) => rows.filter((row) => !enabledOnly || row.enabled).sort(order).map(copy),
    enabledCodes: async () => {
      repository.reads += 1;
      return rows.filter((row) => row.enabled).map((row) => row.code);
    },
    find: async (code) => copy(rows.find((row) => row.code === code)) ?? null,
    create: async (language) => {
      if (rows.some((row) => row.code === language.code)) throw new ConflictError();
      rows.push(structuredClone(language));
      return copy(language);
    },
    update: async (code, fields) => {
      const row = rows.find((candidate) => candidate.code === code);
      if (!row) return null;
      Object.assign(row, structuredClone(fields));
      return copy(row);
    },
    insertMissing: async (languages) => {
      const missing = languages.filter((language) => !rows.some((row) => row.code === language.code));
      rows.push(...missing.map((language) => structuredClone(language)));
      return missing.length;
    },
  };
  return repository;
}

/** Fixed-text translations in memory, with the repository's contract: one row per language and key. */
export function fakeUiTextsRepository(initial = []) {
  const rows = new Map(initial.map((row) => [`${row.lang}|${row.key}`, { ...row }]));
  return {
    rows,
    listByLang: async (lang) =>
      [...rows.values()]
        .filter((row) => row.lang === lang)
        .sort((a, b) => (a.key < b.key ? -1 : 1))
        .map(({ key, text, english }) => ({ key, text, english })),
    apply: async (lang, { upserts = [], removals = [] }) => {
      for (const { key, text, english } of upserts) rows.set(`${lang}|${key}`, { lang, key, text, english });
      for (const key of removals) rows.delete(`${lang}|${key}`);
    },
    insertMissing: async (texts) => {
      const missing = texts.filter((row) => !rows.has(`${row.lang}|${row.key}`));
      for (const row of missing) rows.set(`${row.lang}|${row.key}`, { ...row });
      return missing.length;
    },
  };
}

/** The languages a seeded dev database holds: the reference ones and the disabled test one. */
export const FIXTURE_LANGUAGES = [...REFERENCE_LANGUAGES, ...DEV_LANGUAGES];
export { DEV_UI_TEXTS as FIXTURE_UI_TEXTS };

/** Records what would have been sent, so tests can read the link out of it. */
export function fakeMailer() {
  const sent = [];
  return { sent, name: 'fake', send: async (message) => void sent.push(message) };
}

/**
 * The fixtures are the dev seed data, so what the tests run against and what a
 * dev database holds cannot drift — and both are recognisable as test data.
 */
export {
  DEV_USERS as FIXTURE_USERS,
  TEST_ADMIN,
  TEST_ADMIN_2,
  TEST_EDITOR,
  TEST_VIEWER,
  TEST_DISABLED_USER,
  TEST_EXPIRED_USER,
  TEST_INVITED_USER,
  TEST_TWO_STEP_USER,
  TEST_TWO_STEP_SECRET,
  TEST_TWO_STEP_BACKUP_CODES,
} from '../seeds/data.js';

/** The private bucket in memory; `objects` is what was stored. */
export function fakePrivateStorage() {
  const objects = new Map();
  return {
    objects,
    putObject: async (key, body, contentType) => void objects.set(key, { body: Buffer.from(body), contentType }),
    getObject: async (key) => {
      const object = objects.get(key);
      return object ? { body: Buffer.from(object.body), contentType: object.contentType, bytes: object.body.byteLength } : null;
    },
    deleteObjects: async (keys) => {
      for (const key of keys) objects.delete(key);
    },
  };
}

