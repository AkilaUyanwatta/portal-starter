import {
  TEST_ADMIN,
  TEST_DISABLED_USER,
  TEST_EXPIRED_USER,
  TEST_INVITED_USER,
  TEST_EDITOR,
  TEST_VIEWER,
  collectDialogs,
  expect,
  test as base,
} from '../support/fixtures.js';
import { INVITATION, RESET, latestMail, mailTo } from '../support/mailbox.js';

/**
 * Administering people: who may, what an administrator can change, and the
 * rules that stop anyone locking themselves or everyone out.
 *
 * Nothing here changes a shared fixture: anything that is disabled, renamed,
 * re-roled, expired or deleted is a person made for that test, so the tests can
 * run in any order and in parallel. The last-administrator rule needs every
 * other administrator out of the way, so it is in site-wide.exclusive.spec.js,
 * which runs alone after the rest.
 */

/**
 * `managePerson({ role, name, activate })`: makes a person of their own through
 * the API, signs TEST_ADMIN in, and opens that person's page.
 */
const test = base.extend({
  managePerson: async ({ page, api, admin, signIn }, use) => {
    await use(async ({ role = 'editor', name = 'Managed Person', activate = true } = {}) => {
      const person = activate ? await api.activatedPerson(admin, { name, role }) : await api.invite(admin, { name, role });
      await signIn(admin, `/admin/user?id=${person.id}`);
      await expect(page.locator('[data-user-name]')).toHaveText(name);
      return person;
    });
  },
});

const rows = (page) => page.locator('[data-user-list] tr');
const rowFor = (page, email) => page.locator('[data-user-list] tr', { hasText: email });
const message = (page) => page.locator('[data-person-message]');
/**
 * Types into the name filter and waits for the list to take it (the filter
 * lands in the address once typing pauses). Paging before then would race the
 * pending filter, which starts again from the first page.
 */
const filterByName = async (page, text) => {
  await page.locator('[data-filter-name]').fill(text);
  await expect(page).toHaveURL((url) => url.searchParams.get('name') === text);
};
/** The dashboard's cards this role is shown (the others are in the page, hidden). */
const tiles = (page) => page.locator('#admin-content h2:visible');

test.describe('who can reach the users pages', () => {
  test('an administrator is offered Users, and can open it', async ({ page, admin, signIn }) => {
    await signIn(admin);
    await expect(tiles(page)).toContainText(['Users']);
    await page.locator('#admin-content').getByRole('link', { name: /Users/ }).click();
    await expect(page).toHaveURL(/\/admin\/users\/?$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible();
  });

  test('any member of staff can find the back office from the public header', async ({ page, viewer, signIn }) => {
    await signIn(viewer, '/');
    await expect(page.locator('#auth-admin')).toBeVisible();
  });

  for (const [who, fixture] of [['an editor', TEST_EDITOR], ['a viewer', TEST_VIEWER]]) {
    test(`${who} is not offered Users, and is turned away from the pages with a notice`, async ({ page, api, signIn }) => {
      await signIn(await api.signIn(fixture));
      await expect(tiles(page)).not.toContainText(['Users']);

      for (const path of ['/admin/users', `/admin/user?id=${(await api.signIn(fixture)).user.id}`]) {
        await page.goto(path);
        await expect(page).toHaveURL(/\/admin\/?$/);
        await expect(page.locator('#admin-denied')).toHaveText('You do not have access to that page.');
      }
    });

    test(`${who} gets nobody's details, and changes nothing, even from the API directly`, async ({ api, admin }) => {
      const session = await api.signIn(fixture);
      const call = (method, path, body) => api.call(method, path, { token: session.token, body });
      expect((await call('GET', '/admin/users')).status).toBe(403);
      expect((await call('GET', `/admin/users/${admin.user.id}`)).status).toBe(403);
      expect((await call('POST', '/admin/users', { name: 'Nope', email: 'nope@test.invalid', role: 'admin' })).status).toBe(403);
      expect((await call('PATCH', `/admin/users/${session.user.id}`, { role: 'admin' })).status).toBe(403);
    });
  }

  test('only administrators are offered the site-wide settings and reports', async ({ page, editor, admin, signIn }) => {
    await signIn(editor);
    await expect(tiles(page)).toHaveCount(0);

    await signIn(admin);
    await expect(tiles(page)).toHaveText([
      'Analytics', 'Audit log',
      'Users', 'Two-step login', 'Languages', 'Translations', 'Privacy notice', 'Site images',
    ]);
  });
});

test.describe('the list', () => {
  const filterFor = (page, email) => page.locator('[data-filter-email]').fill(email);

  test('an administrator sees everyone, with their role', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/users');

    // Filtered one at a time: with many people across the suite, a specific
    // fixture is not guaranteed to land on the list's first page unfiltered.
    for (const [fixture, role] of [[TEST_ADMIN, 'Administrator'], [TEST_EDITOR, 'Editor'], [TEST_VIEWER, 'Viewer']]) {
      await filterFor(page, fixture.email);
      await expect(rows(page)).toHaveCount(1);
      await expect(rowFor(page, fixture.email).locator('[data-row-role]')).toHaveText(role);
    }
  });

  test('says what state each account is in', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/users');

    for (const [email, expected] of [
      [TEST_DISABLED_USER.email, 'Disabled'],
      [TEST_INVITED_USER.email, 'Invited — not yet set up'],
      [TEST_EXPIRED_USER.email, 'Expired 1 Jan 2020'],
      [TEST_VIEWER.email, 'Active'],
    ]) {
      await filterFor(page, email);
      await expect(rowFor(page, email).locator('[data-row-status]')).toHaveText(expected);
    }
  });
});

test.describe('filtering and paging the list', () => {
  // Named uniquely per test, so a match is never confused with a fixture
  // person or with another test's people.
  const label = () => `Filter${Date.now()}${Math.floor(Math.random() * 1000)}`;

  test('typing a name filters the list, without a submit, once typing pauses', async ({ page, api, admin, signIn }) => {
    const tag = label();
    const match = await api.invite(admin, { name: `${tag} Match` });
    await api.invite(admin, { name: 'Somebody Else Entirely' });

    await signIn(admin, '/admin/users');
    await page.locator('[data-filter-name]').fill(tag);

    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText(match.email);
  });

  test('typing an address filters the list the same way', async ({ page, api, admin, signIn }) => {
    const person = await api.invite(admin);

    await signIn(admin, '/admin/users');
    await page.locator('[data-filter-email]').fill(person.email.split('@')[0]);

    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText(person.email);
  });

  test('the role filter narrows the list, and is kept in the address', async ({ page, api, admin, signIn }) => {
    const tag = label();
    const viewer = await api.invite(admin, { name: `${tag} Viewer`, role: 'viewer' });
    await api.invite(admin, { name: `${tag} Editor`, role: 'editor' });

    await signIn(admin, '/admin/users');
    await page.locator('[data-filter-name]').fill(tag);
    await expect(rows(page)).toHaveCount(2);

    await page.locator('[data-filter-role]').selectOption('viewer');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText(viewer.email);
    await expect(page).toHaveURL(/[?&]role=viewer/);

    // Opened from that address, the list is filtered the same way.
    await page.reload();
    await expect(page.locator('[data-filter-role]')).toHaveValue('viewer');
    await expect(rows(page)).toHaveCount(1);
  });

  test('the two-step filter tells on, required-but-not-set-up and off apart', async ({ page, api, admin, signIn }) => {
    test.slow(); // three people activated, one of them with two-step login set up
    const tag = label();
    const on = await api.activatedPerson(admin, { name: `${tag} On`, twoStep: true });
    const required = await api.invite(admin, { name: `${tag} Required`, twoStepRequired: true });
    const off = await api.invite(admin, { name: `${tag} Off` });

    await signIn(admin, '/admin/users');
    await page.locator('[data-filter-name]').fill(tag);
    await expect(rows(page)).toHaveCount(3);
    await expect(rowFor(page, on.email).locator('[data-row-two-step]')).toHaveText('On');
    await expect(rowFor(page, required.email).locator('[data-row-two-step]')).toHaveText('Required, not set up yet');
    await expect(rowFor(page, off.email).locator('[data-row-two-step]')).toHaveText('Off');

    for (const [value, person] of [['on', on], ['required', required], ['off', off]]) {
      await page.locator('[data-filter-two-step]').selectOption(value);
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page)).toContainText(person.email);
    }
  });

  test('the list is paged 10 at a time, with working Next and Previous buttons', async ({ page, api, admin, signIn }) => {
    const tag = label();
    for (let n = 1; n <= 11; n += 1) await api.invite(admin, { name: `${tag} ${String(n).padStart(2, '0')}` });

    await signIn(admin, '/admin/users');
    await filterByName(page, tag);

    await expect(rows(page)).toHaveCount(10);
    await expect(page.locator('[data-page-prev]')).toBeDisabled();
    await expect(page.locator('[data-page-next]')).toBeEnabled();

    await page.locator('[data-page-next]').click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText(`${tag} 11`);
    await expect(page.locator('[data-page-next]')).toBeDisabled();
    await expect(page.locator('[data-page-prev]')).toBeEnabled();

    await page.locator('[data-page-prev]').click();
    await expect(rows(page)).toHaveCount(10);
    await expect(page.locator('[data-page-prev]')).toBeDisabled();
  });

  test('changing the filter always returns to the first page', async ({ page, api, admin, signIn }) => {
    const tag = label();
    for (let n = 1; n <= 11; n += 1) await api.invite(admin, { name: `${tag} ${String(n).padStart(2, '0')}` });

    await signIn(admin, '/admin/users');
    await filterByName(page, tag);
    await expect(rows(page)).toHaveCount(10);
    await page.locator('[data-page-next]').click();
    await expect(rows(page)).toHaveCount(1);

    // Narrows to 9 of the 11 (" 01".." 09"). If the page had not reset, this
    // would still be asking for skip=10 into a 9-row result and show nothing.
    await filterByName(page, `${tag} 0`);
    await expect(rows(page)).toHaveCount(9);
    await expect(page.locator('[data-page-prev]')).toBeDisabled();
  });

  test('a filter matching nobody says so, rather than showing an empty page silently', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/users');
    await page.locator('[data-filter-name]').fill(`No Such Person ${Date.now()}`);

    await expect(rows(page)).toHaveCount(0);
    await expect(page.locator('[data-list-status]')).toBeVisible();
    await expect(page.locator('[data-list-status]')).toContainText(/nobody/i);
  });
});

test.describe('renaming, disabling and enabling', () => {
  test('renaming changes the heading', async ({ page, admin, signIn, managePerson }) => {
    const person = await managePerson();

    await page.locator('[data-name-input]').fill('Renamed By An Admin');
    await page.getByRole('button', { name: 'Save details' }).click();

    await expect(page.locator('[data-user-name]')).toHaveText('Renamed By An Admin');
    await expect(message(page)).toHaveText('Saved.');
    await signIn(admin, '/admin/users');
    await page.locator('[data-filter-email]').fill(person.email);
    await expect(rowFor(page, person.email)).toContainText('Renamed By An Admin');
  });

  test('disabling stops sign-in; enabling emails a link and demands a new password', async ({ page, api, managePerson }) => {
    const dialogs = collectDialogs(page);
    const person = await managePerson();
    const signInAs = (password) => api.login({ email: person.email, password });

    expect((await signInAs(person.password)).status).toBe(200);

    await page.locator('[data-status-toggle]').click();
    await expect(page.locator('[data-user-status]')).toHaveText('Disabled');
    await expect(page.locator('[data-status-toggle]')).toHaveText('Enable and send an invitation');
    expect((await signInAs(person.password)).status).toBe(401);
    expect(dialogs[0].message).toMatch(/Disable Managed Person\?/);

    const invitationsBefore = mailTo(person.email, INVITATION).length;
    await page.locator('[data-status-toggle]').click();
    await expect(page.locator('[data-user-status]')).toHaveText('Invited — not yet set up');

    // The confirmation warns, and the result reports.
    expect(dialogs[1].message).toMatch(/emailed a link to choose a new password.*old password will no longer work/);
    await expect(message(page)).toHaveText(`An invitation has been sent to ${person.email}.`);
    await expect.poll(() => mailTo(person.email, INVITATION).length).toBe(invitationsBefore + 1);

    // Still refused: the account is `invited` until they choose a new password.
    // (That the old password *hash* is discarded as well is not observable from
    // outside — an invited account cannot sign in whatever it holds — so it is
    // asserted where it can be seen: the repository's integration test.)
    expect((await signInAs(person.password)).status).toBe(401);
  });

  test('the person can then choose a new password from that email', async ({ page, api, managePerson }) => {
    collectDialogs(page);
    const person = await managePerson();

    await page.locator('[data-status-toggle]').click();
    await expect(page.locator('[data-user-status]')).toHaveText('Disabled');
    await page.locator('[data-status-toggle]').click();
    await expect(page.locator('[data-user-status]')).toHaveText('Invited — not yet set up');

    await expect.poll(() => latestMail(person.email, INVITATION)?.token).toBeTruthy();
    const { status } = await api.call('POST', '/auth/set-password', {
      body: { token: latestMail(person.email, INVITATION).token, password: 'a-fresh-long-password' },
    });
    expect(status).toBe(200);
    expect((await api.login({ email: person.email, password: 'a-fresh-long-password' })).status).toBe(200);
  });

  test('declining the confirmation changes nothing', async ({ page, managePerson }) => {
    collectDialogs(page, { accept: false });
    await managePerson();

    await page.locator('[data-status-toggle]').click();
    await expect(page.locator('[data-user-status]')).toHaveText('Active');
  });
});

test.describe('editing the email address', () => {
  test('changes it, and it reads back on the list', async ({ page, admin, signIn, managePerson }) => {
    await managePerson();
    const corrected = `corrected-${Math.random().toString(36).slice(2, 8)}@test.invalid`;

    await page.locator('[data-email-input]').fill(corrected);
    await page.getByRole('button', { name: 'Save details' }).click();

    await expect(page.locator('[data-user-email]')).toHaveText(corrected);
    await signIn(admin, '/admin/users');
    await page.locator('[data-filter-email]').fill(corrected);
    await expect(rowFor(page, corrected)).toHaveCount(1);
  });

  test('an address that already belongs to someone else is refused, in words', async ({ page, managePerson }) => {
    await managePerson();

    await page.locator('[data-email-input]').fill(TEST_VIEWER.email);
    await page.getByRole('button', { name: 'Save details' }).click();

    await expect(message(page)).toHaveText(`${TEST_VIEWER.email} already has an account`);
    await expect(message(page)).toHaveAttribute('role', 'alert');
  });

  test('correcting an invited person\'s address re-sends the invitation to it, and retires the old link', async ({ page, api, admin, signIn }) => {
    const person = await api.invite(admin, { name: 'Typo Person' });
    await expect.poll(() => latestMail(person.email, INVITATION)?.link).toBeTruthy();
    const staleLink = latestMail(person.email, INVITATION).link;

    await signIn(admin, `/admin/user?id=${person.id}`);
    const corrected = `corrected-${person.id}@test.invalid`;
    await page.locator('[data-email-input]').fill(corrected);
    await page.getByRole('button', { name: 'Save details' }).click();

    await expect(page.locator('[data-user-email]')).toHaveText(corrected);
    await expect(page.locator('[data-user-status]')).toHaveText('Invited — not yet set up');
    await expect.poll(() => latestMail(corrected, INVITATION)?.link).toBeTruthy();

    // The link already sent to the mistyped address must not still work.
    const stale = await api.call('POST', '/auth/token-check', {
      body: { token: new URL(staleLink).searchParams.get('token') },
    });
    expect(stale.status).toBe(404);

    // ...and the corrected one does.
    const check = await api.call('POST', '/auth/token-check', {
      body: { token: new URL(latestMail(corrected, INVITATION).link).searchParams.get('token') },
    });
    expect(check.status).toBe(200);
  });

  test('correcting an active person\'s address does not ask them to set a password again', async ({ page, managePerson }) => {
    const person = await managePerson();
    const before = mailTo(person.email).length;
    const corrected = `corrected-${person.id}@test.invalid`;

    await page.locator('[data-email-input]').fill(corrected);
    await page.getByRole('button', { name: 'Save details' }).click();

    await expect(page.locator('[data-user-status]')).toHaveText('Active');
    await expect(page.locator('[data-user-email]')).toHaveText(corrected);
    expect(mailTo(person.email).length).toBe(before); // nothing new sent to either address
    expect(mailTo(corrected).length).toBe(0);
  });

  test('signs in with the corrected address, not the old one', async ({ page, api, managePerson }) => {
    const person = await managePerson();
    const corrected = `corrected-${person.id}@test.invalid`;

    await page.locator('[data-email-input]').fill(corrected);
    await page.getByRole('button', { name: 'Save details' }).click();
    await expect(page.locator('[data-user-email]')).toHaveText(corrected);

    expect((await api.login({ email: person.email, password: person.password })).status).toBe(401);
    expect((await api.login({ email: corrected, password: person.password })).status).toBe(200);
  });

  test('name and address are saved together', async ({ page, managePerson }) => {
    const person = await managePerson();
    const corrected = `corrected-${person.id}@test.invalid`;

    await page.locator('[data-name-input]').fill('Corrected Name');
    await page.locator('[data-email-input]').fill(corrected);
    await page.getByRole('button', { name: 'Save details' }).click();

    await expect(page.locator('[data-user-name]')).toHaveText('Corrected Name');
    await expect(page.locator('[data-user-email]')).toHaveText(corrected);
  });
});

test.describe('an end date', () => {
  test('an end date in the past stops sign-in, and removing it restores access', async ({ page, api, managePerson }) => {
    const person = await managePerson();
    const canSignIn = async () => (await api.login({ email: person.email, password: person.password })).status === 200;

    await page.locator('[data-expiry-input]').fill('2020-06-01');
    await page.getByRole('button', { name: 'Save date' }).click();
    await expect(page.locator('[data-user-status]')).toHaveText('Expired 1 Jun 2020');
    expect(await canSignIn()).toBe(false);

    await page.getByRole('button', { name: 'No end date' }).click();
    await expect(page.locator('[data-user-status]')).toHaveText('Active');
    expect(await canSignIn()).toBe(true);
  });

  test('a date in the future changes nothing yet, and is shown on the list', async ({ page, api, admin, signIn, managePerson }) => {
    const person = await managePerson();

    await page.locator('[data-expiry-input]').fill('2099-12-31');
    await page.getByRole('button', { name: 'Save date' }).click();
    await expect(message(page)).toHaveText('Saved.');
    await expect(page.locator('[data-user-status]')).toHaveText('Active');
    expect((await api.login({ email: person.email, password: person.password })).status).toBe(200);

    await signIn(admin, '/admin/users');
    await page.locator('[data-filter-email]').fill(person.email);
    await expect(rowFor(page, person.email).locator('[data-row-end]')).toHaveText('31 Dec 2099');
  });

  // Regression: the date input once read back a day late west of UTC, because
  // "the end of the day you picked, where you are" was read back as a UTC date.
  for (const timezoneId of ['America/Mexico_City', 'Pacific/Auckland', 'Asia/Colombo', 'Pacific/Kiritimati']) {
    test.describe(`in ${timezoneId}`, () => {
      test.use({ timezoneId });

      test('the date you chose is the date you get back', async ({ page, api, admin, managePerson }) => {
        const person = await managePerson();

        // Each save is checked once the server has answered ("Saved." is
        // written after the answer is drawn), against the field the answer
        // filled and against the stored date read back in this zone.
        for (const date of ['2030-12-31', '2031-01-01', '2032-02-29']) {
          await page.locator('[data-expiry-input]').fill(date);
          await page.getByRole('button', { name: 'Save date' }).click();
          await expect(message(page)).toHaveText('Saved.');
          await expect(page.locator('[data-expiry-input]')).toHaveValue(date);

          const { body } = await api.call('GET', `/admin/users/${person.id}`, { token: admin.token });
          const local = await page.evaluate((iso) => {
            const d = new Date(iso);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          }, body.user.expiresAt);
          expect(local).toBe(date);
        }
      });
    });
  }
});

test.describe('roles', () => {
  test('a role is changed in place, and the list says so', async ({ page, api, admin, signIn, managePerson }) => {
    const person = await managePerson({ role: 'viewer' });
    await expect(page.locator('[data-role-select]')).toHaveValue('viewer');

    await page.locator('[data-role-select]').selectOption('editor');
    await expect(message(page)).toHaveText('Saved.');
    const { body } = await api.call('GET', `/admin/users/${person.id}`, { token: admin.token });
    expect(body.user.role).toBe('editor');

    await signIn(admin, '/admin/users');
    await page.locator('[data-filter-email]').fill(person.email);
    await expect(rowFor(page, person.email).locator('[data-row-role]')).toHaveText('Editor');
  });

  test('a new role applies from the person\'s next sign-in', async ({ api, admin }) => {
    const person = await api.activatedPerson(admin, { role: 'viewer' });
    const readLog = (session) => api.call('GET', '/admin/activity', { token: session.token });
    expect((await readLog(person.session)).status).toBe(403);

    expect((await api.call('PATCH', `/admin/users/${person.id}`, { token: admin.token, body: { role: 'admin' } })).status).toBe(200);
    const again = await api.signIn(person);
    expect(again.user.role).toBe('admin');
    expect((await readLog(again)).status).toBe(200);
  });

  test('an unknown role is refused', async ({ api, admin }) => {
    const person = await api.invite(admin);
    const { status } = await api.call('PATCH', `/admin/users/${person.id}`, { token: admin.token, body: { role: 'super' } });
    expect(status).toBe(400);
    expect((await api.call('POST', '/admin/users', { token: admin.token, body: { name: 'X', email: 'x-role@test.invalid', role: 'recruiter' } })).status).toBe(400);
  });
});

test.describe('your own account', () => {
  test('cannot be disabled, given an end date or deleted from the page', async ({ page, admin, signIn }) => {
    await signIn(admin, `/admin/user?id=${admin.user.id}`);
    await expect(page.locator('[data-self-note]')).toBeVisible();

    await expect(page.locator('[data-status-toggle]')).toBeHidden();
    await expect(page.locator('[data-delete-user]')).toBeHidden();
    await expect(page.locator('[data-expiry-block]')).toBeHidden();
  });

  test('changing your own role is refused, with the reason, and the role is put back', async ({ page, admin, signIn }) => {
    await signIn(admin, `/admin/user?id=${admin.user.id}`);
    await expect(page.locator('[data-role-select]')).toHaveValue('admin');

    await page.locator('[data-role-select]').selectOption('viewer');
    await expect(message(page)).toHaveText('you cannot change your own role');
    await expect(message(page)).toHaveAttribute('role', 'alert');
    await expect(page.locator('[data-role-select]')).toHaveValue('admin');
  });

  test('...and the API refuses each change to yourself, with a reason', async ({ api, admin }) => {
    const id = admin.user.id;
    const call = (method, body) => api.call(method, `/admin/users/${id}`, { token: admin.token, body });

    expect(await call('PATCH', { role: 'viewer' })).toEqual({ status: 409, body: { error: 'you cannot change your own role' } });
    expect(await call('PATCH', { status: 'disabled' })).toEqual({ status: 409, body: { error: 'you cannot change your own status' } });
    expect(await call('PATCH', { expiresAt: '2020-01-01T00:00:00Z' })).toEqual({
      status: 409,
      body: { error: 'you cannot set an end date on your own account' },
    });
    expect(await call('DELETE')).toEqual({ status: 409, body: { error: 'you cannot delete your own account' } });
    expect((await api.call('GET', `/admin/users/${id}`, { token: admin.token })).body.user).toMatchObject({ role: 'admin', status: 'active' });
  });
});

test.describe('sending links', () => {
  test('an invited person can be sent the invitation again', async ({ page, managePerson }) => {
    const person = await managePerson({ activate: false });

    await expect(page.locator('[data-send-reset]')).toBeHidden(); // no password to reset yet
    await expect.poll(() => mailTo(person.email, INVITATION).length).toBe(1);
    await page.getByRole('button', { name: 'Send the invitation again' }).click();

    await expect(message(page)).toHaveText(`Another invitation has been sent to ${person.email}.`);
    await expect.poll(() => mailTo(person.email, INVITATION).length).toBe(2);
  });

  test('an active person can be sent a reset link, and not an invitation', async ({ page, managePerson }) => {
    const person = await managePerson();

    await expect(page.getByRole('button', { name: 'Send the invitation again' })).toBeHidden();
    await page.getByRole('button', { name: 'Send a password reset link' }).click();

    await expect(message(page)).toHaveText(`A reset link has been sent to ${person.email}.`);
    await expect.poll(() => latestMail(person.email, RESET)?.subject).toMatch(/reset your/i);
  });
});

test.describe('deleting', () => {
  test('removes the person for good, and returns to the list', async ({ page, api, managePerson }) => {
    const dialogs = collectDialogs(page);
    const person = await managePerson();

    await page.locator('[data-delete-user]').click();

    await expect(page).toHaveURL(/\/admin\/users\/?$/);
    expect(dialogs[0].message).toMatch(/Delete Managed Person\?.*cannot be recovered.*disable it instead/s);
    await expect(rowFor(page, person.email)).toHaveCount(0);
    expect((await api.login({ email: person.email, password: person.password })).status).toBe(401);
  });

  test('the address can be invited again afterwards', async ({ page, api, admin, managePerson }) => {
    collectDialogs(page);
    const person = await managePerson({ activate: false });
    await page.locator('[data-delete-user]').click();
    await expect(page).toHaveURL(/\/admin\/users\/?$/);

    const again = await api.invite(admin, { name: 'Back Again', email: person.email });
    expect(again.email).toBe(person.email);
  });

  test('declining the confirmation deletes nothing', async ({ page, managePerson }) => {
    collectDialogs(page, { accept: false });
    const person = await managePerson();

    await page.locator('[data-delete-user]').click();
    await expect(page).toHaveURL(new RegExp(`/admin/user\\?id=${person.id}`));
    await expect(page.locator('[data-user-name]')).toBeVisible();
  });
});

test.describe('a person who is not there', () => {
  test('an unknown id is "no such user"', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/user?id=6ab00000000000000000dead');
    await expect(page.locator('[data-editor-status]')).toHaveText('no such user');
    await expect(page.locator('[data-editor-body]')).toBeHidden();
  });

  test('a page opened with no person named says so', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/user');
    await expect(page.locator('[data-editor-status]')).toHaveText('No person was named.');
  });
});
