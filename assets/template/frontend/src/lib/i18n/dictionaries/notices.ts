/** Fixed text on the notices editor (/admin/notices); see ../dictionary.ts. */
export default {
  "notices.title": "Privacy notice",
  "notices.lead": "Shown on the site's public forms. Changes appear on the site within a minute.",
  "notices.load-failed": "The notices could not be loaded.",
  "notices.save-failed": "The notice could not be saved.",
  "notices.counter": "{count} / {max}",
  "notices.hint": "Plain text. Leave a blank line between paragraphs.",
  "notices.reviewed":
    "Reviewed and approved by the legal team. Until this is ticked, the public forms show the notice in red as a sample.",
  "notices.save": "Save notice",
  "notices.status.approved-saved": "Approved wording · last saved {date}",
  "notices.status.sample-saved": "Sample wording, shown in red · last saved {date}",
  "notices.status.approved-never": "Approved wording · never saved: the built-in sample text",
  "notices.status.sample-never": "Sample wording, shown in red · never saved: the built-in sample text",
  "notices.saved": "Saved. {status}",
  "notices.translations": "Translations",
  "notices.translations-hint":
    "Visitors who choose another language see these. Leave one empty and they see the English.",
} satisfies Record<string, string>;
