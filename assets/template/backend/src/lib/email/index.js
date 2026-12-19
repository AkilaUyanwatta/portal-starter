/**
 * Mail factory: the only import path the rest of the app should use.
 *
 * Config is read and validated here, at boot, the same way
 * src/lib/storage/index.js does it — a missing or malformed value throws
 * immediately rather than failing on the first invitation.
 *
 * The console transport is the default on purpose. A developer who has never
 * touched AWS can run the whole invitation flow; sending real mail takes a
 * deliberate EMAIL_TRANSPORT=ses plus credentials.
 */
import { createConsoleMailer } from './console.js';
import { createSesMailer } from './ses.js';
import { TRANSPORTS } from './types.js';

export { createConsoleMailer, createSesMailer };

const required = (source, name) => {
  const value = source[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
};

/** A bare minimum check: an address SES would reject is better caught at boot. */
const address = (value, name) => {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
    throw new Error(`${name} must be an email address, got "${value}"`);
  }
  return value;
};

export function mailerConfigFromEnv(source = process.env) {
  const transport = source.EMAIL_TRANSPORT ?? 'console';
  if (!TRANSPORTS.includes(transport)) {
    throw new Error(`EMAIL_TRANSPORT must be one of ${TRANSPORTS.join(', ')}, got "${transport}"`);
  }

  // Nothing but the transport name matters until mail actually leaves the
  // machine, so a developer needs none of the values below.
  if (transport === 'console') return { transport };

  const replyTo = source.EMAIL_REPLY_TO;
  return {
    transport,
    from: address(required(source, 'EMAIL_FROM'), 'EMAIL_FROM'),
    ...(replyTo ? { replyTo: address(replyTo, 'EMAIL_REPLY_TO') } : {}),
    region: required(source, 'SES_REGION'),
    accessKeyId: required(source, 'SES_ACCESS_KEY_ID'),
    secretAccessKey: required(source, 'SES_SECRET_ACCESS_KEY'),
    configurationSet: source.SES_CONFIGURATION_SET,
    // Optional: the SES tenant to send through. Empty means not using tenants.
    tenantName: source.SES_TENANT_NAME || undefined,
  };
}

/**
 * @param {object} config from mailerConfigFromEnv
 * @param {{ client?: any, log?: any }} [deps]
 * @returns {import('./types.js').Mailer}
 */
export function createMailer(config, deps = {}) {
  return config.transport === 'ses'
    ? createSesMailer(config, deps)
    : createConsoleMailer(deps);
}
