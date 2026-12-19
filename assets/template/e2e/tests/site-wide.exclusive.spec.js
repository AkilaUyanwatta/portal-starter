import { TEST_ADMIN, TEST_ADMIN_2, AUTH_KEY, expect, nextCode, signInThroughForm, test } from '../support/fixtures.js';

/**
 * Rules that can only be seen by changing something for everyone, so this file
 * runs in the `exclusive` project: after every other test, alone, in order
 * (see playwright.config.js). Keep such tests in this one file: two exclusive
 * files would run side by side.
 *
 * Each test puts back what it changed, in a `finally`, so a failure here does
 * not leave the next run's sign-ins different.
 */

/** Every active administrator, across pages of the list. */
async function activeAdmins(api, session) {
  const found = [];
  for (let skip = 0; ; skip += 90) {
    const { body } = await api.call('GET', `/admin/users?role=admin&limit=90&skip=${skip}`, { token: session.token });
    found.push(...body.users.filter((user) => user.status === 'active'));
    if (!body.hasMore) return found;
  }
}

test('the last active administrator cannot be demoted, disabled, given an end date or deleted', async ({ page, api, admin, signIn }) => {
  // TEST_ADMIN_2's session keeps its admin role until it is renewed (tokens
  // are self-contained), so it can still ask to change TEST_ADMIN after it has
  // itself been demoted, which leaves TEST_ADMIN the last one. Every other
  // active administrator is demoted for the duration and put back after.
  const second = await api.signIn(TEST_ADMIN_2);
  const others = (await activeAdmins(api, admin)).filter((user) => user.id !== admin.user.id);
  expect(others.map((user) => user.email)).toContain(TEST_ADMIN_2.email);

  const setRole = async (user, role) => {
    const { status } = await api.call('PATCH', `/admin/users/${user.id}`, { token: admin.token, body: { role } });
    expect(status, `${user.email} → ${role}`).toBe(200);
  };
  try {
    // Allowed while another administrator remains.
    for (const user of others) await setRole(user, 'editor');

    const lastOne = `${TEST_ADMIN.name} is the last active administrator`;
    const ask = (method, body) => api.call(method, `/admin/users/${admin.user.id}`, { token: second.token, body });
    for (const change of [{ role: 'viewer' }, { status: 'disabled' }, { expiresAt: '2099-01-01T00:00:00Z' }]) {
      expect(await ask('PATCH', change), JSON.stringify(change)).toEqual({ status: 409, body: { error: lastOne } });
    }
    expect(await ask('DELETE')).toEqual({ status: 409, body: { error: lastOne } });

    // On the page: the refusal is shown in the API's words, and the role put back.
    await signIn(second, `/admin/user?id=${admin.user.id}`);
    await expect(page.locator('[data-role-select]')).toHaveValue('admin');
    await page.locator('[data-role-select]').selectOption('editor');
    await expect(page.locator('[data-person-message]')).toHaveText(lastOne);
    await expect(page.locator('[data-role-select]')).toHaveValue('admin');
  } finally {
    for (const user of others) await setRole(user, 'admin');
  }
  expect((await api.call('GET', `/admin/users/${admin.user.id}`, { token: admin.token })).body.user).toMatchObject({ role: 'admin', status: 'active' });
});

test('policy "all": everyone must use two-step login from their next sign-in', async ({ page, api, admin, signIn }) => {
  // Made, and TEST_ADMIN signed in (the `admin` fixture), while the policy is
  // still "selected": under "all" their sign-in would ask for a setup.
  const person = await api.activatedPerson(admin, { name: 'Policy Subject', role: 'viewer' });
  const invited = await api.invite(admin, { name: 'Policy Invitee' });

  try {
    await signIn(admin, '/admin/two-step');
    await expect(page.getByRole('radio', { name: /Only people I select/ })).toBeChecked();
    await page.getByRole('radio', { name: /Everyone must use two-step login/ }).check();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('[data-policy-message]')).toHaveText('Saved.');
    expect((await api.call('GET', '/admin/settings/two-step', { token: admin.token })).body).toEqual({ policy: 'all' });

    const { body } = await api.call('GET', '/admin/activity?action=twoStep.policy.updated&limit=1', { token: admin.token });
    expect(body.events[0]).toMatchObject({ actor: { id: admin.user.id }, meta: { policy: 'all' } });

    // An administrator's list says who still has to set it up, and the
    // invitation form no longer asks: everybody must.
    await page.goto(`/admin/users?email=${encodeURIComponent(invited.email)}`);
    await expect(page.locator('[data-user-list] tr [data-row-two-step]')).toHaveText('Required, not set up yet');
    await expect(page.locator('[data-invite-two-step]')).toBeHidden();

    // The session they already had keeps working; the next sign-in asks for a setup.
    expect((await api.call('GET', '/auth/me', { token: person.session.token })).status).toBe(200);
    expect((await api.login(person)).body).toEqual({ twoStep: 'setup', challenge: expect.any(String) });

    await page.evaluate((key) => localStorage.removeItem(key), AUTH_KEY);
    await signInThroughForm(page, person.email, person.password);
    const setup = page.locator('[data-two-step-setup]');
    await expect(setup.locator('[data-required-lead]')).toBeVisible();
    const secret = (await setup.locator('[data-secret]').textContent()).replace(/\s/g, '');
    await setup.locator('#two-step-setup-code').fill(await nextCode(secret));
    await setup.getByRole('button', { name: 'Turn on two-step login' }).click();
    await page.getByRole('button', { name: 'I have saved them' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    // Required for them now, so their account page offers no way to turn it off.
    await page.goto('/admin/account');
    await expect(page.locator('[data-required]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Turn off two-step login' })).toBeHidden();
  } finally {
    const restored = await api.call('PUT', '/admin/settings/two-step', { token: admin.token, body: { policy: 'selected' } });
    expect(restored.status).toBe(200);
  }

  // Back to "selected": somebody not marked required signs in with a password alone again.
  const other = await api.activatedPerson(admin, { name: 'After The Policy' });
  expect((await api.login(other)).body.token).toBeTruthy();
});
