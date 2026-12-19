import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { createAccountTokens, hashToken, TOKEN_LIFETIMES_MS } from '../src/services/accountTokens.js';
import { fakeAuthTokens } from './fakes.js';

/**
 * The one-time links, against the in-memory repository. The clock is injected
 * so expiry is tested by moving time rather than by waiting for it.
 */

let repository;
let clock;
let tokens;

beforeEach(() => {
  repository = fakeAuthTokens();
  clock = new Date('2026-09-20T12:00:00Z');
  tokens = createAccountTokens({ repository, now: () => clock });
});

const advance = (ms) => {
  clock = new Date(clock.getTime() + ms);
};

describe('issuing', () => {
  test('hands back a token and stores only its hash', async () => {
    const { token } = await tokens.issue('user1', 'invite', 'admin1');

    assert.match(token, /^[A-Za-z0-9_-]{43}$/, 'should be url-safe and 256 bits');
    assert.equal(repository.rows.length, 1);
    assert.equal(repository.rows[0].tokenHash, hashToken(token));
    assert.ok(
      !JSON.stringify(repository.rows).includes(token),
      'the token itself must never be stored',
    );
  });

  test('gives every link a different token', async () => {
    const first = await tokens.issue('user1', 'reset', 'user1');
    const second = await tokens.issue('user2', 'reset', 'user2');
    assert.notEqual(first.token, second.token);
  });

  test('an invitation outlives a reset, because it has to survive being away', async () => {
    const invite = await tokens.issue('user1', 'invite', 'admin1');
    const reset = await tokens.issue('user1', 'reset', 'admin1');
    assert.ok(invite.expiresAt > reset.expiresAt);
    assert.equal(TOKEN_LIFETIMES_MS.invite, 7 * 24 * 60 * 60 * 1000);
    assert.equal(TOKEN_LIFETIMES_MS.reset, 2 * 60 * 60 * 1000);
  });

  test('re-sending retires the previous link, so a forwarded one stops working', async () => {
    const first = await tokens.issue('user1', 'invite', 'admin1');
    const second = await tokens.issue('user1', 'invite', 'admin1');

    assert.equal(await tokens.peek(first.token), null);
    assert.equal((await tokens.peek(second.token)).purpose, 'invite');
  });

  test('retires only the same purpose, so a pending invitation survives a reset', async () => {
    const invite = await tokens.issue('user1', 'invite', 'admin1');
    await tokens.issue('user1', 'reset', 'user1');
    assert.ok(await tokens.peek(invite.token));
  });

  test('refuses a purpose it does not know', async () => {
    await assert.rejects(tokens.issue('user1', 'magic-link', 'admin1'), /purpose/);
  });
});

describe('peeking', () => {
  test('reads a live link without spending it', async () => {
    const { token } = await tokens.issue('user1', 'invite', 'admin1');

    assert.equal((await tokens.peek(token)).user, 'user1');
    assert.equal((await tokens.peek(token)).user, 'user1');
    assert.ok(await tokens.redeem(token), 'peeking must not have consumed it');
  });

  test('says nothing for an unknown, empty or non-string token', async () => {
    for (const value of ['nope', '', undefined, null, 42, { $ne: null }]) {
      assert.equal(await tokens.peek(value), null, `expected null for ${JSON.stringify(value)}`);
    }
  });
});

describe('redeeming', () => {
  test('works once and only once', async () => {
    const { token } = await tokens.issue('user1', 'invite', 'admin1');

    assert.equal((await tokens.redeem(token)).purpose, 'invite');
    assert.equal(await tokens.redeem(token), null);
  });

  test('refuses a link that has lapsed', async () => {
    const { token } = await tokens.issue('user1', 'reset', 'user1');

    advance(TOKEN_LIFETIMES_MS.reset - 1000);
    assert.ok(await tokens.peek(token), 'still good a second before it lapses');

    advance(2000);
    assert.equal(await tokens.peek(token), null);
    assert.equal(await tokens.redeem(token), null);
  });

  test('a spent link stops peeking as well as redeeming', async () => {
    const { token } = await tokens.issue('user1', 'invite', 'admin1');
    await tokens.redeem(token);
    assert.equal(await tokens.peek(token), null);
  });
});
