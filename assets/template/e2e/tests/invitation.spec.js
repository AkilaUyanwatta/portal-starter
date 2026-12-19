import { AUTH_KEY, TEST_ADMIN, expect, nextCode, test } from '../support/fixtures.js';
import { INVITATION, RESET, latestMail } from '../support/mailbox.js';
import { uniqueEmail } from '../support/api.js';

/**
 * Starting an account: an administrator invites somebody with a role, they get
 * a link, choose their own password (and set up two-step login when it is
 * required of them), and are signed in. Nobody types anybody else's password
 * at any point.
 */

const inviteForm = (page) => page.locator('#invite-user');
const row = (page, email) => page.locator('[data-user-list] tr', { hasText: email });

test.describe('inviting someone', () => {
  test('an admin invites a person with a role, and the person is listed as invited', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/users');
    const email = uniqueEmail('invited');

    const form = inviteForm(page);
    await form.locator('[name=name]').fill('Nimal Invited');
    await form.locator('[name=email]').fill(email);
    await form.locator('[name=role]').selectOption('viewer');
    await form.getByRole('button', { name: 'Send invitation' }).click();

    await expect(page.locator('[data-invite-notice]')).toHaveText(`Invitation sent to ${email}.`);
    // The form is ready for the next person.
    await expect(form.locator('[name=name]')).toHaveValue('');

    // Filtered rather than assumed to be on the list's first page: plenty of
    // other people exist by the time this runs.
    await page.locator('[data-filter-email]').fill(email);
    await expect(row(page, email).locator('[data-row-status]')).toHaveText('Invited — not yet set up');
    await expect(row(page, email).locator('[data-row-role]')).toHaveText('Viewer');
  });

  test('the roles on offer are the three, Editor unless chosen otherwise', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/users');
    const role = inviteForm(page).locator('[name=role]');
    await expect(role.locator('option')).toHaveText(['Administrator', 'Editor', 'Viewer']);
    await expect(role).toHaveValue('editor');
  });

  test('there is no password field: an administrator never chooses one', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/users');
    await expect(page.locator('#invite-user input[type=password]')).toHaveCount(0);
    await expect(page.locator('#invite-user [name=password]')).toHaveCount(0);
  });

  test('the invitation email carries a link to the site, not to the API', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/users');
    const email = uniqueEmail('link');

    const form = inviteForm(page);
    await form.locator('[name=name]').fill('Link Checker');
    await form.locator('[name=email]').fill(email);
    await form.getByRole('button', { name: 'Send invitation' }).click();

    await expect.poll(() => latestMail(email, INVITATION)?.link).toMatch(/^http:\/\/localhost:4331\/set-password\?token=[\w-]{43}$/);
  });

  test('inviting an address that already has an account says so, in words', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/users');

    const form = inviteForm(page);
    await form.locator('[name=name]').fill('Someone Again');
    await form.locator('[name=email]').fill(TEST_ADMIN.email);
    await form.getByRole('button', { name: 'Send invitation' }).click();

    await expect(page.locator('[data-invite-error]')).toContainText('already has an account');
  });

  test('"Two-step login required" can be ticked on the invitation, and is kept', async ({ page, api, admin, signIn }) => {
    await signIn(admin, '/admin/users');
    const email = uniqueEmail('required');

    const form = inviteForm(page);
    await form.locator('[name=name]').fill('Required From The Start');
    await form.locator('[name=email]').fill(email);
    await form.getByLabel('Two-step login required').check();
    await form.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.locator('[data-invite-notice]')).toHaveText(`Invitation sent to ${email}.`);

    const { body } = await api.call('GET', `/admin/users?email=${encodeURIComponent(email)}`, { token: admin.token });
    expect(body.users).toEqual([expect.objectContaining({ email, role: 'editor', twoStep: { enabled: false, required: true } })]);
  });
});

test.describe('accepting an invitation', () => {
  /** An invitation sent to a fresh address, returned with its link. */
  async function invitation(api, admin, { name = 'Kamala Accepting', ...rest } = {}) {
    const person = await api.invite(admin, { name, ...rest });
    await expect.poll(() => latestMail(person.email, INVITATION)?.link).toBeTruthy();
    return { ...person, link: latestMail(person.email, INVITATION).link };
  }

  const choosePassword = async (page, password = 'a-long-enough-password') => {
    await page.locator('#password').fill(password);
    await page.locator('#confirm').fill(password);
    await page.getByRole('button', { name: 'Save and sign in' }).click();
  };

  test('the link opens a welcome, and the token is removed from the address bar at once', async ({ page, api, admin }) => {
    const person = await invitation(api, admin);
    await page.goto(person.link);

    await expect(page.locator('[data-heading]')).toHaveText('Set up your account');
    await expect(page.locator('[data-lead]')).toContainText('Welcome, Kamala Accepting');
    await expect(page.locator('#set-password-form')).toBeVisible();
    // A live credential must not sit in browser history or a screenshot.
    await expect(page).toHaveURL('/set-password');
  });

  test('a short password, and two that differ, are each told what to fix', async ({ page, api, admin }) => {
    const person = await invitation(api, admin);
    await page.goto(person.link);

    await choosePassword(page, 'short');
    await expect(page.locator('#set-password-form [data-error]')).toHaveText('Your password must be at least 10 characters.');

    await page.locator('#password').fill('a-long-enough-password');
    await page.locator('#confirm').fill('a-different-one-entirely');
    await page.getByRole('button', { name: 'Save and sign in' }).click();
    await expect(page.locator('#set-password-form [data-error]')).toHaveText('Those two passwords are not the same.');
  });

  test('choosing a password signs the person in and lands them on the dashboard, with their role\'s tools', async ({ page, api, admin }) => {
    const person = await invitation(api, admin, { name: 'Ruwan Editor', role: 'editor' });
    await page.goto(person.link);
    await choosePassword(page);

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome, Ruwan Editor');
    await expect(page.locator('[data-role-badge]')).toHaveText('Role: Editor');
    // Managing other people's accounts and the site-wide tools are an
    // administrator's: an editor is offered none of them.
    const tiles = page.locator('#admin-content h2:visible');
    await expect(tiles).toHaveCount(0);
  });

  test('the new password is the one that works from then on', async ({ page, api, admin }) => {
    const person = await invitation(api, admin);
    await page.goto(person.link);
    await choosePassword(page);
    await expect(page).toHaveURL(/\/admin$/);

    await page.locator('[data-account-toggle]').click();
    await page.locator('[data-sign-out]').click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel('Email', { exact: true }).fill(person.email);
    await page.getByLabel('Password', { exact: true }).fill('a-long-enough-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL('/admin');
  });

  test('when two-step login is required, it is set up before the person gets in', async ({ page, api, admin }) => {
    const person = await invitation(api, admin, { name: 'Must Use Codes', twoStepRequired: true });
    await page.goto(person.link);
    await choosePassword(page);

    const setup = page.locator('[data-two-step-setup]');
    await expect(setup.getByRole('heading', { name: 'Set up two-step login' })).toBeVisible();
    await expect(setup.locator('[data-required-lead]')).toBeVisible();
    // Not signed in yet: the password alone earned no session.
    expect(await page.evaluate((key) => localStorage.getItem(key), AUTH_KEY)).toBeNull();

    await expect(setup.locator('[data-qr] svg')).toBeVisible();
    const secret = (await setup.locator('[data-secret]').textContent()).replace(/\s/g, '');
    await setup.locator('#two-step-setup-code').fill(await nextCode(secret));
    await setup.getByRole('button', { name: 'Turn on two-step login' }).click();

    const codes = page.locator('[data-two-step-codes]');
    await expect(codes.getByRole('heading', { name: 'Save your backup codes' })).toBeVisible();
    await expect(codes.locator('[data-codes] li')).toHaveCount(10);
    await codes.getByRole('button', { name: 'I have saved them' }).click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.locator('[data-two-step-badge]')).toHaveText('2-step login on');
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), AUTH_KEY);
    expect(stored.user).toMatchObject({ name: 'Must Use Codes', twoStep: true });
  });

  test('the link works once: a second visit is told it has already been used', async ({ page, api, admin }) => {
    const person = await invitation(api, admin);
    await page.goto(person.link);
    await choosePassword(page);
    await expect(page).toHaveURL(/\/admin$/);

    await page.goto(person.link);
    await expect(page.locator('[data-status]')).toContainText('expired or has already been used');
    await expect(page.locator('#set-password-form')).toBeHidden();
  });

  test('a mistyped password does not burn the link', async ({ page, api, admin }) => {
    const person = await invitation(api, admin);
    await page.goto(person.link);

    await choosePassword(page, 'short');
    await expect(page.locator('#set-password-form [data-error]')).toBeVisible();

    await choosePassword(page);
    await expect(page).toHaveURL(/\/admin$/);
  });

  test('a link that was never issued gets no form at all', async ({ page }) => {
    await page.goto('/set-password?token=this-was-never-issued');
    await expect(page.locator('[data-status]')).toContainText('expired or has already been used');
    await expect(page.locator('#set-password-form')).toBeHidden();
  });

  test('a page opened with no code says what is missing', async ({ page }) => {
    await page.goto('/set-password');
    await expect(page.locator('[data-status]')).toContainText('missing its code');
  });

  test('sending the invitation again retires the first link', async ({ page, api, admin }) => {
    const person = await invitation(api, admin);
    const first = person.link;

    const { status } = await api.call('POST', `/admin/users/${person.id}/invite`, { token: admin.token });
    expect(status).toBe(200);
    await expect.poll(() => latestMail(person.email, INVITATION).link).not.toBe(first);

    await page.goto(first);
    await expect(page.locator('[data-status]')).toContainText('expired or has already been used');

    await page.goto(latestMail(person.email, INVITATION).link);
    await expect(page.locator('#set-password-form')).toBeVisible();
  });
});

test.describe('choosing a new password after forgetting one', () => {
  test('the reset link is worded as a reset, and replaces the old password', async ({ page, api, admin }) => {
    const person = await api.activatedPerson(admin, { name: 'Forgetful Again' });

    await page.goto('/login');
    await page.locator('[data-forgot-toggle]').click();
    await page.locator('#forgot-email').fill(person.email);
    await page.getByRole('button', { name: 'Send me a link' }).click();
    await expect.poll(() => latestMail(person.email, RESET)?.link).toBeTruthy();

    await page.goto(latestMail(person.email, RESET).link);
    await expect(page.locator('[data-heading]')).toHaveText('Choose a new password');
    await page.locator('#password').fill('a-replacement-password');
    await page.locator('#confirm').fill('a-replacement-password');
    await page.getByRole('button', { name: 'Save and sign in' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    // The old one is dead; the new one lives.
    const old = await api.login({ email: person.email, password: person.password });
    expect(old.status).toBe(401);
    const fresh = await api.login({ email: person.email, password: 'a-replacement-password' });
    expect(fresh.status).toBe(200);
  });

  test('someone with two-step login on still gives a code after a reset', async ({ page, api, admin }) => {
    const person = await api.activatedPerson(admin, { name: 'Reset With Codes', twoStep: true });
    expect((await api.call('POST', `/admin/users/${person.id}/reset`, { token: admin.token })).status).toBe(200);
    await expect.poll(() => latestMail(person.email, RESET)?.link).toBeTruthy();

    await page.goto(latestMail(person.email, RESET).link);
    await page.locator('#password').fill('a-replacement-password');
    await page.locator('#confirm').fill('a-replacement-password');
    await page.getByRole('button', { name: 'Save and sign in' }).click();

    const step = page.locator('[data-two-step-verify]');
    await expect(step).toBeVisible();
    await step.getByLabel('6-digit code').fill(await nextCode(person.secret));
    await step.getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/admin$/);
  });
});
