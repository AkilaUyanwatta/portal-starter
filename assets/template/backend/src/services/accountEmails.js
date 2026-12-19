/**
 * The two messages an account needs: an invitation to start one, and a link to
 * recover one.
 *
 * Feature layer on top of the generic transport in src/lib/email/, the same way
 * src/lib/global-images/ layers on src/lib/images/. The transport knows nothing
 * about accounts; this knows nothing about SES.
 *
 * Both messages carry a plain text body as well as HTML, because a link the
 * recipient cannot see is a support call. Mail clients are a hostile rendering
 * target, so the HTML is a table, inline styles, and nothing else.
 */

/** A name is user supplied and goes into HTML. */
export const escapeHtml = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const hours = (ms) => Math.round(ms / (60 * 60 * 1000));
const days = (ms) => Math.round(ms / (24 * 60 * 60 * 1000));

/** Cream, maroon and a serif, as far as mail allows. */
export const layout = ({ siteName, heading, lead, link, action, footer }) => `<!doctype html>
<html lang="en"><body style="margin:0;padding:0;background:#faf6ee;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf6ee;padding:40px 16px;">
<tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #d9c9a8;">
<tr><td style="padding:32px 36px 8px;font-family:Georgia,'Times New Roman',serif;">
<p style="margin:0;font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#b08d3f;">${escapeHtml(siteName)}</p>
<h1 style="margin:14px 0 0;font-size:26px;font-weight:normal;color:#2b1a17;">${heading}</h1>
</td></tr>
<tr><td style="padding:16px 36px 0;font-family:Georgia,'Times New Roman',serif;font-size:15px;line-height:1.7;color:#4a3a34;">
<p style="margin:0;">${lead}</p>
</td></tr>
<tr><td style="padding:28px 36px 0;">
<a href="${link}" style="display:inline-block;background:#8c1c2b;color:#f7efe1;font-family:Georgia,'Times New Roman',serif;font-size:13px;letter-spacing:2px;text-transform:uppercase;text-decoration:none;padding:14px 28px;">${action}</a>
</td></tr>
<tr><td style="padding:24px 36px 32px;font-family:Georgia,'Times New Roman',serif;font-size:13px;line-height:1.7;color:#6f5a4e;">
<p style="margin:0 0 10px;">Or paste this into your browser:</p>
<p style="margin:0;word-break:break-all;"><a href="${link}" style="color:#7a5d22;">${link}</a></p>
<p style="margin:18px 0 0;">${footer}</p>
</td></tr>
</table></td></tr></table></body></html>`;

/**
 * @param {object} deps
 * @param {import('../lib/email/types.js').Mailer} deps.mailer
 * @param {string} deps.siteBaseUrl where the set-password page lives
 * @param {string} [deps.portalName] the portal's name (PORTAL_NAME), in subjects and bodies
 */
export function createAccountEmails({ mailer, siteBaseUrl, portalName = 'Starter App' }) {
  const linkFor = (token) =>
    `${siteBaseUrl.replace(/\/+$/, '')}/set-password?token=${encodeURIComponent(token)}`;

  return {
    async sendInvitation({ to, name, token, lifetimeMs }) {
      const link = linkFor(token);
      const expiry = `This link works for ${days(lifetimeMs)} days.`;

      await mailer.send({
        to,
        subject: `Set up your ${portalName} account`,
        text: [
          `Hello ${name},`,
          '',
          `An account has been created for you on ${portalName}.`,
          'Choose a password to finish setting it up:',
          '',
          link,
          '',
          expiry,
          'If you were not expecting this, you can ignore this message.',
        ].join('\n'),
        html: layout({
          siteName: portalName,
          heading: 'Set up your account',
          lead: `Hello ${escapeHtml(name)}, an account has been created for you on ${escapeHtml(portalName)}. Choose a password to finish setting it up.`,
          link,
          action: 'Choose a password',
          footer: `${expiry} If you were not expecting this, you can ignore this message.`,
        }),
      });
    },

    async sendPasswordReset({ to, name, token, lifetimeMs }) {
      const link = linkFor(token);
      const expiry = `This link works for ${hours(lifetimeMs)} hours.`;

      await mailer.send({
        to,
        subject: `Reset your ${portalName} password`,
        text: [
          `Hello ${name},`,
          '',
          'Someone asked to reset the password on your account. Choose a new one here:',
          '',
          link,
          '',
          expiry,
          'If that was not you, ignore this message — your password has not changed.',
        ].join('\n'),
        html: layout({
          siteName: portalName,
          heading: 'Reset your password',
          lead: `Hello ${escapeHtml(name)}, someone asked to reset the password on your account. Choose a new one below.`,
          link,
          action: 'Choose a new password',
          footer: `${expiry} If that was not you, ignore this message — your password has not changed.`,
        }),
      });
    },
  };
}
