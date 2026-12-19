import { TEST_EDITOR, TEST_VIEWER, expect, test, wrongCode } from '../support/fixtures.js';

/**
 * The activity log: what a person has done, in words, and who may read it
 * (administrators only, and then everything, by anyone).
 *
 * People who act here are made by the test, so their rows are theirs alone;
 * TEST_ADMIN's own history is far too busy, with the suite running beside it,
 * to read a page of.
 */
const rows = (page) => page.locator('[data-activity-list] li');
const sentences = (page) => rows(page).locator('[data-activity-what]');
const unique = () => Math.random().toString(36).slice(2, 8);

test.describe('one person\'s activity', () => {
  test('reads as sentences, newest first', async ({ page, api, admin, signIn }) => {
    const person = await api.activatedPerson(admin, { name: 'Acting Person', role: 'admin' });
    expect((await api.call('GET', '/admin/users', { token: person.session.token })).status).toBe(200);

    await signIn(admin, `/admin/user?id=${person.id}`);
    await expect(sentences(page)).toHaveText(['Looked through the list of users', 'Signed in', 'Chose a password']);
  });

  test('says nothing yet for somebody who has done nothing', async ({ page, api, admin, signIn }) => {
    const person = await api.invite(admin, { name: 'Quiet Person' });
    await signIn(admin, `/admin/user?id=${person.id}`);

    await expect(page.locator('[data-activity-status]')).toContainText('Nothing recorded yet');
    await expect(rows(page)).toHaveCount(0);
  });

  test('pages: twenty-five at a time, with "Show more" until there is no more', async ({ page, api, admin, signIn }) => {
    const person = await api.activatedPerson(admin, { name: 'Busy Person', role: 'viewer' });
    // Two rows from setting up, and thirty refused looks at the users list.
    for (let i = 0; i < 30; i += 1) await api.call('GET', '/admin/users', { token: person.session.token });

    await signIn(admin, `/admin/user?id=${person.id}`);
    await expect(rows(page)).toHaveCount(25);

    await page.getByRole('button', { name: 'Show more' }).click();
    await expect(rows(page)).toHaveCount(32);
    await expect(page.getByRole('button', { name: 'Show more' })).toBeHidden();
  });

  test('shows a refusal as refused, so it stands out', async ({ page, api, admin, signIn }) => {
    const person = await api.activatedPerson(admin, { name: 'Curious Viewer', role: 'viewer' });
    const call = (method, path, body) => api.call(method, path, { token: person.session.token, body });
    expect((await call('GET', '/admin/users')).status).toBe(403);
    expect((await call('GET', '/admin/activity')).status).toBe(403);

    await signIn(admin, `/admin/user?id=${person.id}`);
    for (const path of ['/admin/users', '/admin/activity']) {
      const refused = rows(page).filter({ hasText: `Tried to use ${path}, which their role does not allow` });
      await expect(refused).toHaveCount(1);
      await expect(refused.locator('[data-activity-outcome]')).toHaveText('Refused');
    }
  });

  test('describes each kind of thing an administrator does to a person', async ({ page, api, admin, signIn }) => {
    const actor = await api.activatedPerson(admin, { name: `Acting Admin ${unique()}`, role: 'admin' });
    const name = `Subject ${unique()}`;
    const person = await api.activatedPerson(admin, { name, twoStep: true });
    const call = (method, path, body) => api.call(method, `/admin/users/${person.id}${path}`, { token: actor.session.token, body });

    for (const [method, path, body] of [
      ['GET', ''],
      ['PATCH', '', { role: 'viewer' }],
      ['POST', '/two-step/reset'],
      ['PATCH', '', { status: 'disabled' }],
      ['PATCH', '', { status: 'active' }],
      ['POST', '/invite'],
      ['DELETE', ''],
    ]) {
      expect((await call(method, path, body)).status, `${method} ${path}`).toBe(200);
    }

    await signIn(admin, `/admin/user?id=${actor.id}`);
    for (const expected of [
      `Opened ${name}`,
      `Made ${name} Viewer`,
      `Reset ${name}'s two-step login`,
      `Disabled ${name}`,
      `Enabled ${name} and sent an invitation`,
      `Sent ${name} an invitation again`,
      `Deleted ${name}`,
    ]) {
      await expect(sentences(page).filter({ hasText: expected }), expected).toHaveCount(1);
    }
  });

  test('says when someone turns two-step login on and off, and when a code was refused', async ({ page, api, admin, signIn }) => {
    const person = await api.activatedPerson(admin, { name: 'Two-Step Person', twoStep: true });

    const login = await api.login(person);
    expect(login.body.twoStep).toBe('verify');
    expect((await api.call('POST', '/auth/two-step/verify', { body: { challenge: login.body.challenge, code: wrongCode(person.secret) } })).status).toBe(400);
    const session = await api.continueSignIn(login.body, { secret: person.secret });
    const off = await api.call('DELETE', '/auth/two-step', { token: session.token, body: { code: person.backupCodes[0] } });
    expect(off.status).toBe(200);

    await signIn(admin, `/admin/user?id=${person.id}`);
    await expect(sentences(page)).toHaveText([
      'Turned two-step login off',
      'Signed in',
      'A two-step login code was refused',
      'Turned two-step login on',
      'Signed in',
      'Chose a password',
    ]);
    await expect(rows(page).filter({ hasText: 'A two-step login code was refused' }).locator('[data-activity-outcome]')).toHaveText('Refused');
  });

  test('records what was changed, not what it was changed to', async ({ page, api, admin, signIn }) => {
    const actor = await api.activatedPerson(admin, { name: `Renaming Admin ${unique()}`, role: 'admin' });
    const person = await api.activatedPerson(admin, { name: 'Private Rename' });
    const secret = `NewSecretName${unique()}`;
    await api.call('PATCH', `/admin/users/${person.id}`, { token: actor.session.token, body: { name: secret } });

    await signIn(admin, `/admin/user?id=${actor.id}`);
    await expect(sentences(page).filter({ hasText: 'Changed Private Rename (name)' })).toHaveCount(1);
    await expect(page.locator('[data-activity-list]')).not.toContainText(secret);
  });
});

test.describe('who may read it', () => {
  test('an administrator reads everyone\'s, with the address each was made from', async ({ page, api, admin, signIn }) => {
    const person = await api.activatedPerson(admin, { name: `Seen By Admins ${unique()}`, role: 'viewer' });

    const { status, body } = await api.call('GET', `/admin/activity?user=${person.id}`, { token: admin.token });
    expect(status).toBe(200);
    expect(body.events.map((event) => event.action)).toEqual(['auth.signin', 'auth.password.set']);
    expect(body.events[0].ip).toMatch(/^[\d.:a-f]+$/);

    await signIn(admin, '/admin/activity');
    await expect(page.getByRole('heading', { level: 1, name: 'Activity' })).toBeVisible();
    await expect(rows(page).first().locator('[data-activity-ip]')).toHaveText(/^[\d.:a-f]+$/);
  });

  for (const [who, fixture] of [['an editor', TEST_EDITOR], ['a viewer', TEST_VIEWER]]) {
    test(`${who} reads none of it: the API refuses, and the page sends them away`, async ({ page, api, signIn }) => {
      const session = await api.signIn(fixture);
      expect((await api.call('GET', '/admin/activity', { token: session.token })).status).toBe(403);
      expect((await api.call('GET', `/admin/activity?user=${session.user.id}`, { token: session.token })).status).toBe(403);

      await signIn(session, '/admin/activity');
      await expect(page).toHaveURL(/\/admin\/?$/);
      await expect(page.locator('#admin-denied')).toBeVisible();
    });
  }
});

test.describe('sign-ins', () => {
  test('a refused sign-in is recorded with no person', async ({ api, admin }) => {
    const address = `test-e2e-nobody-${unique()}@test.invalid`;
    const refused = await api.login({ email: address, password: 'not-the-password' });
    expect(refused.status).toBe(401);

    const { body } = await api.call('GET', '/admin/activity?action=auth.signin&limit=100', { token: admin.token });
    expect(body.events.find((e) => e.meta?.email === address)).toMatchObject({ outcome: 'denied', actor: null });
  });

  test('a password typed into the address box is never written down', async ({ api, admin }) => {
    const oops = `hunter2-${unique()}`;
    await api.login({ email: oops, password: 'x' });

    const { body } = await api.call('GET', '/admin/activity?action=auth.signin&limit=100', { token: admin.token });
    expect(JSON.stringify(body)).not.toContain(oops);
    expect(body.events.some((e) => e.meta?.email === '(not an address)')).toBe(true);
  });
});

test.describe('history outlives the account', () => {
  test('a deleted person\'s rows keep the name they had', async ({ api, admin }) => {
    const person = await api.activatedPerson(admin, { name: 'Soon Gone' });
    const before = await api.call('GET', `/admin/activity?user=${person.id}`, { token: admin.token });
    expect(before.body.events.length).toBeGreaterThan(0);

    expect((await api.call('DELETE', `/admin/users/${person.id}`, { token: admin.token })).status).toBe(200);
    expect((await api.call('GET', `/admin/users/${person.id}`, { token: admin.token })).status).toBe(404);

    const after = await api.call('GET', `/admin/activity?user=${person.id}`, { token: admin.token });
    expect(after.body.events.length).toBeGreaterThanOrEqual(before.body.events.length);
    expect(after.body.events.every((e) => e.actor.name === 'Soon Gone')).toBe(true);
  });
});
