/**
 * Central image manifest: which file backs each semantic key, and its alt text.
 */

/**
 * `file` is the path under src/assets/images and the key into the generated
 * variant manifest that scripts/build-images.mjs writes. The bytes are never
 * imported here: every variant is generated ahead of the build instead, so an
 * admin uploaded image and a built in one render through the same markup.
 */
export type ImageAsset = { file: string; alt: string };

export const IMAGES = {
  hero: {
    file: "hero.jpg",
    alt: "Soft abstract gradient in blue and teal",
  },
} as const satisfies Record<string, ImageAsset>;

export type ImageKey = keyof typeof IMAGES;

export function getImage(key: ImageKey): ImageAsset {
  const image = IMAGES[key];
  if (!image) {
    throw new Error(`Unknown image key: ${String(key)}`);
  }
  return image;
}
