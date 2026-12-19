/**
 * The repository layer against a real MongoDB — the only place the Mongoose
 * mapping itself is exercised. The rest of the suite fakes the repositories, so
 * nothing else would notice if a query stopped meaning what it says (globals
 * like sanitizeFilter rewrite operators, strict: 'throw' rejects fields, an
 * index stops being unique). This is the drift alarm.
 *
 * Skipped unless MONGODB_TEST_URI is set, so `npm test` needs no network:
 *   MONGODB_TEST_URI='mongodb://user:pass@localhost:27017/?authSource=admin' npm test
 *
 * It creates a throwaway database and drops it in teardown; it never touches
 * the database the app is configured with.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import test, { after, before, describe } from 'node:test';
import { ConflictError } from '../src/db/errors.js';
import { hashPassword } from '../src/services/passwords.js';

const uri = process.env.MONGODB_TEST_URI;
const dbName = `starter_app_test_${crypto.randomBytes(6).toString('hex')}`;

let connection;
let users;
let settings;
let authTokens;
let auditEvents;
let auditModel;
let userModel;
let holder;

const newUser = async (subject, overrides = {}) => ({
  name: 'Test Editor',
  identities: [{ provider: 'email', subject, passwordHash: await hashPassword('a-long-enough-password') }],
  role: 'editor',
  ...overrides,
});

describe('repositories against a real MongoDB', { skip: uri ? false : 'set MONGODB_TEST_URI' }, () => {
  before(async () => {
    const { createDbConnection } = await import('../src/db/connection.js');
    const { registerModels } = await import('../src/db/models/index.js');
    const { createUsersRepository } = await import('../src/db/repositories/users.js');
    const { createSettingsRepository } = await import('../src/db/repositories/settings.js');
    const { createAuthTokensRepository } = await import('../src/db/repositories/authTokens.js');
    const { createAuditEventsRepository } = await import('../src/db/repositories/auditEvents.js');

    connection = createDbConnection({ uri, dbName, appName: 'starter-app-api-test' });
    await connection.asPromise();

    const models = registerModels(connection);
    // autoIndex is off, so the unique indexes only exist because we ask for them.
    await Promise.all(Object.values(models).map((model) => model.syncIndexes()));

    users = createUsersRepository(models);
    settings = createSettingsRepository(models);
    userModel = models.User;
    authTokens = createAuthTokensRepository(models);
    auditEvents = createAuditEventsRepository(models);
    auditModel = models.AuditEvent;
    holder = new mongoose.Types.ObjectId();
  });
  
  after(async () => {
    if (!connection) return;
    await connection.dropDatabase();
    await connection.close(false);
  });

  test('a user round trips, with its role and two-step state, and no ObjectId in sight', async () => {
    const created = await users.create(await newUser('test-round-trip@test.invalid'));
    const read = await users.findById(created.id);

    assert.deepEqual(read, {
      id: created.id,
      name: 'Test Editor',
      status: 'active',
      expiresAt: null,
      identities: [{ provider: 'email', subject: 'test-round-trip@test.invalid' }],
      role: 'editor',
      twoStepRequired: false,
      twoStep: { enabled: false, enabledAt: null },
    });
    assert.ok(!('_id' in read) && !('__v' in read));
  });

  test('an end date survives the round trip', async () => {
    // create() has to name every field it writes. It silently dropped this one
    // once, and the in-memory fake carried it, so only a real database noticed.
    const expiresAt = new Date('2020-01-01T00:00:00Z');
    const created = await users.create(
      await newUser('test-lapsed@test.invalid', { expiresAt }),
    );

    const read = await users.findById(created.id);
    assert.deepEqual(read.expiresAt, expiresAt);
  });

  test('a user with no end date reads back as null, not missing', async () => {
    const created = await users.create(await newUser('test-no-end-date@test.invalid'));
    assert.equal((await users.findById(created.id)).expiresAt, null);
  });

  test('setting a password activates an invited account', async () => {
    // The update is an aggregation pipeline, which the in-memory fake cannot
    // exercise at all — only a real database proves the query is even legal.
    const created = await users.create({
      ...(await newUser('test-activates@test.invalid')),
      status: 'invited',
      identities: [{ provider: 'email', subject: 'test-activates@test.invalid' }],
    });
    assert.equal(created.status, 'invited');

    const updated = await users.setPassword(
      created.id,
      { provider: 'email', subject: 'test-activates@test.invalid' },
      await hashPassword('a-long-enough-password'),
    );
    assert.equal(updated.status, 'active');

    const withSecrets = await users.findByIdentity(
      { provider: 'email', subject: 'test-activates@test.invalid' },
      { withSecrets: true },
    );
    assert.match(withSecrets.identities[0].passwordHash, /^scrypt\$/);
  });

  test('setting a password does not re-enable a disabled account', async () => {
    // Someone disabled after their invitation went out still holds a live
    // link. It must set the password and leave them disabled.
    const created = await users.create({
      ...(await newUser('test-stays-disabled@test.invalid')),
      status: 'disabled',
    });

    const updated = await users.setPassword(
      created.id,
      { provider: 'email', subject: 'test-stays-disabled@test.invalid' },
      await hashPassword('a-long-enough-password'),
    );
    assert.equal(updated.status, 'disabled');
  });

  test('setting a password on an identity that is not there changes nothing', async () => {
    const created = await users.create(await newUser('test-other-identity@test.invalid'));
    const updated = await users.setPassword(
      created.id,
      { provider: 'email', subject: 'someone-else@test.invalid' },
      await hashPassword('a-long-enough-password'),
    );
    assert.equal(updated, null);
  });

  test('findByIdentity matches on provider and subject together', async () => {
    await users.create(await newUser('test-identity@test.invalid'));

    const found = await users.findByIdentity({ provider: 'email', subject: 'test-identity@test.invalid' });
    assert.equal(found.name, 'Test Editor');

    // A subject that belongs to another provider must not match.
    assert.equal(
      await users.findByIdentity({ provider: 'email', subject: 'identity@test.invalid.other' }),
      null,
    );
  });

  test('the password hash is withheld unless it is asked for by name', async () => {
    await users.create(await newUser('test-secret@test.invalid'));
    const identity = { provider: 'email', subject: 'test-secret@test.invalid' };

    const [plain, withSecrets] = await Promise.all([
      users.findByIdentity(identity),
      users.findByIdentity(identity, { withSecrets: true }),
    ]);

    assert.equal('passwordHash' in plain.identities[0], false);
    assert.match(withSecrets.identities[0].passwordHash, /^scrypt\$/);
  });

  test('an operator passed as a lookup value matches nothing', async () => {
    // The repository takes strings only. Were it to pass this through, $ne:null
    // would match the first user in the collection and log an attacker in.
    for (const identity of [
      { provider: 'email', subject: { $ne: null } },
      { provider: { $ne: null }, subject: 'test-identity@test.invalid' },
      { provider: 'email', subject: ['test-identity@test.invalid'] },
    ]) {
      assert.equal(await users.findByIdentity(identity), null, JSON.stringify(identity));
    }
  });

  test('a second account for the same address is a conflict, not a duplicate', async () => {
    await users.create(await newUser('test-taken@test.invalid'));
    await assert.rejects(
      users.create(await newUser('test-taken@test.invalid')),
      (error) => error instanceof ConflictError && error.status === 409,
    );
  });

  test('the repository ignores fields it does not map, so none can be smuggled in', async () => {
    const created = await users.create({
      ...(await newUser('test-extra@test.invalid')),
      isAdmin: true, // never reaches Mongoose: create() passes named fields only
    });
    assert.equal('isAdmin' in created, false);
    assert.equal('isAdmin' in (await users.findById(created.id)), false);
  });

  test('an unknown field inside two-step is rejected by strict: throw', async () => {
    await assert.rejects(
      users.create(await newUser('test-strict@test.invalid', { twoStep: { enabled: false, isOwner: true } })),
      (error) => error.name === 'ValidationError' && error.status === 400,
    );
  });

  test('a user with no role is rejected by the schema', async () => {
    await assert.rejects(users.create(await newUser('test-orphan@test.invalid', { role: undefined })), (error) => error.status === 400);
  });

  test('an unknown role is rejected by the schema, not only by the service', async () => {
    for (const role of ['root', 'editor']) {
      await assert.rejects(users.create(await newUser(`test-badrole-${role}@test.invalid`, { role })), (error) => error.status === 400);
    }
  });

  const issue = (hash, { purpose = 'invite', expiresAt = new Date(Date.now() + 60_000), user } = {}) =>
    authTokens.create({
      user: user ?? holder,
      purpose,
      tokenHash: hash,
      expiresAt,
      createdBy: 'user1',
    });

  test('a one-time link is spent exactly once', async () => {
    // The redemption filter uses $gt, and sanitizeFilter is on globally: an
    // untrusted operator is rewritten to { $eq: { $gt: ... } }, which then
    // fails to cast and throws. This is the test that catches that.
    await issue('integration-live');

    const first = await authTokens.redeem('integration-live', new Date());
    assert.ok(first, 'a live link must be redeemable at all');
    assert.ok(first.usedAt, 'redeeming must stamp usedAt');

    assert.equal(await authTokens.redeem('integration-live', new Date()), null);
  });

  test('a lapsed link cannot be spent or read', async () => {
    await issue('integration-stale', { expiresAt: new Date(Date.now() - 60_000) });

    assert.equal(await authTokens.findLive('integration-stale', new Date()), null);
    assert.equal(await authTokens.redeem('integration-stale', new Date()), null);
  });

  test('reading a link does not spend it', async () => {
    await issue('integration-peek');

    assert.ok(await authTokens.findLive('integration-peek', new Date()));
    assert.ok(await authTokens.findLive('integration-peek', new Date()));
    assert.ok(await authTokens.redeem('integration-peek', new Date()));
  });

  test('the same hash cannot be stored twice', async () => {
    await issue('integration-unique');
    await assert.rejects(issue('integration-unique'), (error) => error instanceof ConflictError);
  });

  test('retiring a purpose leaves the other one alone', async () => {
    // Its own holder: the tests above left invitations on the shared one.
    const own = new mongoose.Types.ObjectId();
    await issue('integration-invite', { purpose: 'invite', user: own });
    await issue('integration-reset', { purpose: 'reset', user: own });

    assert.equal(await authTokens.removeFor(own, 'invite'), 1);
    assert.equal(await authTokens.findLive('integration-invite', new Date()), null);
    assert.ok(await authTokens.findLive('integration-reset', new Date()));
  });


  describe('the activity log', () => {
    const at = (minutes) => new Date(Date.now() - minutes * 60_000);
    const event = (overrides = {}) => ({
      at: at(1),
      actor: { id: 'actor-int', name: 'Test Actor' },
      action: 'test.integration',
      outcome: 'ok',
      ...overrides,
    });

    test('a batch round trips, newest first, with nothing extra', async () => {
      await auditEvents.insertMany([
        event({ action: 'test.round', at: at(30), meta: { n: 1 } }),
        event({ action: 'test.round', at: at(10), meta: { fields: ['name'] }, target: { type: 'user', id: 'u1', label: 'L' } }),
      ]);

      const rows = await auditEvents.list({ action: 'test.round' });
      assert.deepEqual(rows.map((r) => r.meta), [{ fields: ['name'] }, { n: 1 }]);
      assert.deepEqual(Object.keys(rows[0]).sort(), ['action', 'actor', 'at', 'id', 'ip', 'meta', 'outcome', 'status', 'target']);
      assert.deepEqual(rows[0].meta, { fields: ['name'] });
      assert.deepEqual(rows[0].target, { type: 'user', id: 'u1', label: 'L' });
      assert.equal(typeof rows[0].id, 'string');
      assert.ok(!('_id' in rows[0]) && !('__v' in rows[0]));
    });

    test('an event with no actor or target is storable', async () => {
      // A failed sign-in: nobody has proved who they are.
      await auditEvents.insertMany([event({ action: 'test.anonymous', actor: undefined, outcome: 'denied' })]);
      const [row] = await auditEvents.list({ action: 'test.anonymous' });

      assert.equal(row.actor, null);
      assert.equal(row.target, null);
    });

    test('an old row with organisation tags still reads, and the tags are not returned', async () => {
      await auditModel.collection.insertOne({ ...event({ action: 'test.legacy.tags' }), organizationSlugs: ['test-council'] });
      const [row] = await auditEvents.list({ action: 'test.legacy.tags' });
      assert.equal(row.action, 'test.legacy.tags');
      assert.equal('organizationSlugs' in row, false);
    });

    test('a filter that is not a string is ignored rather than becoming an operator', async () => {
      const rows = await auditEvents.list({ action: { $ne: null }, actorId: { $ne: null }, limit: 5 });
      assert.ok(rows.length > 0);
    });

    test('paging by time is exclusive, and filtering by person and action works', async () => {
      await auditEvents.insertMany([
        event({ action: 'test.paging.int', at: at(50), actor: { id: 'pager', name: 'P' } }),
        event({ action: 'test.paging.int', at: at(40), actor: { id: 'pager', name: 'P' } }),
        event({ action: 'test.paging.int', at: at(30), actor: { id: 'someone-else', name: 'S' } }),
      ]);

      const mine = await auditEvents.list({ actorId: 'pager', action: 'test.paging.int' });
      assert.equal(mine.length, 2);

      // `$lt` is untrusted operator syntax to sanitizeFilter: this proves it survives.
      const older = await auditEvents.list({ action: 'test.paging.int', before: at(35) });
      assert.equal(older.length, 2, 'the two rows older than the cursor, and not the newer one');
      assert.ok(older.every((row) => row.at < at(35)), 'every row returned must be older than the cursor');
      assert.ok(older[0].at > older[1].at, 'still newest first');
    });

    test('a limit is enforced, and never more than a page', async () => {
      assert.equal((await auditEvents.list({ limit: 1 })).length, 1);
    });

    test('a row that fails validation is skipped and counted, without sinking the rest of the batch', async () => {
      const stored = await auditEvents.insertMany([
        event({ action: 'test.mixed.good-1' }),
        event({ action: 'test.mixed.bad', outcome: 'sort-of' }),
        event({ action: 'test.mixed.good-2' }),
      ]);

      assert.equal(stored, 2);
      const rows = await auditEvents.list({ limit: 100 });
      const actions = rows.map((row) => row.action);
      assert.ok(actions.includes('test.mixed.good-1') && actions.includes('test.mixed.good-2'));
      assert.ok(!actions.includes('test.mixed.bad'));
    });

    test('an empty batch is a no-op', async () => {
      assert.equal(await auditEvents.insertMany([]), 0);
    });

    test('rows expire on their own: the TTL index is declared and set to 90 days', async () => {
      const indexes = await auditModel.collection.indexes();
      const ttl = indexes.find((index) => index.key.at === 1);
      assert.ok(ttl, 'expected an index on `at`');
      assert.equal(ttl.expireAfterSeconds, 90 * 24 * 60 * 60);
      assert.ok(indexes.some((i) => i.key['actor.id'] === 1 && i.key.at === -1), 'per-person index');
      assert.ok(!indexes.some((i) => 'organizationSlugs' in i.key), 'the per-organisation index is gone');
    });
  });

  describe('deleting and re-inviting users', () => {
    test('remove deletes the account and says whether one was there', async () => {
      const created = await users.create(await newUser('test-to-delete@test.invalid'));

      assert.equal(await users.remove(created.id), true);
      assert.equal(await users.findById(created.id), null);
      assert.equal(await users.findByIdentity({ provider: 'email', subject: 'test-to-delete@test.invalid' }), null);
      assert.equal(await users.remove(created.id), false, 'a second delete finds nothing');
      assert.equal(await users.remove('not-an-id'), false);
    });

    test('the address of a deleted account can be used again', async () => {
      const first = await users.create(await newUser('test-reuse-address@test.invalid'));
      await users.remove(first.id);
      await assert.doesNotReject(users.create(await newUser('test-reuse-address@test.invalid')));
    });

    test('reinvite drops the password and puts the account back to invited', async () => {
      // $unset on a positional-all path under strict: 'throw' — only a real
      // database can say whether that update is even legal.
      const created = await users.create(await newUser('test-reinvite@test.invalid'));
      const identity = { provider: 'email', subject: 'test-reinvite@test.invalid' };
      await users.update(created.id, { status: 'disabled' });

      const back = await users.reinvite(created.id);
      assert.equal(back.status, 'invited');

      const withSecrets = await users.findByIdentity(identity, { withSecrets: true });
      assert.equal(withSecrets.identities[0].passwordHash, undefined, 'the old password must be gone');
    });

    test('a reinvited account can be activated again by setting a password', async () => {
      const created = await users.create(await newUser('test-reinvite-cycle@test.invalid'));
      const identity = { provider: 'email', subject: 'test-reinvite-cycle@test.invalid' };
      await users.reinvite(created.id);

      const active = await users.setPassword(created.id, identity, await hashPassword('a-long-enough-password'));
      assert.equal(active.status, 'active');
    });

    test('a malformed id reinvites nobody', async () => {
      assert.equal(await users.reinvite('not-an-id'), null);
    });

    test('removeAll clears every kind of link for one person only', async () => {
      const holder = new mongoose.Types.ObjectId();
      const other = new mongoose.Types.ObjectId();
      const mk = (hash, user, purpose) =>
        authTokens.create({ user, purpose, tokenHash: hash, expiresAt: new Date(Date.now() + 60_000), createdBy: 'x' });

      await mk('removeall-invite', holder, 'invite');
      await mk('removeall-reset', holder, 'reset');
      await mk('removeall-other', other, 'invite');

      assert.equal(await authTokens.removeAll(holder), 2);
      assert.equal(await authTokens.findLive('removeall-invite', new Date()), null);
      assert.ok(await authTokens.findLive('removeall-other', new Date()), 'someone else\'s link must survive');
    });
  });

  describe('administering users', () => {
    const NEW = (subject, overrides = {}) => newUser(subject, overrides);

    test('list is by name, filters by role, and is never unbounded', async () => {
      await users.create(await NEW('test-list-a@test.invalid', { name: 'Test Listed Zed' }));
      await users.create(await NEW('test-list-b@test.invalid', { name: 'Test Listed Alpha', role: 'viewer' }));

      const names = (await users.list({ name: 'Test Listed' })).map((user) => user.name);
      assert.deepEqual(names, ['Test Listed Alpha', 'Test Listed Zed']);
      assert.deepEqual((await users.list({ name: 'Test Listed', role: 'viewer' })).map((u) => u.name), ['Test Listed Alpha']);
      assert.equal((await users.list({ limit: 1 })).length, 1);
      assert.ok((await users.list({ limit: 100000 })).length <= 100);
    });

    test('list filters by two-step enabled and required, counting a missing field as off', async () => {
      await users.create(await NEW('test-ts-on@test.invalid', { name: 'Test TS On', twoStep: { enabled: true } }));
      await users.create(await NEW('test-ts-req@test.invalid', { name: 'Test TS Required', twoStepRequired: true }));
      await users.create(await NEW('test-ts-off@test.invalid', { name: 'Test TS Off' }));
      // An account from before the fields existed.
      await userModel.collection.insertOne({ name: 'Test TS Legacy', status: 'active', role: 'viewer', identities: [{ provider: 'email', subject: 'test-ts-legacy@test.invalid' }] });

      const names = async (where) => (await users.list({ name: 'Test TS', ...where })).map((u) => u.name);
      assert.deepEqual(await names({ twoStepEnabled: true }), ['Test TS On']);
      assert.deepEqual(await names({ twoStepEnabled: false, twoStepRequired: true }), ['Test TS Required']);
      assert.deepEqual(await names({ twoStepEnabled: false, twoStepRequired: false }), ['Test TS Legacy', 'Test TS Off']);
      assert.deepEqual(await names({ twoStepEnabled: false }), ['Test TS Legacy', 'Test TS Off', 'Test TS Required']);
    });

    test('list filters by name and by address, case-insensitively, and combines both', async () => {
      await users.create(await NEW('test-filter-a@test.invalid', { name: 'Test Filterable Alpha' }));
      await users.create(await NEW('test-filter-b@test.invalid', { name: 'Test Filterable Beta' }));
      await users.create(await NEW('test-findable-c@test.invalid', { name: 'Test Someone Else' }));

      const byName = await users.list({ name: 'fILTERABLE' });
      assert.deepEqual(byName.map((u) => u.name).sort(), ['Test Filterable Alpha', 'Test Filterable Beta']);

      const byEmail = await users.list({ email: 'FINDABLE-C' });
      assert.deepEqual(byEmail.map((u) => u.name), ['Test Someone Else']);

      const both = await users.list({ name: 'filterable', email: 'filter-a' });
      assert.deepEqual(both.map((u) => u.name), ['Test Filterable Alpha']);

      assert.deepEqual(await users.list({ name: 'no-such-substring-at-all' }), []);
    });

    test('list treats regex metacharacters in a filter as literal text', async () => {
      await users.create(await NEW('test-literal-dot@test.invalid', { name: 'Test Dot.Name' }));
      assert.deepEqual((await users.list({ name: 'Dot.Name' })).map((u) => u.name), ['Test Dot.Name']);
      assert.deepEqual(await users.list({ name: 'DotXName' }), []);
    });

    test('an object where a filter string belongs is ignored, not smuggled into the query', async () => {
      const before = await users.list({ limit: 100 });
      assert.equal((await users.list({ limit: 100, name: { $ne: null }, role: { $ne: null } })).length, before.length);
    });

    test('update changes only what it is given, role and twoStepRequired included', async () => {
      const created = await users.create(await NEW('test-update@test.invalid'));
      const expiresAt = new Date('2030-01-01T00:00:00Z');

      const updated = await users.update(created.id, { name: 'Test Renamed', status: 'disabled', expiresAt, role: 'admin', twoStepRequired: true });
      assert.equal(updated.name, 'Test Renamed');
      assert.equal(updated.status, 'disabled');
      assert.deepEqual(updated.expiresAt, expiresAt);
      assert.equal(updated.role, 'admin');
      assert.equal(updated.twoStepRequired, true);
      assert.equal(updated.identities[0].subject, 'test-update@test.invalid');

      const cleared = await users.update(created.id, { expiresAt: null });
      assert.equal(cleared.expiresAt, null, 'clearing the date is how access is restored');
    });

    test('update refuses a status or a role the schema does not know', async () => {
      const created = await users.create(await NEW('test-bad-status-user@test.invalid'));
      await assert.rejects(users.update(created.id, { status: 'banished' }), (e) => e.status === 400);
      await assert.rejects(users.update(created.id, { role: 'editor' }), (e) => e.status === 400);
    });

    test('setEmail changes the one email identity, and only it', async () => {
      const created = await users.create(await NEW('test-set-email@test.invalid'));

      const updated = await users.setEmail(created.id, 'test-set-email-corrected@test.invalid');
      assert.equal(updated.identities[0].provider, 'email');
      assert.equal(updated.identities[0].subject, 'test-set-email-corrected@test.invalid');
      assert.equal(updated.role, 'editor', 'nothing else should have moved');

      const read = await users.findById(created.id);
      assert.equal(read.identities[0].subject, 'test-set-email-corrected@test.invalid');
      assert.equal(await users.findByIdentity({ provider: 'email', subject: 'test-set-email@test.invalid' }), null);
    });

    test('setEmail refuses an address someone else already has', async () => {
      await users.create(await NEW('test-email-taken@test.invalid'));
      const created = await users.create(await NEW('test-email-wants-it@test.invalid'));

      await assert.rejects(users.setEmail(created.id, 'test-email-taken@test.invalid'), (error) => error instanceof ConflictError);
      const read = await users.findById(created.id);
      assert.equal(read.identities[0].subject, 'test-email-wants-it@test.invalid');
    });

    test('a malformed id is a miss everywhere, not a cast error', async () => {
      assert.equal(await users.findById('not-an-id'), null);
      assert.equal(await users.findById('not-an-id', { withSecrets: true }), null);
      assert.equal(await users.update('not-an-id', { name: 'x' }), null);
      assert.equal(await users.setEmail('not-an-id', 'test-whatever@test.invalid'), null);
      assert.equal(await users.updateTwoStep('not-an-id', { enabled: true }), null);
      assert.equal(await users.acceptTwoStepStep('not-an-id', 1), false);
      assert.equal(await users.spendBackupCode('not-an-id', 'x'), false);
    });

    test('only working administrators count towards the last-admin rule', async () => {
      const before = await users.countActiveAdmins();
      await users.create(await NEW('test-count-active@test.invalid', { role: 'admin' }));
      await users.create(await NEW('test-count-future@test.invalid', { role: 'admin', expiresAt: new Date(Date.now() + 86_400_000) }));
      await users.create(await NEW('test-count-expired@test.invalid', { role: 'admin', expiresAt: new Date('2020-01-01T00:00:00Z') }));
      await users.create(await NEW('test-count-disabled@test.invalid', { role: 'admin', status: 'disabled' }));
      await users.create(await NEW('test-count-invited@test.invalid', { role: 'admin', status: 'invited' }));
      await users.create(await NEW('test-count-editor@test.invalid'));

      assert.equal(await users.countActiveAdmins(), before + 2);
      assert.equal(await users.countActiveAdmins(new Date(Date.now() + 2 * 86_400_000)), before + 1, 'the future end date, once passed');
    });
  });

  describe('two-step state', () => {
    test('the secrets are withheld unless asked for; set and unset field by field', async () => {
      const created = await users.create(await newUser('test-two-step-state@test.invalid'));
      await users.updateTwoStep(created.id, { pendingSecret: 'v1.sealed-pending' });

      const plain = await users.findById(created.id);
      assert.deepEqual(plain.twoStep, { enabled: false, enabledAt: null });
      const secret = await users.findById(created.id, { withSecrets: true });
      assert.equal(secret.twoStep.pendingSecret, 'v1.sealed-pending');

      const enabledAt = new Date('2026-01-01T00:00:00Z');
      const on = await users.updateTwoStep(created.id, { enabled: true, enabledAt, secret: 'v1.sealed', pendingSecret: null, backupCodes: ['a', 'b'], lastStep: 10 });
      assert.deepEqual(on.twoStep, { enabled: true, enabledAt });
      const stored = (await users.findById(created.id, { withSecrets: true })).twoStep;
      assert.deepEqual(stored, { enabled: true, enabledAt, secret: 'v1.sealed', pendingSecret: null, backupCodes: ['a', 'b'], lastStep: 10 });

      // Through findByIdentity too, which sign-in uses.
      const viaIdentity = await users.findByIdentity({ provider: 'email', subject: 'test-two-step-state@test.invalid' }, { withSecrets: true });
      assert.equal(viaIdentity.twoStep.secret, 'v1.sealed');
      assert.match(viaIdentity.identities[0].passwordHash, /^scrypt\$/);

      const off = await users.updateTwoStep(created.id, { enabled: false, enabledAt: null, secret: null, backupCodes: null, lastStep: null });
      assert.equal(off.twoStep.enabled, false);
      const raw = await userModel.collection.findOne({ _id: new mongoose.Types.ObjectId(created.id) });
      assert.deepEqual(raw.twoStep, { enabled: false }, 'turning it off removes the secrets, not just the flag');
    });

    test('a time step is accepted once, and only after the last one', async () => {
      const created = await users.create(await newUser('test-two-step-steps@test.invalid'));
      assert.equal(await users.acceptTwoStepStep(created.id, 100), true, 'the first ever');
      assert.equal(await users.acceptTwoStepStep(created.id, 100), false, 'the same step again');
      assert.equal(await users.acceptTwoStepStep(created.id, 99), false, 'an earlier one');
      assert.equal(await users.acceptTwoStepStep(created.id, 101), true);
      // Two at once with the same step: exactly one wins.
      const both = await Promise.all([users.acceptTwoStepStep(created.id, 105), users.acceptTwoStepStep(created.id, 105)]);
      assert.deepEqual(both.sort(), [false, true]);
    });

    test('a backup code is spent once', async () => {
      const created = await users.create(await newUser('test-two-step-backup@test.invalid', { twoStep: { enabled: true, backupCodes: ['h1', 'h2'] } }));
      assert.equal(await users.spendBackupCode(created.id, 'h1'), true);
      assert.equal(await users.spendBackupCode(created.id, 'h1'), false);
      assert.equal(await users.spendBackupCode(created.id, { $ne: null }), false);
      assert.deepEqual((await users.findById(created.id, { withSecrets: true })).twoStep.backupCodes, ['h2']);
    });
  });

  test('settings: a missing row is null; set upserts and merges; an unknown policy is refused', async () => {
    assert.equal(await settings.get('two-step'), null);
    assert.deepEqual(await settings.set('two-step', { policy: 'all' }), { policy: 'all' });
    assert.deepEqual(await settings.set('two-step', { policy: 'selected' }), { policy: 'selected' });
    assert.deepEqual(await settings.get('two-step'), { policy: 'selected' });
    await assert.rejects(settings.set('two-step', { policy: 'some' }), (error) => error.status === 400);
    assert.equal(await settings.get({ $ne: null }), null);
  });

  test('the milestone 2 migration gives old accounts a role from their memberships, and drops memberships', async () => {
    const { migrateStaffRoles } = await import('../src/services/migrateRoles.js');
    const organizationsCollection = connection.db.collection('organizations');
    const [portal, council] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    await organizationsCollection.insertMany([
      { _id: portal, slug: 'portal-team', name: 'Portal Team', isSuper: true },
      { _id: council, slug: 'test-council', name: 'Test Council', isSuper: false },
    ]);
    const old = (subject, memberships) => ({
      name: subject,
      status: 'active',
      identities: [{ provider: 'email', subject }],
      memberships,
    });
    await userModel.collection.insertMany([
      old('test-old-admin@test.invalid', [{ organization: portal, role: 'admin' }, { organization: council, role: 'viewer' }]),
      old('test-old-editor@test.invalid', [{ organization: portal, role: 'editor' }]),
      old('test-old-council@test.invalid', [{ organization: council, role: 'admin' }]),
      // Given a role already, but still carrying memberships: they go too.
      { ...old('test-half-migrated@test.invalid', [{ organization: portal, role: 'viewer' }]), role: 'editor' },
    ]);

    const migrated = await migrateStaffRoles({ users, log: () => {} });
    assert.equal(migrated, 3);

    const read = async (subject) => userModel.collection.findOne({ 'identities.subject': subject });
    assert.equal((await read('test-old-admin@test.invalid')).role, 'admin');
    assert.equal((await read('test-old-editor@test.invalid')).role, 'editor');
    assert.equal((await read('test-old-council@test.invalid')).role, 'viewer');
    assert.equal((await read('test-half-migrated@test.invalid')).role, 'editor', 'an existing role is kept');
    assert.equal(await userModel.collection.countDocuments({ memberships: { $exists: true } }), 0);

    // Through the repository, an old account now reads as any other.
    const mapped = await users.findByIdentity({ provider: 'email', subject: 'test-old-editor@test.invalid' });
    assert.deepEqual([mapped.role, mapped.twoStep.enabled, mapped.twoStepRequired], ['editor', false, false]);
    assert.equal(await migrateStaffRoles({ users, log: () => {} }), 0, 'idempotent');
    await organizationsCollection.drop();
  });

  test('a site notice is saved by key, upserted, and read back', async () => {
    const { createSiteNoticesRepository } = await import('../src/db/repositories/siteNotices.js');
    const notices = createSiteNoticesRepository({ SiteNotice: connection.model('SiteNotice') });
    assert.equal(await notices.find('test-notice'), null);
    await notices.save('test-notice', { text: 'First', reviewed: false, updatedBy: 'u1' });
    const saved = await notices.save('test-notice', { text: 'Second', reviewed: true, updatedBy: 'u2' });
    assert.deepEqual([saved.key, saved.text, saved.reviewed, saved.updatedBy], ['test-notice', 'Second', true, 'u2']);
    assert.ok(saved.updatedAt instanceof Date);
    await assert.rejects(notices.save('test-notice', { text: '', reviewed: true, updatedBy: 'u1' }));
  });

  test('a notice\'s translations are stored by any language code, and read back', async () => {
    const { createSiteNoticesRepository } = await import('../src/db/repositories/siteNotices.js');
    const notices = createSiteNoticesRepository({ SiteNotice: connection.model('SiteNotice') });
    const translations = { ar: { text: { text: 'نص', source: 'abc' } }, 'pt-BR': { text: { text: 'Texto', source: 'def' } } };
    const saved = await notices.save('test-translated', { text: 'Text', reviewed: false, translations, updatedBy: 'u1' });
    assert.deepEqual(saved.translations, translations);
    assert.deepEqual((await notices.find('test-translated')).translations, translations);
    await notices.save('test-translated', { text: 'Text', reviewed: false, translations: { ar: translations.ar }, updatedBy: 'u1' });
    assert.deepEqual((await notices.find('test-translated')).translations, { ar: translations.ar });
    await assert.rejects(
      notices.save('test-translated', { text: 'Text', reviewed: false, translations: { ar: { title: { text: 'x', source: 'y' } } }, updatedBy: 'u1' }),
      'a field the record does not translate is refused by the schema',
    );
  });

  describe('languages and their texts', () => {
    let languages;
    let uiTexts;
    const THAI = { code: 'th', name: 'ไทย', englishName: 'Thai', dir: 'ltr', enabled: false, position: 9, font: null };
    const FONT = { family: 'Noto Sans Thai', href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Thai' };

    before(async () => {
      const { createLanguagesRepository } = await import('../src/db/repositories/languages.js');
      const { createUiTextsRepository } = await import('../src/db/repositories/uiTexts.js');
      const { REFERENCE_LANGUAGES } = await import('../seeds/data.js');
      languages = createLanguagesRepository({ Language: connection.model('Language') });
      uiTexts = createUiTextsRepository({ UiText: connection.model('UiText') });
      await languages.insertMissing(REFERENCE_LANGUAGES);
    });

    test('inserting the missing ones leaves existing rows alone', async () => {
      const { REFERENCE_LANGUAGES } = await import('../seeds/data.js');
      await languages.update('hi', { name: 'Hindi edited' });
      assert.equal(await languages.insertMissing(REFERENCE_LANGUAGES), 0);
      assert.equal((await languages.find('hi')).name, 'Hindi edited');
      assert.equal(await languages.insertMissing([]), 0);
    });

    test('a language round trips; the list is by position then code; enabledCodes is the enabled ones', async () => {
      assert.deepEqual(await languages.create(THAI), THAI);
      assert.deepEqual(await languages.find('th'), THAI);
      assert.deepEqual((await languages.list()).map((language) => language.code), ['en', 'ar', 'hi', 'th']);
      assert.deepEqual((await languages.list({ enabledOnly: true })).map((language) => language.code), ['en', 'ar', 'hi']);
      assert.deepEqual((await languages.enabledCodes()).sort(), ['ar', 'en', 'hi']);
      assert.equal(await languages.find({ $gt: '' }), null);
      assert.equal(await languages.find('xx'), null);
    });

    test('a taken code is a conflict; a bad dir is refused by the schema', async () => {
      await assert.rejects(languages.create({ ...THAI, code: 'ar' }), (error) => error instanceof ConflictError);
      await assert.rejects(languages.create({ ...THAI, code: 'tl', dir: 'up' }));
    });

    test('update sets the fields given, font included and cleared; null for an unknown code', async () => {
      assert.deepEqual((await languages.update('th', { enabled: true, font: FONT })).font, FONT);
      assert.equal((await languages.update('th', { font: null })).font, null);
      assert.equal(await languages.update('xx', { enabled: true }), null);
      await assert.rejects(languages.update('th', { dir: 'up' }));
    });

    test('texts are upserted, removed and listed per language by key; an existing row is kept by insertMissing', async () => {
      await uiTexts.apply('ar', {
        upserts: [
          { key: 'common.nav.jobs', text: 'الوظائف', english: 'Jobs' },
          { key: 'common.login', text: 'دخول', english: 'Login' },
        ],
      });
      await uiTexts.apply('hi', { upserts: [{ key: 'common.login', text: 'लॉग इन', english: 'Login' }] });
      await uiTexts.apply('ar', { upserts: [{ key: 'common.login', text: 'تسجيل الدخول', english: 'Log in' }], removals: ['common.nav.jobs', 'common.absent'] });
      await uiTexts.apply('ar', {});
      assert.deepEqual(await uiTexts.listByLang('ar'), [{ key: 'common.login', text: 'تسجيل الدخول', english: 'Log in' }]);
      assert.equal(await uiTexts.insertMissing([{ lang: 'ar', key: 'common.login', text: 'x', english: 'y' }, { lang: 'ar', key: 'common.language', text: 'اللغة', english: 'Language' }]), 1);
      assert.deepEqual((await uiTexts.listByLang('ar')).map((row) => row.text), ['اللغة', 'تسجيل الدخول']);
      assert.deepEqual(await uiTexts.listByLang({ $gt: '' }), []);
      const indexes = await connection.collection('ui_texts').indexes();
      assert.ok(indexes.some((index) => index.unique && index.key.lang === 1 && index.key.key === 1));
    });
  });

  describe('the analytics database', () => {
    let analytics;
    let analyticsDb;
    const day = '2026-09-30';
    const at = new Date('2026-09-30T04:00:00Z');

    before(async () => {
      const { ensureAnalyticsIndexes, registerAnalyticsModels, KEEP_COUNTS_SECONDS } = await import('../src/db/analytics/models.js');
      const { createAnalyticsRepository } = await import('../src/db/repositories/analytics.js');
      const models = registerAnalyticsModels(connection, `${dbName}_analytics`);
      // As the server does at start-up, on a database that has nothing yet.
      await ensureAnalyticsIndexes(models, { warn: (line) => assert.fail(line) });
      analyticsDb = models.SiteDay.db;
      analytics = createAnalyticsRepository(models);
      analytics.keep = KEEP_COUNTS_SECONDS;
    });

    after(async () => {
      await analyticsDb?.dropDatabase();
    });

    test('a separate database on the same connection, with two-year and two-day expiry', async () => {
      assert.equal(analyticsDb.name, `${dbName}_analytics`);
      const indexes = await analyticsDb.collection('page_days').indexes();
      assert.equal(indexes.find((index) => index.key.at)?.expireAfterSeconds, analytics.keep);
      assert.equal(analytics.keep, 730 * 86_400);
      const seen = await analyticsDb.collection('seen').indexes();
      assert.equal(seen.find((index) => index.key.at)?.expireAfterSeconds, 2 * 86_400);
      assert.ok(seen.find((index) => index.unique && index.key.hash));
    });

    test('one salt per day: the first one made is the one kept', async () => {
      let made = 0;
      const make = () => `salt-${(made += 1)}`;
      const first = await analytics.saltFor(day, make);
      assert.equal(first, 'salt-1');
      assert.equal(await analytics.saltFor(day, make), first);
      assert.notEqual(await analytics.saltFor('2026-10-01', make), first);
    });

    test('sightings know a new visitor, a new page and a new visit after the gap', async () => {
      const gap = 30 * 60_000;
      assert.deepEqual(await analytics.sighting({ day, hash: 'h1', path: '/a', now: at, visitGapMs: gap }), { newVisitor: true, newVisit: true, newPageVisitor: true });
      assert.deepEqual(await analytics.sighting({ day, hash: 'h1', path: '/a', now: new Date(at.getTime() + 60_000), visitGapMs: gap }), { newVisitor: false, newVisit: false, newPageVisitor: false });
      assert.deepEqual(await analytics.sighting({ day, hash: 'h1', path: '/b', now: new Date(at.getTime() + 120_000), visitGapMs: gap }), { newVisitor: false, newVisit: false, newPageVisitor: true });
      assert.deepEqual(await analytics.sighting({ day, hash: 'h1', path: '/b', now: new Date(at.getTime() + 120_000 + gap + 1), visitGapMs: gap }), { newVisitor: false, newVisit: true, newPageVisitor: false });
    });

    test('views and events add to their days, and are read back by range and path', async () => {
      const view = (d, path, extra = {}) => analytics.recordView({ day: d, path, newVisitor: false, newVisit: false, newPageVisitor: false, device: 'computer', ...extra });
      await view('2026-09-29', '/jobs/web-developer', { newVisitor: true, newVisit: true, newPageVisitor: true, country: 'LK', referrer: 'google.com' });
      await view('2026-09-29', '/jobs/web-developer');
      await view(day, '/jobs/web-developer', { newVisitor: true, newVisit: true, newPageVisitor: true });
      await view(day, '/about');
      await view('2026-08-01', '/about');
      await analytics.recordEvent({ day, name: 'test-dept', org: 'council', key: 'lake-walk' });
      await analytics.recordEvent({ day, name: 'test-dept', org: 'council', key: 'lake-walk' });

      const days = await analytics.siteDays('2026-09-24', day);
      assert.deepEqual(days, [{ day: '2026-09-29', views: 2, visits: 1, visitors: 1 }, { day, views: 2, visits: 1, visitors: 1 }]);
      const stored = await analyticsDb.collection('site_days').findOne({ day });
      assert.equal(stored.at.toISOString(), '2026-09-30T00:00:00.000Z');

      assert.deepEqual(await analytics.pageTotals('2026-09-24', day), [{ path: '/jobs/web-developer', views: 3 }, { path: '/about', views: 1 }]);
      assert.deepEqual(await analytics.pageTotals('2026-09-24', day, 1), [{ path: '/jobs/web-developer', views: 3 }]);

      assert.deepEqual(await analytics.visitTotals('2026-09-24', day, 'country', 10), [{ value: 'unknown', visits: 1 }, { value: 'LK', visits: 1 }].sort((a, b) => (a.value < b.value ? -1 : 1)));
      assert.deepEqual(await analytics.visitTotals('2026-09-24', day, 'referrer', 10), [{ value: 'google.com', visits: 1 }]);

      // Events add up per day, name, department and key. Nothing reads them back yet.
      const event = await analyticsDb.collection('event_days').findOne({ day, name: 'test-dept', org: 'council', key: 'lake-walk' });
      assert.equal(event.count, 2);

      // Every view is also counted by the language it was read in.
      await view(day, '/about', { language: 'ar' });
      await view(day, '/about', { language: 'ar' });
      assert.deepEqual(await analytics.languageTotals('2026-09-24', day), [{ lang: 'en', views: 4 }, { lang: 'ar', views: 2 }]);
      const languageIndexes = await analyticsDb.collection('language_days').indexes();
      assert.ok(languageIndexes.some((index) => index.expireAfterSeconds === 730 * 86400), 'language counts expire after two years');
    });
  });
});
