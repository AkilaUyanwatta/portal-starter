/** Fixed text on /admin/two-step, the two-step login policy; see ../dictionary.ts. */
export default {
  "two-step-admin.title": "Two-step login",
  "two-step-admin.lead":
    "Two-step login asks for a code from an authenticator app on the person's phone after their password, so a stolen password alone is not enough.",
  "two-step-admin.policy": "Who must use it",
  "two-step-admin.policy.all": "Everyone must use two-step login",
  "two-step-admin.policy.all-hint": "Every staff account sets it up and uses it.",
  "two-step-admin.policy.selected": "Only people I select",
  "two-step-admin.policy.selected-hint":
    "Tick “Two-step login required” on a person's page. Anyone else may still turn it on for themselves.",
  "two-step-admin.save": "Save",
  "two-step-admin.saved": "Saved.",
  "two-step-admin.save-failed": "The policy could not be saved.",
  "two-step-admin.load-failed": "The policy could not be loaded.",
  "two-step-admin.next-sign-in":
    "A change takes effect at each person's next sign-in: someone already signed in keeps working until their session ends. Anyone who must use it and has not set it up yet is shown how when they next sign in.",
  "two-step-admin.who": "Who uses it",
  "two-step-admin.who-on": "People with two-step login on",
  "two-step-admin.who-required": "People who still have to set it up",
} satisfies Record<string, string>;
