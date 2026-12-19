import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { importSrc } from './setup.js';
import { fakeRepositories } from './fakes.js';
import { DEV_LANGUAGES, DEV_UI_TEXTS, DEV_USERS, REFERENCE_LANGUAGES, TEST_TWO_STEP_BACKUP_CODES, TEST_TWO_STEP_SECRET, TEST_TWO_STEP_USER } from '../seeds/data.js';

const { adminFromEnv, isLocalUri, seedDatabase, seedTargetRefusal } =
  await importSrc('services/seed.js');

const ADMIN = { name: 'Seed Admin', email: 'seed-admin@test.invalid', password: 'seed-password' };

/** Silent by default: these tests assert on the database, not on the log. */
const run = async (repositories, options = {}) =>
  seedDatabase({ ...repositories, admin: ADMIN, log: () => {}, ...options });

describe('isLocalUri', () => {
  for (const uri of [
    'mongodb://localhost:27017',
    'mongodb://user:pass@127.0.0.1:27017/?authSource=admin',
    'mongodb://[::1]:27017',
  ]) {
    test(`accepts ${uri}`, () => assert.equal(isLocalUri(uri), true));
  }

  for (const uri of [
    'mongodb+srv://user:pass@cluster0.example.mongodb.net',
    'mongodb://10.0.0.5:27017',
    'mongodb://db.internal:27017',
  ]) {
    test(`rejects ${uri}`, () => assert.equal(isLocalUri(uri), false));
  }

  test('rejects a URI it cannot parse rather than throwing', () => {
    assert.equal(isLocalUri('not a uri'), false);
    assert.equal(isLocalUri(undefined), false);
  });
});

describe('seedTargetRefusal', () => {
  const REMOTE = 'mongodb+srv://user:hunter2@cluster0.example.mongodb.net';

  test('allows a local database without the override', () => {
    assert.equal(seedTargetRefusal({ uri: 'mongodb://localhost:27017' }), null);
  });

  test('refuses a remote database without the override', () => {
    const refusal = seedTargetRefusal({ uri: REMOTE });
    assert.match(refusal, /refusing to seed/);
    assert.match(refusal, /SEED_ALLOW_REMOTE=true to override/);
  });

  test('allows a remote database once the override is set', () => {
    assert.equal(seedTargetRefusal({ uri: REMOTE, seedAllowRemote: true }, () => {}), null);
  });

  test('warns loudly when the override is what let it through', () => {
    const warnings = [];
    seedTargetRefusal({ uri: REMOTE, seedAllowRemote: true }, (line) => warnings.push(line));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /SEED_ALLOW_REMOTE is set/);
  });

  test('stays quiet when the target was local all along', () => {
    const warnings = [];
    seedTargetRefusal(
      { uri: 'mongodb://localhost:27017', seedAllowRemote: true },
      (line) => warnings.push(line),
    );
    assert.deepEqual(warnings, []);
  });

  test('never puts credentials in the refusal or the warning', () => {
    const warnings = [];
    assert.doesNotMatch(seedTargetRefusal({ uri: REMOTE }), /hunter2/);
    seedTargetRefusal({ uri: REMOTE, seedAllowRemote: true }, (line) => warnings.push(line));
    assert.doesNotMatch(warnings[0], /hunter2/);
  });
});

describe('adminFromEnv', () => {
  test('falls back to a default name and address with a generated password', () => {
    const admin = adminFromEnv({});
    assert.equal(admin.name, 'Portal Administrator');
    assert.equal(admin.email, 'admin@example.com');
    assert.ok(admin.password.length >= 16);
    assert.equal(admin.generated, true);
  });

  test('takes the environment when it is set, and lower-cases the address', () => {
    const admin = adminFromEnv({
      SEED_ADMIN_NAME: 'Someone',
      SEED_ADMIN_EMAIL: 'Someone@Example.Test',
      SEED_ADMIN_PASSWORD: 'chosen',
    });
    assert.deepEqual(admin, {
      name: 'Someone',
      email: 'someone@example.test',
      password: 'chosen',
      generated: false,
    });
  });

  test('generates a different password each time', () => {
    assert.notEqual(adminFromEnv({}).password, adminFromEnv({}).password);
  });
});

describe('seedDatabase', () => {
  test('creates the first administrator, with the admin role', async () => {
    const repositories = await fakeRepositories();
    const summary = await run(repositories);
    assert.equal(summary.admin, 'created');
    assert.equal('organizations' in summary, false);

    const admin = await repositories.users.findByIdentity({ provider: 'email', subject: ADMIN.email });
    assert.equal(admin.name, ADMIN.name);
    assert.equal(admin.role, 'admin');
    assert.equal(admin.status, 'active');
    assert.equal(admin.twoStep.enabled, false);
  });

  test('leaves the dev data out unless it is asked for', async () => {
    const repositories = await fakeRepositories();
    const summary = await run(repositories);

    assert.equal(summary.devUsersCreated, null);
    for (const user of DEV_USERS) {
      assert.equal(
        await repositories.users.findByIdentity({ provider: 'email', subject: user.email }),
        null,
      );
    }
  });

  test('loads the test users with devData, each with its role', async () => {
    const repositories = await fakeRepositories();
    const summary = await run(repositories, { devData: true });

    assert.equal(summary.devUsersCreated, DEV_USERS.length);
    assert.deepEqual(DEV_USERS.map((user) => user.role), ['admin', 'admin', 'editor', 'viewer', 'editor', 'editor', 'editor', 'editor']);

    for (const user of DEV_USERS) {
      const stored = await repositories.users.findByIdentity({
        provider: 'email',
        subject: user.email,
      });
      assert.ok(stored, `${user.email} missing`);
      assert.equal(stored.status, user.status ?? 'active');
      assert.equal(stored.role, user.role);
      assert.equal(stored.twoStep.enabled, Boolean(user.twoStep));
    }
  });

  test('the two-step fixture holds its known secret sealed and its known backup codes hashed', async () => {
    const repositories = await fakeRepositories();
    await run(repositories, { devData: true });
    const { open } = await importSrc('services/secretBox.js');
    const { hashToken } = await importSrc('services/accountTokens.js');
    const stored = await repositories.users.findByIdentity({ provider: 'email', subject: TEST_TWO_STEP_USER.email }, { withSecrets: true });

    assert.notEqual(stored.twoStep.secret, TEST_TWO_STEP_SECRET, 'never in the clear');
    assert.equal(open(stored.twoStep.secret), TEST_TWO_STEP_SECRET);
    assert.deepEqual(stored.twoStep.backupCodes, TEST_TWO_STEP_BACKUP_CODES.map(hashToken));
    assert.equal(TEST_TWO_STEP_BACKUP_CODES.length, 10);
    for (const code of TEST_TWO_STEP_BACKUP_CODES) assert.match(code, /^[a-z0-9]{4}-[a-z0-9]{4}$/);
  });

  test('is idempotent: a second run creates nobody', async () => {
    const repositories = await fakeRepositories();
    await run(repositories, { devData: true });
    const second = await run(repositories, { devData: true });

    assert.equal(second.admin, 'exists');
    assert.equal(second.devUsersCreated, 0);
    assert.equal(repositories.users.stored.length, 1 + DEV_USERS.length);
  });

  test('stores the admin password hashed, never in the clear', async () => {
    const repositories = await fakeRepositories();
    await run(repositories);

    const { verifyPassword } = await importSrc('services/passwords.js');
    const admin = await repositories.users.findByIdentity(
      { provider: 'email', subject: ADMIN.email },
      { withSecrets: true },
    );
    const [identity] = admin.identities;
    assert.notEqual(identity.passwordHash, ADMIN.password);
    assert.equal(await verifyPassword(ADMIN.password, identity.passwordHash), true);
  });

  test('reports what it did on the log it is given', async () => {
    const repositories = await fakeRepositories();
    const lines = [];
    await run(repositories, { devData: false, log: (line) => lines.push(line) });

    assert.ok(lines.some((line) => line.includes(`admin created: ${ADMIN.email}`)));
    assert.ok(lines.some((line) => line.includes('dev data: skipped')));
  });

  test('prints a password it generated itself, so the operator can sign in', async () => {
    const repositories = await fakeRepositories();
    const lines = [];
    const admin = { ...ADMIN, generated: true };
    await run(repositories, { devData: false, admin, log: (line) => lines.push(line) });

    assert.ok(lines.some((line) => line.includes(`${admin.email} / ${admin.password}`)));
  });

  test('never prints a password the operator supplied, which would only leak it', async () => {
    const repositories = await fakeRepositories();
    const lines = [];
    await run(repositories, { devData: false, log: (line) => lines.push(line) });

    assert.ok(lines.some((line) => line.includes(`admin created: ${ADMIN.email}`)));
    assert.equal(
      lines.some((line) => line.includes(ADMIN.password)),
      false,
    );
  });

  test('inserts the reference languages, English enabled and first, and no dev language or text without devData', async () => {
    const repositories = await fakeRepositories();
    const summary = await run(repositories);
    assert.equal(summary.languagesCreated, REFERENCE_LANGUAGES.length);
    const languages = await repositories.languages.list();
    assert.deepEqual(languages.map((language) => language.code), ['en', 'ar', 'hi']);
    assert.deepEqual(languages[0], { code: 'en', name: 'English', englishName: 'English', dir: 'ltr', enabled: true, position: 0, font: null });
    assert.equal(languages[1].dir, 'rtl');
    assert.equal(repositories.uiTexts.rows.size, 0);
  });

  test('a second run inserts no language again and keeps the admins\' changes', async () => {
    const repositories = await fakeRepositories();
    await run(repositories, { devData: true });
    await repositories.languages.update('ar', { enabled: false, name: 'عربي' });
    await repositories.uiTexts.apply('hi', { upserts: [{ key: 'common.login', text: 'साइन इन', english: 'Login' }] });

    const second = await run(repositories, { devData: true });
    assert.equal(second.languagesCreated, 0);
    assert.equal(repositories.languages.rows.length, REFERENCE_LANGUAGES.length + DEV_LANGUAGES.length);
    const arabic = await repositories.languages.find('ar');
    assert.deepEqual([arabic.enabled, arabic.name], [false, 'عربي']);
    assert.equal((await repositories.uiTexts.listByLang('hi')).find((row) => row.key === 'common.login').text, 'साइन इन');
  });

  test('devData adds the disabled test language and the test translations, each with its English', async () => {
    const repositories = await fakeRepositories();
    await run(repositories, { devData: true });
    assert.equal((await repositories.languages.find('fr')).enabled, false);
    assert.equal(repositories.uiTexts.rows.size, DEV_UI_TEXTS.length);
    const login = (await repositories.uiTexts.listByLang('ar')).find((row) => row.key === 'common.login');
    assert.deepEqual(login, { key: 'common.login', text: 'تسجيل الدخول', english: 'Login' });
  });
});
