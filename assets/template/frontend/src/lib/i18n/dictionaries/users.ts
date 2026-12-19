/** Fixed text on the users pages (/admin/users, /admin/user); see ../dictionary.ts. */
export default {
  // Account states
  "users.status.active": "Active",
  "users.status.disabled": "Disabled",
  "users.status.invited": "Invited — not yet set up",
  "users.status.expired": "Expired {date}",

  // The list
  "users.title": "Users",
  "users.lead":
    "Everyone who works in the back office. Nobody is given a password: a new person is emailed a link and chooses their own.",
  "users.invite.heading": "Invite someone",
  "users.field.name": "Name",
  "users.field.email": "Email",
  "users.field.role": "Role",
  "users.field.end-date": "End date (optional)",
  "users.field.two-step-required": "Two-step login required",
  "users.col.status": "Status",
  "users.col.two-step": "Two-step login",
  "users.col.end-date": "End date",
  "users.two-step.on": "On",
  "users.two-step.off": "Off",
  "users.two-step.required": "Required, not set up yet",
  "users.invite.submit": "Send invitation",
  "users.invite.failed": "That person could not be invited.",
  "users.invite.sent": "Invitation sent to {email}.",
  "users.invite.not-sent":
    "{name} was added, but the email could not be sent. Open their page and choose “Send the invitation again”.",
  "users.filter.name": "Filter by name",
  "users.filter.name-placeholder": "Any name",
  "users.filter.email": "Filter by email",
  "users.filter.email-placeholder": "Any address",
  "users.filter.role": "Role",
  "users.filter.any-role": "Any role",
  "users.filter.two-step": "Two-step login",
  "users.filter.any-two-step": "Anyone",
  "users.list.loading": "Loading people…",
  "users.list.failed": "The list could not be loaded.",
  "users.list.no-match": "Nobody here matches that.",
  "users.list.empty": "There is nobody here yet.",
  "users.list.showing": "Showing {from}–{to}",
  "users.page.previous": "Previous",
  "users.page.next": "Next",

  // One person
  "users.person.title": "User",
  "users.back-to-list": "All users",
  "users.person.missing": "No person was named.",
  "users.person.unavailable": "That person is not available to you.",
  "users.person.self-note":
    "This is your own account. You cannot disable it, delete it, give it an end date or change your own role: ask another administrator.",
  "users.person.saved": "Saved.",
  "users.person.role-failed": "That role could not be changed.",
  "users.role.hint":
    "Administrators manage everything. Editors work with the content. Viewers can only read. A change applies at their next sign-in.",
  "users.two-step.state-on": "On: they sign in with a code from their authenticator app.",
  "users.two-step.state-off": "Off.",
  "users.two-step.state-required": "Required: they set it up at their next sign-in.",
  "users.two-step.required-failed": "That could not be changed.",
  "users.two-step.reset": "Reset two-step login",
  "users.two-step.hint":
    "Resetting turns their two-step login off, for when they have lost their phone. If two-step login is required for them, they set it up again at their next sign-in.",
  "users.two-step.confirm-reset":
    "Reset {name}'s two-step login? Their authenticator app and backup codes stop working.",
  "users.two-step.reset-done": "{name}'s two-step login has been reset.",
  "users.two-step.reset-failed": "Their two-step login could not be reset.",
  "users.person.save-details": "Save details",
  "users.person.details-failed": "Those details could not be saved.",
  "users.expiry.label": "Access ends after",
  "users.expiry.save": "Save date",
  "users.expiry.clear": "No end date",
  "users.expiry.hint":
    "Checked when they sign in. Someone already signed in keeps working until their session ends, up to an hour.",
  "users.expiry.save-failed": "That date could not be saved.",
  "users.expiry.clear-failed": "That date could not be cleared.",
  "users.status-toggle.enable": "Enable and send an invitation",
  "users.status-toggle.disable": "Disable this account",
  "users.status-toggle.confirm-enable":
    "Enable {name}? They will be emailed a link to choose a new password. Their old password will no longer work.",
  "users.status-toggle.confirm-disable": "Disable {name}? They will be unable to sign in.",
  "users.status-toggle.failed": "That change could not be saved.",
  "users.status-toggle.enabled-sent": "An invitation has been sent to {email}.",
  "users.status-toggle.enabled-not-sent":
    "{name} was enabled, but the email could not be sent. Use “Send the invitation again”.",
  "users.resend.button": "Send the invitation again",
  "users.resend.sent": "Another invitation has been sent to {email}.",
  "users.resend.failed": "The invitation could not be sent.",
  "users.reset.button": "Send a password reset link",
  "users.reset.sent": "A reset link has been sent to {email}.",
  "users.reset.failed": "The reset link could not be sent.",
  "users.delete.button": "Delete this account",
  "users.delete.hint":
    "Removes the account for good. What they did stays in the record. To stop someone signing in but keep the account, disable it instead.",
  "users.delete.confirm":
    "Delete {name}? Their account will be removed and cannot be recovered. What they did stays in the record. To stop someone signing in but keep the account, disable it instead.",
  "users.delete.failed": "That account could not be deleted.",
  "users.activity.heading": "Activity",
  "users.activity.lead":
    "What this person has done, newest first.",
} satisfies Record<string, string>;
