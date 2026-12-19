/**
 * Mailer (see types.js) implemented over Amazon SES.
 *
 * SESv2 with Simple content, not v1 with a raw MIME message: these are short
 * transactional emails with no attachments, so there is no MIME to assemble
 * and nothing to get wrong. The SDK builds the message from the parts.
 */
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

/**
 * Addresses that can never receive mail. Every fixture in seeds/data.js is on
 * .invalid, so one careless "resend invitation" against seeded data would earn
 * a hard bounce — and bounce rate is what gets an SES account suspended.
 */
const UNDELIVERABLE = /^(.+\.)?(invalid|test|example|localhost|example\.(com|net|org))$/i;

/** The part after the last @, which is what decides deliverability. */
const domainOf = (address) => String(address).trim().split('@').pop() ?? '';

function buildClient(config) {
  return new SESv2Client({
    region: config.region,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

/**
 * @param {object} config from mailerConfigFromEnv (see index.js)
 * @param {{ client?: import('@aws-sdk/client-sesv2').SESv2Client }} [deps] inject a
 *   client in tests instead of talking to SES.
 * @returns {import('./types.js').Mailer}
 */
export function createSesMailer(config, { client } = {}) {
  const ses = client ?? buildClient(config);

  return {
    name: 'ses',
    async send({ to, subject, text, html }) {
      if (UNDELIVERABLE.test(domainOf(to))) {
        throw new Error(`Refusing to send to a reserved address: ${to}`);
      }

      await ses.send(
        new SendEmailCommand({
          FromEmailAddress: config.from,
          Destination: { ToAddresses: [to] },
          ...(config.replyTo ? { ReplyToAddresses: [config.replyTo] } : {}),
          // Named on the message so bounces and complaints can be routed to an
          // event destination later without touching this code.
          ...(config.configurationSet ? { ConfigurationSetName: config.configurationSet } : {}),
          // With SES tenants, every send names the tenant, and only succeeds if the
          // sending identity (and any configuration set) is associated with it.
          ...(config.tenantName ? { TenantName: config.tenantName } : {}),
          Content: {
            Simple: {
              Subject: { Data: subject, Charset: 'UTF-8' },
              Body: {
                Text: { Data: text, Charset: 'UTF-8' },
                Html: { Data: html, Charset: 'UTF-8' },
              },
            },
          },
        }),
      );
    },
  };
}
