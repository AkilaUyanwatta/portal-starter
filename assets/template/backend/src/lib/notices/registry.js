/**
 * Every text the portal team can edit without a code change, keyed by name.
 * The only place a notice is defined: its label for the staff page, its
 * length limit, and the text it has until someone saves one.
 *
 * A notice is plain text; a blank line starts a new paragraph. `reviewed`
 * records that the portal's legal team approved the wording. Until then the
 * public page shows it as a sample.
 */
export const NOTICES = {
  privacy: {
    label: 'Privacy notice on the public forms',
    maxLength: 2000,
    defaultText:
      'We use the details you give here only to process your application. They are never shown on the website ' +
      'and are seen only by the staff who run this portal. To have your details removed, contact this portal.',
  },
};

export const findNotice = (key) => (typeof key === 'string' && Object.hasOwn(NOTICES, key) ? NOTICES[key] : null);
