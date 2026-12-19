import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { ABILITIES, ROLES, can, toClaims, toPrincipal } from '../src/services/access.js';

describe('the abilities table', () => {
  test('matches the contract, role by role', () => {
    assert.deepEqual(ROLES, ['admin', 'editor', 'viewer']);
    assert.deepEqual(ABILITIES, {
      admin: ['content.read', 'content.write', 'users.manage', 'settings.manage', 'reports.read'],
      editor: ['content.read', 'content.write'],
      viewer: ['content.read'],
    });
  });
});

describe('can', () => {
  test('an administrator may do everything', () => {
    for (const ability of ABILITIES.admin) assert.equal(can({ role: 'admin' }, ability), true, ability);
  });

  test('an editor reads and writes content, and nothing else', () => {
    assert.equal(can({ role: 'editor' }, 'content.read'), true);
    assert.equal(can({ role: 'editor' }, 'content.write'), true);
    for (const ability of ['users.manage', 'settings.manage', 'reports.read']) {
      assert.equal(can({ role: 'editor' }, ability), false, ability);
    }
  });

  test('a viewer only reads', () => {
    assert.equal(can({ role: 'viewer' }, 'content.read'), true);
    assert.equal(can({ role: 'viewer' }, 'content.write'), false);
  });

  test('no role, an unknown role, an inherited property or no caller may do nothing', () => {
    assert.equal(can({}, 'content.read'), false);
    assert.equal(can({ role: null }, 'content.read'), false);
    assert.equal(can({ role: 'recruiter' }, 'content.read'), false);
    assert.equal(can({ role: 'constructor' }, 'content.read'), false);
    assert.equal(can(undefined, 'content.read'), false);
  });

  test('an unknown ability is nobody\'s', () => {
    assert.equal(can({ role: 'admin' }, 'everything'), false);
  });
});

describe('toClaims / toPrincipal', () => {
  test('the token carries the id, name and role, and nothing about the account beyond that', () => {
    const user = { id: 'user1', name: 'Ada', role: 'editor', status: 'active', identities: [{ provider: 'email', subject: 'a@b.c' }] };
    assert.deepEqual(toClaims(user), { sub: 'user1', name: 'Ada', role: 'editor' });
  });

  test('the caller as routes see it', () => {
    assert.deepEqual(toPrincipal({ sub: 'user1', name: 'Ada', role: 'admin', exp: 1, max: 2 }), { id: 'user1', name: 'Ada', role: 'admin' });
    assert.deepEqual(toPrincipal({ sub: 'user1', name: 'Ada' }), { id: 'user1', name: 'Ada', role: null });
  });
});
