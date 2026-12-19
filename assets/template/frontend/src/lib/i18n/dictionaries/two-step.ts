/** Fixed text of two-step login: the sign-in steps, setting it up, backup codes (components/auth/TwoStep.astro); see ../dictionary.ts. */
export default {
  // Verify, at sign-in
  "two-step.verify.heading": "Two-step login",
  "two-step.verify.lead": "Open your authenticator app and type the 6-digit code it shows for this site.",
  "two-step.verify.backup-lead": "Type one of the backup codes you saved when you turned two-step login on. Each one works once.",
  "two-step.code.label": "6-digit code",
  "two-step.backup.label": "Backup code",
  "two-step.backup.use": "Use a backup code",
  "two-step.backup.use-app": "Use the code from my app",
  "two-step.verify.submit": "Continue",
  "two-step.start-again": "Start again",

  // Setting it up
  "two-step.setup.heading": "Set up two-step login",
  "two-step.setup.lead-required":
    "Your administrator asks everyone to use two-step login. It takes a minute, with an authenticator app on your phone (such as Google Authenticator, Microsoft Authenticator or 1Password).",
  "two-step.setup.lead":
    "Each time you sign in, you will also type a code from an authenticator app on your phone, so a password alone is not enough to get in.",
  "two-step.setup.scan": "1. In your authenticator app, add an account and scan this code.",
  "two-step.setup.qr-label": "QR code to scan with your authenticator app",
  "two-step.setup.manual": "Cannot scan it? Type this key into the app instead:",
  "two-step.setup.enter": "2. Type the 6-digit code the app now shows.",
  "two-step.setup.submit": "Turn on two-step login",
  "two-step.setup.loading": "Preparing your code…",

  // Backup codes, shown once
  "two-step.codes.heading": "Save your backup codes",
  "two-step.codes.lead":
    "If you lose your phone, each of these codes lets you sign in once instead of a code from the app. You will not see them again: copy or download them and keep them somewhere safe.",
  "two-step.codes.copy": "Copy",
  "two-step.codes.copied": "Copied.",
  "two-step.codes.copy-failed": "They could not be copied. Download them instead, or write them down.",
  "two-step.codes.download": "Download (.txt)",
  "two-step.codes.file-heading": "Backup codes for {site}. Each one works once.",
  "two-step.codes.done": "I have saved them",

  // Errors
  "two-step.error.format": "Type the 6 digits from your app.",
  "two-step.error.backup-format": "Type one of your backup codes.",
  "two-step.error.wrong": "That code is not right. Codes change every 30 seconds: check the app and try again.",
  "two-step.error.restart": "Too many tries, or this took too long. Please sign in again.",
  "two-step.error.restart-set": "Your new password is saved, but this step took too long or had too many tries. Sign in with your new password to carry on.",
  "two-step.error.too-fast": "Too many attempts. Wait a minute, then try again.",
  "two-step.error.failed": "That did not work. Please try again.",
} satisfies Record<string, string>;
