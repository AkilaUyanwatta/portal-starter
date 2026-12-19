import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { createAccountEmails } from '../src/services/accountEmails.js';
import { fakeMailer } from './fakes.js';

/** The invitation and reset messages, called directly with a recording mailer. */

const send = async (kind, options = {}) => {
  const mailer = fakeMailer();
  const emails = createAccountEmails({ mailer, siteBaseUrl: 'https://portal.test/', ...options });
  await emails[kind]({ to: 'someone@test.invalid', name: 'A <b>name</b>', token: 'a b', lifetimeMs: 2 * 86_400_000 });
  return mailer.sent[0];
};

describe('account emails', () => {
  test('an invitation names the portal (Starter App by default) and links to set-password', async () => {
    const message = await send('sendInvitation');
    assert.equal(message.subject, 'Set up your Starter App account');
    assert.match(message.text, /on Starter App\./);
    assert.match(message.text, /https:\/\/portal\.test\/set-password\?token=a%20b/);
    assert.match(message.text, /2 days/);
    assert.match(message.html, /Starter App/);
  });

  test('a reset names the portal it is given', async () => {
    const message = await send('sendPasswordReset', { portalName: 'Acme Careers' });
    assert.equal(message.subject, 'Reset your Acme Careers password');
    assert.match(message.html, /Acme Careers/);
    assert.match(message.text, /48 hours/);
  });

  test('a name, and the portal name, are escaped in the HTML', async () => {
    const message = await send('sendInvitation', { portalName: 'A & B' });
    assert.ok(!message.html.includes('<b>name</b>'));
    assert.ok(message.html.includes('A &amp; B'));
    assert.ok(!message.html.includes('A & B'));
  });
});
