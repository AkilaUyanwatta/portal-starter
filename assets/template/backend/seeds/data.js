/**
 * Seed data, in one place so the dev database and the test fakes cannot drift.
 *
 * Reference data is the languages every deployment starts with (and, in
 * src/services/seed.js, the first administrator from the environment).
 * Dev data is not real, and every record says so — "Test " in front of every name
 * and addresses on the reserved .invalid domain, which can never resolve.
 * Nothing here may share a name or address with a real person, so test rows
 * are obvious in the database and safe to delete in bulk.
 */

/**
 * The languages every deployment starts with. English is the master language:
 * its text is the records' own fields and the frontend's code. The others are
 * ordinary rows the portal admins can change; the seed only inserts a missing
 * one, so their edits survive re-seeding.
 */
export const REFERENCE_LANGUAGES = [
  { code: 'en', name: 'English', englishName: 'English', dir: 'ltr', enabled: true, position: 0, font: null },
  {
    code: 'ar',
    name: 'العربية',
    englishName: 'Arabic',
    dir: 'rtl',
    enabled: true,
    position: 1,
    font: { family: 'Noto Sans Arabic', href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400;500;600;700&display=swap' },
  },
  {
    code: 'hi',
    name: 'हिन्दी',
    englishName: 'Hindi',
    dir: 'ltr',
    enabled: true,
    position: 2,
    font: { family: 'Noto Sans Devanagari', href: 'https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;500;600;700&display=swap' },
  },
];

/** A language that exists but is switched off, so tests can see one. */
export const DEV_LANGUAGES = [{ code: 'fr', name: 'Français', englishName: 'French', dir: 'ltr', enabled: false, position: 3, font: null }];

/** The English of the frontend keys the dev translations below were made from. */
const DEV_UI_ENGLISH = {
  'common.nav.home': 'Home',
  'common.nav.about': 'About',
  'common.hero.heading': 'A starting point for your next project',
  'common.hero.primary': 'Get started',
  'common.language': 'Language',
  'common.login': 'Login',
};

const DEV_UI_TRANSLATIONS = {
  ar: {
    'common.nav.home': 'الرئيسية',
    'common.nav.about': 'من نحن',
    'common.hero.heading': 'نقطة انطلاق لمشروعك القادم',
    'common.hero.primary': 'ابدأ الآن',
    'common.language': 'اللغة',
    'common.login': 'تسجيل الدخول',
  },
  hi: {
    'common.nav.home': 'मुख्य पृष्ठ',
    'common.nav.about': 'हमारे बारे में',
    'common.hero.heading': 'आपकी अगली परियोजना की शुरुआत',
    'common.hero.primary': 'शुरू करें',
    'common.language': 'भाषा',
    'common.login': 'लॉग इन',
  },
};

/** Fixed-text translations (ui_texts rows), each with the English it was made from. */
export const DEV_UI_TEXTS = Object.entries(DEV_UI_TRANSLATIONS).flatMap(([lang, texts]) =>
  Object.entries(texts).map(([key, text]) => ({ lang, key, text, english: DEV_UI_ENGLISH[key] })),
);

/**
 * The dev staff, one per role and per account state, for the unit tests and
 * the e2e suite. Their order fixes the ids the unit-test fakes hand out
 * (user1 is TEST_ADMIN, user2 TEST_ADMIN_2, ...).
 */
export const TEST_ADMIN = {
  name: 'Test Administrator',
  email: 'test-admin@test.invalid',
  password: 'test-admin-password',
  role: 'admin',
};

/** A second administrator, so the "last active administrator" rules can be tested both ways. */
export const TEST_ADMIN_2 = {
  name: 'Test Second Administrator',
  email: 'test-admin-2@test.invalid',
  password: 'test-admin-2-password',
  role: 'admin',
};

export const TEST_EDITOR = {
  name: 'Test Editor',
  email: 'test-editor@test.invalid',
  password: 'test-editor-password',
  role: 'editor',
};

export const TEST_VIEWER = {
  name: 'Test Viewer',
  email: 'test-viewer@test.invalid',
  password: 'test-viewer-password',
  role: 'viewer',
};

export const TEST_DISABLED_USER = {
  name: 'Test Former Editor',
  email: 'test-former-editor@test.invalid',
  password: 'test-former-editor-password',
  status: 'disabled',
  role: 'editor',
};

/** Past its end date. Refused at sign-in; clearing the date restores access. */
export const TEST_EXPIRED_USER = {
  name: 'Test Seconded Officer',
  email: 'test-seconded-officer@test.invalid',
  password: 'test-seconded-officer-password',
  expiresAt: new Date('2020-01-01T00:00:00Z'),
  role: 'editor',
};

/** Invited but never activated: exists, has no password, cannot sign in. */
export const TEST_INVITED_USER = {
  name: 'Test Invited Editor',
  email: 'test-invited-editor@test.invalid',
  status: 'invited',
  role: 'editor',
};

/**
 * The authenticator secret of TEST_TWO_STEP_USER (base32), known so tests can
 * compute codes (services/totp.js's codeAt), and its ten backup codes. Test
 * data only: never a real person's.
 */
export const TEST_TWO_STEP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
export const TEST_TWO_STEP_BACKUP_CODES = [
  'test-0001', 'test-0002', 'test-0003', 'test-0004', 'test-0005',
  'test-0006', 'test-0007', 'test-0008', 'test-0009', 'test-0010',
];

/** An editor with two-step login on: signing in asks for a code. */
export const TEST_TWO_STEP_USER = {
  name: 'Test Two-Step Editor',
  email: 'test-two-step@test.invalid',
  password: 'test-two-step-password',
  role: 'editor',
  twoStep: { secret: TEST_TWO_STEP_SECRET, backupCodes: TEST_TWO_STEP_BACKUP_CODES },
};

export const DEV_USERS = [
  TEST_ADMIN,
  TEST_ADMIN_2,
  TEST_EDITOR,
  TEST_VIEWER,
  TEST_DISABLED_USER,
  TEST_EXPIRED_USER,
  TEST_INVITED_USER,
  TEST_TWO_STEP_USER,
];

/** What marks a row as dev data, for the summary the seed prints and for cleanup. */
export const TEST_EMAIL_DOMAIN = '@test.invalid';
