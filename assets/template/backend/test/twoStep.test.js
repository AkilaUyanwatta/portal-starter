import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { beforeEach, describe } from 'node:test';
import { importSrc } from './setup.js';
import {
  FIXTURE_USERS,
  TEST_EDITOR,
  TEST_TWO_STEP_BACKUP_CODES,
  TEST_TWO_STEP_SECRET,
  TEST_TWO_STEP_USER,
  fakeRepositories,
} from './fakes.js';

/** The two-step service called directly, over the in-memory repositories, with its own clock. */
const { CHALLENGE_SECONDS, MAX_WRONG_CODES, createTwoStepService, newBackupCodes, normaliseBackupCode } = await importSrc('services/twoStep.js');
const { codeAt, stepAt } = await importSrc('services/totp.js');
const { createToken, verifyToken } = await importSrc('services/tokens.js');
const { open } = await importSrc('services/secretBox.js');
const { ConflictError, ForbiddenError, UnauthorizedError, ValidationError } = await importSrc('db/errors.js');

let repositories;
let service;
let clock;

const ID = { admin: 'user1', editor: 'user3', disabled: 'user5', twoStep: 'user8' };

beforeEach(async () => {
  repositories = await fakeRepositories({ users: FIXTURE_USERS });
  clock = Date.now();
  service = createTwoStepService({ users: repositories.users, settings: repositories.settings, portalName: 'Test Portal', now: () => clock });
});

const code = (secret = TEST_TWO_STEP_SECRET, offset = 0) => codeAt(secret, stepAt(clock) + offset);
const user = (id, withSecrets = false) => repositories.users.findById(id, { withSecrets });
const challengeFor = async (id) => (await service.begin(await user(id))).challenge;
const nextStep = () => {
  clock += 30_000;
};

describe('backup codes', () => {
  test('ten of them, xxxx-xxxx lowercase alphanumeric, kept only as SHA-256 hex', () => {
    const { codes, hashes } = newBackupCodes();
    assert.equal(codes.length, 10);
    for (const c of codes) assert.match(c, /^[a-z0-9]{4}-[a-z0-9]{4}$/);
    assert.deepEqual(hashes, codes.map((c) => createHash('sha256').update(c).digest('hex')));
    assert.notDeepEqual(newBackupCodes().codes, codes);
  });

  test('a typed one is forgiven its case, spaces and missing dash; anything else is null', () => {
    assert.equal(normaliseBackupCode('TEST-0001'), 'test-0001');
    assert.equal(normaliseBackupCode(' test 0001 '), 'test-0001');
    assert.equal(normaliseBackupCode('test0001'), 'test-0001');
    for (const value of ['123456', 'test-001', 'test-00011', 'tést-0001', undefined, null]) assert.equal(normaliseBackupCode(value), null);
  });
});

describe('the policy', () => {
  test('is `selected` until set; set to `all` or `selected`; 400 for anything else', async () => {
    assert.equal(await service.policy(), 'selected');
    assert.deepEqual(await service.setPolicy({ policy: 'all' }), { policy: 'all' });
    assert.equal(await service.policy(), 'all');
    for (const input of [{ policy: 'none' }, {}, undefined, { policy: ['all'] }]) {
      await assert.rejects(service.setPolicy(input), ValidationError);
    }
  });

  test('somebody is required when marked, or when the policy is `all`', async () => {
    assert.equal(await service.isRequired({ twoStepRequired: true }), true);
    assert.equal(await service.isRequired({ twoStepRequired: false }), false);
    await service.setPolicy({ policy: 'all' });
    assert.equal(await service.isRequired({ twoStepRequired: false }), true);
  });
});

describe('begin', () => {
  test('neither on nor required: a session', async () => {
    const answer = await service.begin(await user(ID.editor));
    assert.ok(answer.token);
    assert.deepEqual(answer.user, { id: ID.editor, name: TEST_EDITOR.name, role: 'editor', twoStep: false });
  });

  test('on: verify, with a 10-minute two-step challenge bound to the person', async () => {
    const answer = await service.begin(await user(ID.twoStep));
    assert.deepEqual(Object.keys(answer).sort(), ['challenge', 'twoStep']);
    assert.equal(answer.twoStep, 'verify');
    const claims = verifyToken(answer.challenge, 'two-step');
    assert.equal(claims.sub, ID.twoStep);
    assert.equal(CHALLENGE_SECONDS, 600);
    assert.ok(Math.abs(claims.exp - (Math.floor(Date.now() / 1000) + 600)) <= 1);
    assert.equal(verifyToken(answer.challenge), null, 'not a session');
  });

  test('required and not set up: setup, whether marked or by policy', async () => {
    await repositories.users.update(ID.editor, { twoStepRequired: true });
    assert.equal((await service.begin(await user(ID.editor))).twoStep, 'setup');
    await service.setPolicy({ policy: 'all' });
    assert.equal((await service.begin(await user(ID.admin))).twoStep, 'setup');
  });
});

describe('setup and activate', () => {
  test('setup: a new pending secret each call, sealed in storage, and its otpauth address', async () => {
    const challenge = await challengeFor(ID.editor).catch(() => null);
    assert.equal(challenge, undefined, 'not required: login gives a session, no challenge');

    const first = await service.setup({ userId: ID.editor });
    assert.match(first.secret, /^[A-Z2-7]{32}$/);
    assert.equal(
      first.otpauthUrl,
      `otpauth://totp/Test%20Portal:test-editor%40test.invalid?secret=${first.secret}&issuer=Test%20Portal&period=30&digits=6&algorithm=SHA1`,
    );
    const stored = (await user(ID.editor, true)).twoStep;
    assert.notEqual(stored.pendingSecret, first.secret);
    assert.equal(open(stored.pendingSecret), first.secret);
    assert.equal(stored.enabled, false);

    const second = await service.setup({ userId: ID.editor });
    assert.notEqual(second.secret, first.secret);
    await assert.rejects(service.activate({ userId: ID.editor, code: code(first.secret) }), ValidationError, 'only the latest secret counts');
  });

  test('setup and activate through a sign-in challenge', async () => {
    await repositories.users.update(ID.editor, { twoStepRequired: true });
    const challenge = await challengeFor(ID.editor);
    const { secret } = await service.setup({ challenge });
    const { user: updated, backupCodes } = await service.activate({ challenge, code: code(secret) });
    assert.equal(updated.twoStep.enabled, true);
    assert.equal(backupCodes.length, 10);
  });

  test('activate turns it on: the secret moves from pending, backup codes hashed, the code spent', async () => {
    const { secret } = await service.setup({ userId: ID.editor });
    const now = code(secret);
    const { user: updated, backupCodes } = await service.activate({ userId: ID.editor, code: now });
    assert.equal(updated.twoStep.enabled, true);
    assert.ok(updated.twoStep.enabledAt instanceof Date);

    const stored = (await user(ID.editor, true)).twoStep;
    assert.equal(open(stored.secret), secret);
    assert.equal(stored.pendingSecret, null);
    assert.deepEqual(stored.backupCodes, backupCodes.map((c) => createHash('sha256').update(c).digest('hex')));
    assert.equal(stored.lastStep, stepAt(clock));

    // The code that turned it on does not also sign in.
    await assert.rejects(service.verify(await challengeFor(ID.editor), now), ValidationError);
  });

  test('activate: 400 with no pending secret, a wrong code or a code that is not a string', async () => {
    await assert.rejects(service.activate({ userId: ID.editor, code: '123456' }), /set up two-step login first/);
    const { secret } = await service.setup({ userId: ID.editor });
    await assert.rejects(service.activate({ userId: ID.editor, code: code(secret, 3) }), /invalid code/);
    await assert.rejects(service.activate({ userId: ID.editor, code: 123456 }), ValidationError);
  });

  test('409 when two-step is already on, for setup and activate', async () => {
    await assert.rejects(service.setup({ userId: ID.twoStep }), ConflictError);
    await assert.rejects(service.activate({ userId: ID.twoStep, code: code() }), ConflictError);
    await assert.rejects(service.setup({ challenge: await challengeFor(ID.twoStep) }), ConflictError);
  });

  test('401 for a bad challenge, a session token as challenge, or an account that may no longer sign in', async () => {
    await assert.rejects(service.setup({ challenge: 'garbage' }), UnauthorizedError);
    await assert.rejects(service.setup({ challenge: createToken({ sub: ID.editor, role: 'editor' }) }), UnauthorizedError);
    await assert.rejects(service.setup({ challenge: 42 }), UnauthorizedError);
    await assert.rejects(service.setup({ userId: ID.disabled }), UnauthorizedError);
    await assert.rejects(service.setup({ userId: 'user999' }), UnauthorizedError);
    await assert.rejects(service.setup({ userId: undefined }), UnauthorizedError);
  });
});

describe('verify', () => {
  test('a current code signs in, once: the same code again is refused', async () => {
    const challenge = await challengeFor(ID.twoStep);
    const signedIn = await service.verify(challenge, code());
    assert.equal(signedIn.id, ID.twoStep);
    assert.equal(signedIn.twoStep.secret, undefined, 'no secrets leave');

    await assert.rejects(service.verify(await challengeFor(ID.twoStep), code()), /invalid code/);
    nextStep();
    assert.ok(await service.verify(await challengeFor(ID.twoStep), code()));
  });

  test('a code from the step before or after is good; two steps off is not', async () => {
    assert.ok(await service.verify(await challengeFor(ID.twoStep), code(TEST_TWO_STEP_SECRET, -1)));
    assert.ok(await service.verify(await challengeFor(ID.twoStep), code(TEST_TWO_STEP_SECRET, 1)));
    await assert.rejects(service.verify(await challengeFor(ID.twoStep), code(TEST_TWO_STEP_SECRET, 2)), ValidationError);
  });

  test('a backup code signs in once, forgiving its typing, and is then spent', async () => {
    const [first] = TEST_TWO_STEP_BACKUP_CODES;
    assert.ok(await service.verify(await challengeFor(ID.twoStep), first.toUpperCase().replace('-', '')));
    await assert.rejects(service.verify(await challengeFor(ID.twoStep), first), /invalid code/);
    assert.equal((await service.status(ID.twoStep)).backupCodesLeft, 9);
  });

  test('a wrong code is a 400 naming who, never the code', async () => {
    const error = await service.verify(await challengeFor(ID.twoStep), '000000').catch((e) => e);
    assert.ok(error instanceof ValidationError);
    assert.equal(error.message, 'invalid code');
    assert.deepEqual(error.user, { id: ID.twoStep, name: TEST_TWO_STEP_USER.name });
  });

  test(`${MAX_WRONG_CODES} wrong codes end the challenge: then 401, even with the right code`, async () => {
    const challenge = await challengeFor(ID.twoStep);
    for (let n = 0; n < MAX_WRONG_CODES; n += 1) await assert.rejects(service.verify(challenge, 'nope'), ValidationError);
    await assert.rejects(service.verify(challenge, code()), UnauthorizedError);
    // Another challenge starts afresh.
    assert.ok(await service.verify(await challengeFor(ID.twoStep), code()));
  });

  test('a challenge is good for one session', async () => {
    const challenge = await challengeFor(ID.twoStep);
    await service.verify(challenge, code());
    nextStep();
    await assert.rejects(service.verify(challenge, code()), /that sign-in has been used/);
  });

  test('401 for a session token, garbage, a person whose two-step was turned off, or who was disabled since', async () => {
    await assert.rejects(service.verify(createToken({ sub: ID.twoStep, role: 'editor' }), code()), UnauthorizedError);
    await assert.rejects(service.verify(undefined, code()), UnauthorizedError);

    const challenge = await challengeFor(ID.twoStep);
    await service.reset(ID.twoStep);
    await assert.rejects(service.verify(challenge, code()), UnauthorizedError);

    const other = await fakeRepositories({ users: [{ ...TEST_TWO_STEP_USER }] });
    const otherService = createTwoStepService({ users: other.users, settings: other.settings });
    const late = await (await otherService.begin(await other.users.findById('user1'))).challenge;
    await other.users.update('user1', { status: 'disabled' });
    await assert.rejects(otherService.verify(late, code()), UnauthorizedError);
  });
});

describe('self-service', () => {
  test('status: on, required and backup codes left', async () => {
    assert.deepEqual(await service.status(ID.twoStep), { enabled: true, required: false, backupCodesLeft: 10 });
    assert.deepEqual(await service.status(ID.editor), { enabled: false, required: false, backupCodesLeft: 0 });
    await service.setPolicy({ policy: 'all' });
    assert.equal((await service.status(ID.editor)).required, true);
    await assert.rejects(service.status('user999'), UnauthorizedError);
  });

  test('disable: with a good code it turns off and the secrets go', async () => {
    const off = await service.disable(ID.twoStep, code());
    assert.equal(off.twoStep.enabled, false);
    const stored = (await user(ID.twoStep, true)).twoStep;
    assert.deepEqual([stored.secret, stored.backupCodes, stored.lastStep], [null, [], null]);
  });

  test('disable: a backup code is a good code too', async () => {
    assert.equal((await service.disable(ID.twoStep, TEST_TWO_STEP_BACKUP_CODES[1])).twoStep.enabled, false);
  });

  test('disable: 403 when required (checked before the code), 400 a bad code, 409 not on', async () => {
    await repositories.users.update(ID.twoStep, { twoStepRequired: true });
    await assert.rejects(service.disable(ID.twoStep, 'nope'), ForbiddenError);
    await repositories.users.update(ID.twoStep, { twoStepRequired: false });
    await assert.rejects(service.disable(ID.twoStep, 'nope'), ValidationError);
    await assert.rejects(service.disable(ID.twoStep, undefined), ValidationError);
    await assert.rejects(service.disable(ID.editor, '123456'), ConflictError);
  });

  test('renew backup codes: a new set, and the old ones are void', async () => {
    const { backupCodes } = await service.renewBackupCodes(ID.twoStep, code());
    assert.equal(backupCodes.length, 10);
    assert.ok(!backupCodes.includes(TEST_TWO_STEP_BACKUP_CODES[2]));
    await assert.rejects(service.verify(await challengeFor(ID.twoStep), TEST_TWO_STEP_BACKUP_CODES[2]), ValidationError);
    assert.ok(await service.verify(await challengeFor(ID.twoStep), backupCodes[0]));
  });

  test('renew backup codes: 400 a bad code, 409 not on', async () => {
    await assert.rejects(service.renewBackupCodes(ID.twoStep, '000000'), ValidationError);
    await assert.rejects(service.renewBackupCodes(ID.editor, '000000'), ConflictError);
  });

  test('reset (an administrator\'s): off, and the next sign-in is a session unless required', async () => {
    await service.reset(ID.twoStep);
    assert.ok((await service.begin(await user(ID.twoStep))).token);
    await repositories.users.update(ID.twoStep, { twoStepRequired: true });
    assert.equal((await service.begin(await user(ID.twoStep))).twoStep, 'setup');
  });
});

describe('the challenge counter', () => {
  test('forgets lapsed challenges once it holds many', async () => {
    const challenge = (n) => createToken({ sub: ID.twoStep, jti: `j${n}` }, { purpose: 'two-step', seconds: 600 });
    const spent = challenge(0);
    for (let n = 0; n < MAX_WRONG_CODES; n += 1) await assert.rejects(service.verify(spent, 'nope'), ValidationError);
    for (let n = 1; n < 1000; n += 1) await assert.rejects(service.verify(challenge(n), 'nope'), ValidationError);

    // Without forgetting, `spent` would answer 401 here. Its time is up by the
    // service's clock, so it is swept, and (its signature still good by the
    // wall clock) counts afresh.
    clock += 11 * 60 * 1000;
    await assert.rejects(service.verify(spent, 'nope'), ValidationError);
  });

  test('...and keeps counting while it holds few', async () => {
    const spent = createToken({ sub: ID.twoStep, jti: 'few' }, { purpose: 'two-step', seconds: 600 });
    for (let n = 0; n < MAX_WRONG_CODES; n += 1) await assert.rejects(service.verify(spent, 'nope'), ValidationError);
    clock += 11 * 60 * 1000;
    await assert.rejects(service.verify(spent, 'nope'), UnauthorizedError);
  });
});
