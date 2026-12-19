/**
 * The "inbox". The API runs with the console mail transport, which prints each
 * message; the launcher copies that output to a file, and this reads it back.
 * Nothing about the product had to change for a test to read a link.
 *
 * Every test uses addresses of its own, so "the last message to this address"
 * is unambiguous even with the suite running in parallel.
 */
import { existsSync, readFileSync } from 'node:fs';
import { MAIL_FILE } from './env.js';

const MARKER = '──────── email (console transport, nothing was sent)';

/** Every message printed so far, oldest first. */
export function allMail() {
  if (!existsSync(MAIL_FILE)) return [];

  return readFileSync(MAIL_FILE, 'utf8')
    .split(MARKER)
    .slice(1)
    .map((block) => {
      const to = block.match(/^to:\s+(.+)$/m)?.[1]?.trim();
      const subject = block.match(/^subject:\s+(.+)$/m)?.[1]?.trim();
      const link = block.match(/https?:\/\/\S+\/set-password\?token=[A-Za-z0-9_-]+/)?.[0] ?? null;
      return {
        to,
        subject,
        text: block,
        link,
        token: link ? new URL(link).searchParams.get('token') : null,
      };
    });
}

/** Messages to one address, optionally only those whose subject matches. */
export function mailTo(address, subject) {
  return allMail().filter(
    (message) => message.to === address && (!subject || subject.test(message.subject ?? '')),
  );
}

/** The newest matching message, or undefined — for `expect.poll`. */
export const latestMail = (address, subject) => mailTo(address, subject).at(-1);

export const INVITATION = /set up your/i;
export const RESET = /reset your/i;
