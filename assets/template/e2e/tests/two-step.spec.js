import {
  AUTH_KEY,
  TEST_TWO_STEP_BACKUP_CODES,
  TEST_TWO_STEP_SECRET,
  TEST_TWO_STEP_USER,
  collectDialogs,
  expect,
  nextCode,
  signInThroughForm,
  signInWithTwoStep,
  test,
  wrongCode,
} from '../support/fixtures.js';
import { INVITATION, latestMail } from '../support/mailbox.js';

/**
 * Two-step login: a code from an authenticator app after the password. Codes
 * are computed from the secret, as the app would (support/two-step.js).
 *
 * The policy "everyone must" is site-wide, so it is tested in
 * site-wide.exclusive.spec.js; here "required" is always one person's own
 * flag, set on people made for the test.
 */

const WRONG = 'That code is not right. Codes change every 30 seconds: check the app and try again.';
const RESTART = 'Too many tries, or this took too long. Please sign in again.';
const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), AUTH_KEY);
const verifyStep = (page) => page.locator('[data-two-step-verify]');

test.describe('signing in with a code', () => {
  // TEST_TWO_STEP_USER's codes are one per 30 s step and never twice: run
  // these in order, in one worker, so they do not spend each other's steps.
  test.describe.configure({ mode: 'default' });

  test('the password is followed by a code, and then you are in', async ({ page }) => {
    await signInThroughForm(page, TEST_TWO_STEP_USER.email, TEST_TWO_STEP_USER.password);
    await expect(verifyStep(page)).toBeVisible();
    await expect(page.locator('#login-form')).toBeHidden();
    // The password alone earned no session.
    expect(await stored(page)).toBeNull();

    await verifyStep(page).getByLabel('6-digit code').fill(await nextCode(TEST_TWO_STEP_SECRET));
    await verifyStep(page).getByRole('button', { name: 'Continue' }).click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.locator('[data-two-step-badge]')).toHaveText('2-step login on');
    expect((await stored(page)).user).toMatchObject({ name: TEST_TWO_STEP_USER.name, role: 'editor', twoStep: true });
  });

  test('a wrong code says so and lets you try again', async ({ page }) => {
    await signInThroughForm(page, TEST_TWO_STEP_USER.email, TEST_TWO_STEP_USER.password);
    await verifyStep(page).getByLabel('6-digit code').fill(wrongCode(TEST_TWO_STEP_SECRET));
    await verifyStep(page).getByRole('button', { name: 'Continue' }).click();
    await expect(verifyStep(page).locator('[data-error]')).toHaveText(WRONG);

    await verifyStep(page).getByLabel('6-digit code').fill(await nextCode(TEST_TWO_STEP_SECRET));
    await verifyStep(page).getByRole('button', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/admin$/);
  });

  test('a backup code gets you in once, and never again', async ({ page, api }) => {
    const code = TEST_TWO_STEP_BACKUP_CODES[0];
    await signInWithTwoStep(page, { ...TEST_TWO_STEP_USER, backupCode: code });
    await expect(page).toHaveURL(/\/admin$/);

    const { body } = await api.login(TEST_TWO_STEP_USER);
    const again = await api.call('POST', '/auth/two-step/verify', { body: { challenge: body.challenge, code } });
    expect(again).toEqual({ status: 400, body: { error: 'invalid code' } });
  });

  test('five wrong codes, and the sign-in starts again from the password', async ({ page }) => {
    await signInThroughForm(page, TEST_TWO_STEP_USER.email, TEST_TWO_STEP_USER.password);
    const step = verifyStep(page);

    const submit = async () => {
      await step.getByLabel('6-digit code').fill(wrongCode(TEST_TWO_STEP_SECRET));
      const answer = page.waitForResponse((response) => response.url().endsWith('/auth/two-step/verify'));
      await step.getByRole('button', { name: 'Continue' }).click();
      return (await answer).status();
    };
    for (let n = 1; n <= 5; n += 1) {
      expect(await submit(), `wrong code ${n}`).toBe(400);
      await expect(step.locator('[data-error]')).toHaveText(WRONG);
    }
    // The challenge is spent: even a right code would not do now.
    expect(await submit()).toBe(401);

    await expect(step).toBeHidden();
    await expect(page.locator('#login-form')).toBeVisible();
    await expect(page.locator('#login-error')).toHaveText(RESTART);
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
  });

  test('"Start again" goes back to the password', async ({ page }) => {
    await signInThroughForm(page, TEST_TWO_STEP_USER.email, TEST_TWO_STEP_USER.password);
    await verifyStep(page).getByRole('button', { name: 'Start again' }).click();
    await expect(verifyStep(page)).toBeHidden();
    await expect(page.locator('#login-form')).toBeVisible();
    await expect(page.locator('#login-error')).toBeHidden();
  });
});

test.describe('required, and not set up yet', () => {
  test('an administrator marks a new person required; accepting the invitation, they must set it up', async ({ page, api, admin, signIn, anonymous }) => {
    const person = await api.invite(admin, { name: 'Marked Required' });

    await signIn(admin, `/admin/user?id=${person.id}`);
    await expect(page.locator('[data-two-step-state]')).toHaveText('Off.');
    await page.getByLabel('Two-step login required').check();
    await expect(page.locator('[data-person-message]')).toHaveText('Saved.');
    await expect(page.locator('[data-two-step-state]')).toHaveText('Required: they set it up at their next sign-in.');

    // The person, in a browser of their own.
    await expect.poll(() => latestMail(person.email, INVITATION)?.link).toBeTruthy();
    await anonymous.goto(latestMail(person.email, INVITATION).link);
    await anonymous.locator('#password').fill('a-long-enough-password');
    await anonymous.locator('#confirm').fill('a-long-enough-password');
    const setupAnswer = anonymous.waitForResponse((response) => response.url().endsWith('/auth/two-step/setup'));
    await anonymous.getByRole('button', { name: 'Save and sign in' }).click();

    const setup = anonymous.locator('[data-two-step-setup]');
    await expect(setup.locator('[data-required-lead]')).toBeVisible();
    const { secret, otpauthUrl } = await (await setupAnswer).json();
    // What an authenticator app reads from the QR code: TOTP, 30 s, 6 digits, SHA-1, for this address.
    const app = new URL(otpauthUrl.replace(/^otpauth:/, 'http:'));
    expect(otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
    expect(decodeURIComponent(app.pathname)).toMatch(new RegExp(`:${person.email}$`));
    expect(Object.fromEntries(app.searchParams)).toEqual({ secret, issuer: expect.any(String), period: '30', digits: '6', algorithm: 'SHA1' });
    // The key to type by hand is the same secret, in groups of four.
    await expect(setup.locator('[data-secret]')).toHaveText(secret.match(/.{1,4}/g).join(' '));
    await expect(setup.locator('[data-qr] svg')).toBeVisible();
    expect(await stored(anonymous)).toBeNull();

    await setup.locator('#two-step-setup-code').fill(await nextCode(secret));
    await setup.getByRole('button', { name: 'Turn on two-step login' }).click();
    const codes = anonymous.locator('[data-two-step-codes] [data-codes] li');
    await expect(codes).toHaveCount(10);
    for (const code of await codes.allTextContents()) expect(code).toMatch(/^[a-z0-9]{4}-[a-z0-9]{4}$/);
    await anonymous.getByRole('button', { name: 'I have saved them' }).click();

    await expect(anonymous).toHaveURL(/\/admin$/);
    expect((await stored(anonymous)).user).toMatchObject({ name: 'Marked Required', twoStep: true });

    await page.reload();
    await expect(page.locator('[data-two-step-state]')).toHaveText('On: they sign in with a code from their authenticator app.');
  });

  test('a wrong first code turns nothing on', async ({ page, api, admin }) => {
    const person = await api.invite(admin, { name: 'Mistyped Setup', twoStepRequired: true });
    await page.goto(`/set-password?token=${await api.invitationToken(person.email)}`);
    await page.locator('#password').fill('a-long-enough-password');
    await page.locator('#confirm').fill('a-long-enough-password');
    await page.getByRole('button', { name: 'Save and sign in' }).click();

    const setup = page.locator('[data-two-step-setup]');
    await expect(setup.locator('[data-secret]')).not.toBeEmpty();
    const secret = (await setup.locator('[data-secret]').textContent()).replace(/\s/g, '');
    await setup.locator('#two-step-setup-code').fill(wrongCode(secret));
    await setup.getByRole('button', { name: 'Turn on two-step login' }).click();

    await expect(setup.locator('[data-error]')).toHaveText(WRONG);
    expect(await stored(page)).toBeNull();
    const { body } = await api.call('GET', `/admin/users/${person.id}`, { token: admin.token });
    expect(body.user.twoStep).toEqual({ enabled: false, required: true });
  });
});

test.describe('your own two-step login, on /admin/account', () => {
  const account = (page) => page.locator('[data-two-step-summary]');

  test('turning it on shows a QR code and the key, then the backup codes', async ({ page, api, admin, signIn }) => {
    const person = await api.activatedPerson(admin, { name: 'Turns It On' });
    await signIn(person.session, '/admin/account');
    await expect(account(page).locator('[data-status]')).toHaveText('Two-step login is off.');
    await expect(page.locator('[data-two-step-badge]')).toHaveText('2-step login off');

    await page.locator('[data-turn-on]').click();
    const setup = page.locator('[data-two-step-setup]');
    await expect(setup.locator('[data-optional-lead]')).toBeVisible();
    await expect(setup.locator('[data-qr] svg')).toBeVisible();
    const secret = (await setup.locator('[data-secret]').textContent()).replace(/\s/g, '');
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);

    await setup.locator('#two-step-setup-code').fill(await nextCode(secret));
    await setup.getByRole('button', { name: 'Turn on two-step login' }).click();
    await expect(page.locator('[data-two-step-codes] [data-codes] li')).toHaveCount(10);
    await page.getByRole('button', { name: 'I have saved them' }).click();

    await expect(account(page).locator('[data-notice]')).toHaveText('Two-step login is now on.');
    await expect(account(page).locator('[data-status]')).toHaveText('Two-step login is on.');
    await expect(account(page).locator('[data-codes-left]')).toHaveText('Backup codes left: 10');
    await expect(page.locator('[data-two-step-badge]')).toHaveText('2-step login on');
    expect((await stored(page)).user.twoStep).toBe(true);

    // And from now on, signing in asks for a code.
    expect((await api.login(person)).body.twoStep).toBe('verify');
  });

  test('says how many backup codes are left, and gives a new set that voids the old', async ({ page, api, admin, signIn }) => {
    const person = await api.activatedPerson(admin, { name: 'New Codes', twoStep: true });
    // One backup code spent signing in elsewhere.
    await api.signIn({ ...person, backupCode: person.backupCodes[0] });

    await signIn(person.session, '/admin/account');
    await expect(account(page).locator('[data-codes-left]')).toHaveText('Backup codes left: 9');

    await page.getByRole('button', { name: 'Get new backup codes' }).click();
    await page.locator('#account-code').fill(await nextCode(person.secret));
    await page.getByRole('button', { name: 'Confirm' }).click();
    const fresh = page.locator('[data-two-step-codes] [data-codes] li');
    await expect(fresh).toHaveCount(10);
    const newCodes = await fresh.allTextContents();
    await page.getByRole('button', { name: 'I have saved them' }).click();
    await expect(account(page).locator('[data-codes-left]')).toHaveText('Backup codes left: 10');

    const { body } = await api.login(person);
    expect((await api.call('POST', '/auth/two-step/verify', { body: { challenge: body.challenge, code: person.backupCodes[1] } })).status).toBe(400);
    expect((await api.call('POST', '/auth/two-step/verify', { body: { challenge: body.challenge, code: newCodes[0] } })).status).toBe(200);
  });

  test('turning it off takes a code from the app; a wrong one is refused', async ({ page, api, admin, signIn }) => {
    const person = await api.activatedPerson(admin, { name: 'Turns It Off', twoStep: true });
    await signIn(person.session, '/admin/account');
    await expect(account(page).locator('[data-status]')).toHaveText('Two-step login is on.');

    await page.getByRole('button', { name: 'Turn off two-step login' }).click();
    await page.locator('#account-code').fill(wrongCode(person.secret));
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.locator('[data-code-form] [data-error]')).toHaveText(WRONG);

    await page.locator('#account-code').fill(await nextCode(person.secret));
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(account(page).locator('[data-notice]')).toHaveText('Two-step login is now off.');
    await expect(account(page).locator('[data-status]')).toHaveText('Two-step login is off.');
    await expect(page.locator('[data-two-step-badge]')).toHaveText('2-step login off');

    expect((await api.login(person)).body.token).toBeTruthy();
  });

  test('cannot be turned off when an administrator requires it', async ({ page, api, admin, signIn }) => {
    const person = await api.activatedPerson(admin, { name: 'Required Person', twoStepRequired: true });
    expect(person.secret).toBeTruthy(); // set up while choosing the password

    await signIn(person.session, '/admin/account');
    await expect(account(page).locator('[data-status]')).toHaveText('Two-step login is on.');
    await expect(account(page).locator('[data-required]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Turn off two-step login' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Get new backup codes' })).toBeVisible();

    const refused = await api.call('DELETE', '/auth/two-step', { token: person.session.token, body: { code: person.backupCodes[0] } });
    expect(refused).toEqual({ status: 403, body: { error: 'two-step login is required for your account' } });
  });
});

test.describe('an administrator resets somebody\'s two-step login', () => {
  test('for a lost phone: it is off, and their next sign-in needs only the password', async ({ page, api, admin, signIn }) => {
    const dialogs = collectDialogs(page);
    const person = await api.activatedPerson(admin, { name: 'Lost Phone', twoStep: true });

    await signIn(admin, `/admin/user?id=${person.id}`);
    await expect(page.locator('[data-two-step-state]')).toHaveText('On: they sign in with a code from their authenticator app.');
    await page.getByRole('button', { name: 'Reset two-step login' }).click();

    expect(dialogs[0].message).toBe("Reset Lost Phone's two-step login? Their authenticator app and backup codes stop working.");
    await expect(page.locator('[data-person-message]')).toHaveText("Lost Phone's two-step login has been reset.");
    await expect(page.locator('[data-two-step-state]')).toHaveText('Off.');
    await expect(page.getByRole('button', { name: 'Reset two-step login' })).toBeHidden();

    expect((await api.login(person)).body.token).toBeTruthy();
  });

  test('when it is required, they set it up again at their next sign-in', async ({ page, api, admin, signIn }) => {
    collectDialogs(page);
    const person = await api.activatedPerson(admin, { name: 'Required Again', twoStepRequired: true });

    await signIn(admin, `/admin/user?id=${person.id}`);
    await page.getByRole('button', { name: 'Reset two-step login' }).click();
    await expect(page.locator('[data-two-step-state]')).toHaveText('Required: they set it up at their next sign-in.');

    expect((await api.login(person)).body.twoStep).toBe('setup');
  });
});

test.describe('the policy page', () => {
  test('an administrator sees the current policy, "Only people I select"', async ({ page, admin, signIn }) => {
    await signIn(admin, '/admin/two-step');
    await expect(page.getByRole('radio', { name: /Only people I select/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: /Everyone must use two-step login/ })).not.toBeChecked();
  });

  test('nobody else may read or change it', async ({ page, api, editor, viewer, signIn }) => {
    for (const session of [editor, viewer]) {
      expect((await api.call('GET', '/admin/settings/two-step', { token: session.token })).status).toBe(403);
      expect((await api.call('PUT', '/admin/settings/two-step', { token: session.token, body: { policy: 'all' } })).status).toBe(403);
    }
    await signIn(editor, '/admin/two-step');
    await expect(page).toHaveURL(/\/admin\/?$/);
    await expect(page.locator('#admin-denied')).toBeVisible();
  });

  test('anything but "all" or "selected" is refused', async ({ api, admin }) => {
    expect((await api.call('PUT', '/admin/settings/two-step', { token: admin.token, body: { policy: 'some' } })).status).toBe(400);
  });
});
