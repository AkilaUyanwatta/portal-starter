import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import test, { describe } from 'node:test';
import { TEST_IDLE_SECONDS, TEST_MAX_SECONDS, TEST_SECRET, importSrc } from './setup.js';

const { createToken, verifyToken, IDLE_SECONDS, MAX_SECONDS } = await importSrc('services/tokens.js');

/** Mirrors the signing in tokens.js so tests can forge tokens with chosen claims. */
const forge = (claims) => {
  const payload = Buffer.from(JSON.stringify({ purpose: 'session', ...claims })).toString('base64url');
  const signature = crypto.createHmac('sha256', TEST_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
};

const nowSeconds = () => Math.floor(Date.now() / 1000);

describe('createToken', () => {
  test('reads the idle timeout and the session maximum from the environment', () => {
    assert.equal(IDLE_SECONDS, TEST_IDLE_SECONDS);
    assert.equal(MAX_SECONDS, TEST_MAX_SECONDS);
  });

  test('issues a token that lapses after the idle timeout, in a session that ends after the maximum', () => {
    const claims = verifyToken(createToken({ sub: 'alice' }));
    assert.equal(claims.sub, 'alice');
    assert.ok(claims.exp > nowSeconds());
    assert.ok(claims.exp <= nowSeconds() + TEST_IDLE_SECONDS);
    assert.ok(Math.abs(claims.max - (nowSeconds() + TEST_MAX_SECONDS)) <= 1);
  });

  test('a renewed token keeps the session end it is given, and never outlives it', () => {
    const endsAt = nowSeconds() + 10;
    const claims = verifyToken(createToken({ sub: 'alice' }, { endsAt }));
    assert.equal(claims.max, endsAt);
    assert.equal(claims.exp, endsAt);
  });

  test('carries the claims through unchanged, marked as a session', () => {
    const claims = verifyToken(createToken({ sub: 'user1', name: 'Ada', role: 'admin' }));
    assert.equal(claims.role, 'admin');
    assert.equal(claims.name, 'Ada');
    assert.equal(claims.purpose, 'session');
  });

  test('a token for another purpose lives its own fixed lifetime, not the session limits', () => {
    const claims = verifyToken(createToken({ sub: 'alice' }, { purpose: 'two-step', seconds: 600 }), 'two-step');
    assert.equal(claims.purpose, 'two-step');
    assert.ok(Math.abs(claims.exp - (nowSeconds() + 600)) <= 1);
    assert.equal(claims.max, claims.exp);
  });

  test('issues distinct tokens for distinct subjects', () => {
    assert.notEqual(createToken({ sub: 'alice' }), createToken({ sub: 'bob' }));
  });
});

describe('verifyToken', () => {
  test('accepts a freshly created token', () => {
    assert.equal(verifyToken(createToken({ sub: 'alice' })).sub, 'alice');
  });

  test('rejects a token whose payload was swapped for another subject', () => {
    const [, signature] = createToken({ sub: 'alice' }).split('.');
    const payload = Buffer.from(JSON.stringify({ sub: 'root', exp: nowSeconds() + 60, max: nowSeconds() + 60 }))
      .toString('base64url');
    assert.equal(verifyToken(`${payload}.${signature}`), null);
  });

  test('rejects a token signed with a different secret', () => {
    const payload = Buffer.from(JSON.stringify({ sub: 'alice', exp: nowSeconds() + 60 }))
      .toString('base64url');
    const signature = crypto.createHmac('sha256', 'other-secret').update(payload).digest('base64url');
    assert.equal(verifyToken(`${payload}.${signature}`), null);
  });

  test('rejects a token with a tampered signature of the same length', () => {
    const [payload, signature] = createToken({ sub: 'alice' }).split('.');
    const flipped = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
    assert.equal(verifyToken(`${payload}.${flipped}`), null);
  });

  test('rejects a token with a truncated signature', () => {
    const [payload, signature] = createToken({ sub: 'alice' }).split('.');
    assert.equal(verifyToken(`${payload}.${signature.slice(0, -1)}`), null);
  });

  test('rejects an expired token that is otherwise correctly signed', () => {
    assert.equal(verifyToken(forge({ sub: 'alice', exp: nowSeconds() - 1, max: nowSeconds() + 60 })), null);
  });

  test('rejects a token whose session has ended, or that carries no session end', () => {
    assert.equal(verifyToken(forge({ sub: 'alice', exp: nowSeconds() + 60, max: nowSeconds() - 1 })), null);
    assert.equal(verifyToken(forge({ sub: 'alice', exp: nowSeconds() + 60 })), null);
  });

  test('accepts only the purpose asked for: a session is no challenge, and a challenge no session', () => {
    const session = createToken({ sub: 'alice' });
    const challenge = createToken({ sub: 'alice' }, { purpose: 'two-step', seconds: 600 });
    assert.equal(verifyToken(session, 'two-step'), null);
    assert.equal(verifyToken(challenge), null);
    assert.equal(verifyToken(challenge, 'session'), null);
    assert.equal(verifyToken(forge({ sub: 'alice', purpose: undefined, exp: nowSeconds() + 60, max: nowSeconds() + 60 })), null);
  });

  test('rejects a correctly signed token whose payload is not JSON', () => {
    const payload = Buffer.from('not json').toString('base64url');
    const signature = crypto.createHmac('sha256', TEST_SECRET).update(payload).digest('base64url');
    assert.equal(verifyToken(`${payload}.${signature}`), null);
  });

  test('rejects malformed input', () => {
    for (const token of ['', '.', 'no-dot', 'payload.', '.signature', null, undefined, 42]) {
      assert.equal(verifyToken(token), null, `expected ${String(token)} to be rejected`);
    }
  });
});

describe('session settings', () => {
  /** Imports tokens.js in a fresh process with these settings; the exit status says whether it booted. */
  const bootWith = (settings) =>
    spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./src/services/tokens.js')"], {
      cwd: new URL('..', import.meta.url),
      env: { PATH: process.env.PATH, AUTH_SECRET: TEST_SECRET, ...settings },
      encoding: 'utf8',
    });

  test('the defaults (30 minutes idle, 12 hours at most) boot', () => {
    assert.equal(bootWith({}).status, 0);
  });

  test('a value that is not a whole number above 0 stops the boot', () => {
    for (const value of ['abc', '0', '-5', '1.5']) {
      const result = bootWith({ SESSION_IDLE_MINUTES: value });
      assert.notEqual(result.status, 0, value);
      assert.match(result.stderr, /SESSION_IDLE_MINUTES must be a whole number above 0/);
    }
    assert.match(bootWith({ SESSION_MAX_HOURS: 'x' }).stderr, /SESSION_MAX_HOURS must be a whole number above 0/);
  });

  test('an idle timeout longer than the maximum stops the boot', () => {
    const result = bootWith({ SESSION_IDLE_MINUTES: '120', SESSION_MAX_HOURS: '1' });
    assert.match(result.stderr, /must not be longer than SESSION_MAX_HOURS/);
  });
});
