export const TEST_SECRET = 'test-secret-not-used-anywhere-real';
export const TEST_IDLE_SECONDS = 60;
export const TEST_MAX_SECONDS = 2 * 3600;

// Set before anything under src/ is loaded — tokens.js reads these at import
// time. Every src/ import below therefore has to be dynamic.
process.env.AUTH_SECRET = TEST_SECRET;
process.env.SESSION_IDLE_MINUTES = String(TEST_IDLE_SECONDS / 60);
process.env.SESSION_MAX_HOURS = String(TEST_MAX_SECONDS / 3600);

/** Imports a module under src/ with the test env already in place. */
export const importSrc = (path) => import(`../src/${path}`);

/**
 * Starts the app on an ephemeral port with in-memory repositories — no
 * MongoDB, no network beyond loopback. Returns a `request` helper that takes a
 * path and fetch options, plus `close` to shut the server down.
 */
export async function startServer({ users = [], db, rateLimits, now } = {}) {
  const { createApp } = await importSrc('app.js');
  const { createUsersService } = await importSrc('services/users.js');
  const { createAccountsService } = await importSrc('services/accounts.js');
  const { createAdminUsersService } = await importSrc('services/adminUsers.js');
  const { createActivityService } = await importSrc('services/activity.js');
  const { createAuditLog } = await importSrc('services/auditLog.js');
  const { createAccountTokens } = await importSrc('services/accountTokens.js');
  const { createAccountEmails } = await importSrc('services/accountEmails.js');
  const { createTwoStepService } = await importSrc('services/twoStep.js');
  const { fakeAuditEvents, fakeAuthTokens, fakeMailer, fakeRepositories } = await import('./fakes.js');

  const repositories = await fakeRepositories({ users });
  // The real accounts service over fake storage and a recording mailer, so
  // the invitation flow under test is the real one and `mailer.sent` is where
  // a test reads the link it would have received.
  const mailer = fakeMailer();
  const authTokens = fakeAuthTokens();
  const accounts = createAccountsService({
    users: repositories.users,
    tokens: createAccountTokens({ repository: authTokens }),
    emails: createAccountEmails({ mailer, siteBaseUrl: 'https://portal.test' }),
  });

  const twoStep = createTwoStepService({
    users: repositories.users,
    settings: repositories.settings,
    portalName: 'Test Portal',
    ...(now ? { now } : {}),
  });
  const adminUsers = createAdminUsersService({ users: repositories.users, accounts, authTokens, twoStep });

  // A clock that moves a second per event, so "newest first" and paging by time
  // are testable without sleeping. No timer: reads flush, and tests can too.
  const auditEvents = fakeAuditEvents();
  let tick = 0;
  const audit = createAuditLog({
    repository: auditEvents,
    flushMs: 0,
    now: () => new Date(Date.now() - 1_000_000 + tick++ * 1000),
  });
  const activity = createActivityService({ repository: auditEvents, auditLog: audit });

  const app = createApp({
    usersService: createUsersService(repositories),
    accounts,
    adminUsers,
    twoStep,
    audit,
    activity,
    db,
    corsOrigins: ['http://localhost:4321'],
    // Every test shares one loopback address, so the real limits would have
    // tests tripping over each other's budget. The test that cares about
    // throttling asks for the real numbers itself.
    rateLimits: rateLimits ?? {
      signIn: { windowMs: 1, max: 10_000 },
      mail: { windowMs: 1, max: 10_000 },
      setPassword: { windowMs: 1, max: 10_000 },
      tokenCheck: { windowMs: 1, max: 10_000 },
      twoStep: { windowMs: 1, max: 10_000 },
    },
  });

  const server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    request: (path, options) => fetch(base + path, options),
    repositories,
    mailer,
    authTokens,
    accounts,
    twoStep,
    audit,
    auditEvents,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Convenience for JSON request bodies. */
export const postJson = (body, token) => ({
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  },
  body: JSON.stringify(body),
});

/** Logs in and returns the bearer token. */
export async function tokenFor(request, email, password) {
  const res = await request('/auth/login', postJson({ email, password }));
  return (await res.json()).token;
}

export const TRUSTED_ORIGIN = 'http://localhost:4321';

/**
 * Session tokens for the staff guards, one per role, made directly as the real
 * sign-in would make them; and `none`, a session with no role (a token from
 * before roles existed), which every ability refuses.
 */
export async function staffTokens() {
  const { createToken } = await importSrc('services/tokens.js');
  const staff = (sub, role) => createToken({ sub, name: `Test ${role}`, role });
  return {
    admin: staff('staff-admin', 'admin'),
    editor: staff('staff-editor', 'editor'),
    viewer: staff('staff-viewer', 'viewer'),
    none: createToken({ sub: 'staff-none', name: 'Test no role' }),
  };
}

/** A JSON request as a signed-in staff member, from the trusted origin. */
export const asStaff = (token, method = 'GET', body) => ({
  method,
  headers: {
    authorization: `Bearer ${token}`,
    origin: TRUSTED_ORIGIN,
    ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
  },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
});
