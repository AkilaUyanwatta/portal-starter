/** Fixed text on the site images page (/admin/global-images) and its upload cards; see ../dictionary.ts. */
export default {
  "global-images.title": "Global Images",
  "global-images.lead":
    "Replace the images used across the site. Each slot falls back to its default image until a custom one is uploaded.",
  "global-images.load-failed": "Could not load the image slots. Please try again.",

  // One entry per slot (backend/src/lib/global-images/slots.js), by the slot's key
  "global-images.slot.hero.label": "Home hero",
  "global-images.slot.hero.description": "Full width image behind the headline on the home page.",

  // The upload card (components/admin/ImageUploadCard.astro)
  "global-images.card.custom": "Custom",
  "global-images.card.default": "Default",
  "global-images.card.no-image": "No image",
  "global-images.card.choose": "Choose file",
  "global-images.card.upload": "Upload",
  "global-images.card.uploading": "Uploading…",
  "global-images.card.reset": "Reset to default",
  "global-images.card.resetting": "Resetting…",
  "global-images.card.confirm-reset": "Reset this image to the default? This cannot be undone.",
  "global-images.card.wrong-type": "That file type is not supported.",
  "global-images.card.too-large": "That file is too large.",
  "global-images.card.choose-first": "Choose a file first.",
} satisfies Record<string, string>;
