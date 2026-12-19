import manifest from '../../data/generated-images.json';
import type { DefaultImage, RenderableImage } from './types';

/**
 * The generated manifest, keyed by the path under src/assets/images, for
 * example "hero.jpg" or "team/office.jpg". Entries carry no key of their
 * own, the object key is it.
 */
const DEFAULTS = manifest as Record<string, Omit<DefaultImage, 'key'> | undefined>;

/**
 * Turns a build time default into the same shape a custom image arrives in, so
 * both paths render through one branch of markup.
 *
 * Largest variant as src, every variant in srcset, dimensions from the largest.
 */
export function defaultToRenderable(image: DefaultImage, sizes?: string): RenderableImage {
  const largest = image.variants.reduce((widest, variant) =>
    variant.width > widest.width ? variant : widest,
  );

  return {
    src: largest.url,
    srcset: image.variants.map((variant) => `${variant.url} ${variant.width}w`).join(', '),
    width: largest.width,
    height: largest.height,
    sizes,
  };
}

/**
 * Looks one site image up in the generated manifest by its file path.
 *
 * Returns null when the file has no entry, so a manifest that is missing or out
 * of date degrades to no image rather than failing the whole render.
 */
export function renderableForFile(file: string, sizes?: string): RenderableImage | null {
  const entry = DEFAULTS[file];
  if (!entry || entry.variants.length === 0) {
    return null;
  }

  return defaultToRenderable({ key: file, ...entry }, sizes);
}
