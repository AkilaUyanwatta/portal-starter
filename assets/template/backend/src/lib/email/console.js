/**
 * The development transport: prints the message instead of sending it.
 *
 * This is what makes the invitation flow testable with no AWS account and no
 * network — the link lands in the API's own output, and a developer copies it
 * out of the terminal the way a real recipient would copy it out of an inbox.
 *
 * The plain text body is printed rather than the HTML precisely because it is
 * the readable one.
 */

/**
 * @param {{ log?: Pick<Console, 'log'> }} [deps]
 * @returns {import('./types.js').Mailer}
 */
export function createConsoleMailer({ log = console } = {}) {
  return {
    name: 'console',
    async send({ to, subject, text }) {
      log.log(
        [
          '',
          '──────── email (console transport, nothing was sent) ────────',
          `to:      ${to}`,
          `subject: ${subject}`,
          '',
          text,
          '─────────────────────────────────────────────────────────────',
          '',
        ].join('\n'),
      );
    },
  };
}
