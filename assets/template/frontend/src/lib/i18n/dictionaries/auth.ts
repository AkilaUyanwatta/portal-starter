/** Fixed text on the sign-in and set-password pages and the inactivity warning; see ../dictionary.ts. */
export default {
  // Sign in
  "auth.login.heading": "Sign in",
  "auth.login.lead": "This area is reserved for staff of the {site}.",
  "auth.login.ended": "You were signed out because there was no activity for a while. Please sign in again.",
  "auth.login.email": "Email",
  "auth.login.password": "Password",
  "auth.login.submit": "Sign in",
  "auth.login.failed": "Sign in failed. Please try again.",

  // Forgot your password
  "auth.forgot.toggle": "Forgot your password?",
  "auth.forgot.email": "Your email",
  "auth.forgot.submit": "Send me a link",
  "auth.forgot.sent":
    "If that address has an account, a link to choose a new password is on its way. It is good for two hours.",

  // Set password (invitation or reset link)
  "auth.set.heading": "Choose a password",
  "auth.set.checking": "Checking your link…",
  "auth.set.password": "New password",
  "auth.set.hint": "At least 10 characters.",
  "auth.set.confirm": "Repeat it",
  "auth.set.submit": "Save and sign in",
  "auth.set.no-token": "That link is missing its code. Please use the link from your email.",
  "auth.set.expired": "That link has expired or has already been used. Ask an administrator to send another.",
  "auth.set.invite-heading": "Set up your account",
  "auth.set.invite-lead": "Welcome, {name}. Choose a password and your account is ready.",
  "auth.set.reset-heading": "Choose a new password",
  "auth.set.reset-lead": "Hello {name}. Choose a new password for your account.",
  "auth.set.too-short": "Your password must be at least {min} characters.",
  "auth.set.mismatch": "Those two passwords are not the same.",
  "auth.set.failed": "That did not work. Please try again.",
  "auth.set.saved": "Your new password is saved. Sign in with it to carry on.",

  // Inactivity warning
  "auth.idle.heading": "Are you still there?",
  "auth.idle.countdown": "You will be signed out in {time}.",
  "auth.idle.stay": "Stay signed in",
  "auth.idle.leave": "Sign out now",
  "auth.idle.hard-end": "Your session has reached its time limit; sign in again to carry on.",
  "auth.idle.inactive": "For your security, sessions end after a period without activity.",
} satisfies Record<string, string>;
