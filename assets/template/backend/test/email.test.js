import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { createConsoleMailer, createSesMailer, createMailer, mailerConfigFromEnv } from '../src/lib/email/index.js';

const message = {
  to: 'nimal@council.org',
  subject: 'Set up your Starter App account',
  text: 'Choose a password: https://portal.test/set-password?token=abc',
  html: '<p>Choose a password</p>',
};

const sesConfig = {
  transport: 'ses',
  from: 'no-reply@portal.example',
  region: 'ap-southeast-1',
  accessKeyId: 'key',
  secretAccessKey: 'secret',
};

describe('mailerConfigFromEnv', () => {
  test('defaults to the console transport, needing nothing else', () => {
    // A developer who has never touched AWS must still be able to run the
    // invitation flow, so none of the SES values may be required here.
    assert.deepEqual(mailerConfigFromEnv({}), { transport: 'console' });
    assert.deepEqual(mailerConfigFromEnv({ EMAIL_TRANSPORT: 'console' }), { transport: 'console' });
  });

  test('reads the SES values when that transport is chosen', () => {
    const config = mailerConfigFromEnv({
      EMAIL_TRANSPORT: 'ses',
      EMAIL_FROM: 'no-reply@portal.example',
      EMAIL_REPLY_TO: 'hello@portal.example',
      SES_REGION: 'ap-southeast-1',
      SES_ACCESS_KEY_ID: 'key',
      SES_SECRET_ACCESS_KEY: 'secret',
      SES_CONFIGURATION_SET: 'portal',
    });
    assert.equal(config.from, 'no-reply@portal.example');
    assert.equal(config.replyTo, 'hello@portal.example');
    assert.equal(config.configurationSet, 'portal');
  });

  test('reads an SES tenant when one is named, and none when it is not', () => {
    const base = {
      EMAIL_TRANSPORT: 'ses',
      EMAIL_FROM: 'no-reply@portal.example',
      SES_REGION: 'ap-northeast-1',
      SES_ACCESS_KEY_ID: 'key',
      SES_SECRET_ACCESS_KEY: 'secret',
    };
    assert.equal(mailerConfigFromEnv({ ...base, SES_TENANT_NAME: 'portal' }).tenantName, 'portal');
    assert.equal(mailerConfigFromEnv(base).tenantName, undefined);
    // An empty value in a .env file must mean "not set", not a tenant called "".
    assert.equal(mailerConfigFromEnv({ ...base, SES_TENANT_NAME: '' }).tenantName, undefined);
  });

  test('refuses a transport it does not have', () => {
    assert.throws(() => mailerConfigFromEnv({ EMAIL_TRANSPORT: 'smtp' }), /EMAIL_TRANSPORT/);
  });

  test('refuses SES without the values it cannot send without', () => {
    for (const missing of ['EMAIL_FROM', 'SES_REGION', 'SES_ACCESS_KEY_ID', 'SES_SECRET_ACCESS_KEY']) {
      const source = {
        EMAIL_TRANSPORT: 'ses',
        EMAIL_FROM: 'no-reply@portal.example',
        SES_REGION: 'ap-southeast-1',
        SES_ACCESS_KEY_ID: 'key',
        SES_SECRET_ACCESS_KEY: 'secret',
      };
      delete source[missing];
      assert.throws(() => mailerConfigFromEnv(source), new RegExp(missing), `expected ${missing} to be required`);
    }
  });

  test('refuses a sender that is not an address', () => {
    assert.throws(
      () => mailerConfigFromEnv({ ...sesConfig, EMAIL_TRANSPORT: 'ses', EMAIL_FROM: 'portal.example' }),
      /EMAIL_FROM must be an email address/,
    );
  });
});

describe('the console transport', () => {
  test('prints the plain text body, which is the one holding the readable link', async () => {
    const lines = [];
    const mailer = createConsoleMailer({ log: { log: (line) => lines.push(line) } });

    await mailer.send(message);
    const printed = lines.join('\n');
    assert.match(printed, /nimal@council\.org/);
    assert.match(printed, /set-password\?token=abc/);
  });

  test('is what createMailer builds by default', () => {
    assert.equal(createMailer({ transport: 'console' }).name, 'console');
    assert.equal(createMailer(mailerConfigFromEnv({})).name, 'console');
  });
});

describe('the SES transport', () => {
  /** Captures the command instead of sending it: no network, no credentials. */
  const withFakeClient = (config = sesConfig) => {
    const sent = [];
    const mailer = createSesMailer(config, { client: { send: async (command) => sent.push(command.input) } });
    return { mailer, sent };
  };

  test('builds the command the SDK expects', async () => {
    // This assertion is the point of the test: it catches an SDK shape change
    // without ever reaching AWS.
    const { mailer, sent } = withFakeClient({ ...sesConfig, replyTo: 'hello@portal.example' });
    await mailer.send(message);

    assert.deepEqual(sent[0], {
      FromEmailAddress: 'no-reply@portal.example',
      Destination: { ToAddresses: ['nimal@council.org'] },
      ReplyToAddresses: ['hello@portal.example'],
      Content: {
        Simple: {
          Subject: { Data: message.subject, Charset: 'UTF-8' },
          Body: {
            Text: { Data: message.text, Charset: 'UTF-8' },
            Html: { Data: message.html, Charset: 'UTF-8' },
          },
        },
      },
    });
  });

  test('leaves out a reply-to and a configuration set when there are none', async () => {
    const { mailer, sent } = withFakeClient();
    await mailer.send(message);

    assert.ok(!('ReplyToAddresses' in sent[0]));
    assert.ok(!('ConfigurationSetName' in sent[0]));
  });

  test('sends through the named tenant, and names none when there is none', async () => {
    const withTenant = withFakeClient({ ...sesConfig, tenantName: 'portal' });
    await withTenant.mailer.send(message);
    assert.equal(withTenant.sent[0].TenantName, 'portal');

    const without = withFakeClient();
    await without.mailer.send(message);
    assert.ok(!('TenantName' in without.sent[0]), 'a send outside tenants must not name one');
  });

  test('names a configuration set when one is configured', async () => {
    const { mailer, sent } = withFakeClient({ ...sesConfig, configurationSet: 'portal' });
    await mailer.send(message);
    assert.equal(sent[0].ConfigurationSetName, 'portal');
  });

  test('refuses an address that can never receive mail', async () => {
    // Every dev fixture is on .invalid. One careless resend against seeded
    // data would be a hard bounce, and bounce rate is what suspends an SES
    // account — so this fails loudly rather than reaching AWS.
    const { mailer, sent } = withFakeClient();

    for (const to of [
      'test-council-admin@test.invalid',
      'someone@example.com',
      'someone@example.org',
      'someone@my.test',
      'root@localhost',
    ]) {
      await assert.rejects(mailer.send({ ...message, to }), /reserved address/, `expected ${to} to be refused`);
    }
    assert.equal(sent.length, 0);
  });
});
