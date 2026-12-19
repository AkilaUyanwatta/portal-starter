/**
 * The mail interface the account emails depend on. Anything that implements
 * this one function can back it: SES in production, a console transport in
 * development, a recording fake in tests.
 *
 * Nothing here knows what an invitation is. Callers hand over a finished
 * message; this layer only delivers it.
 *
 * @typedef {object} Message
 * @property {string} to one address; these are transactional messages to one person
 * @property {string} subject
 * @property {string} text the plain text body — always sent, never optional
 * @property {string} html
 *
 * @typedef {object} Mailer
 * @property {(message: Message) => Promise<void>} send
 * @property {string} name which transport this is, for the boot log
 */

/** The transports `createMailer` knows how to build. */
export const TRANSPORTS = ['console', 'ses'];
