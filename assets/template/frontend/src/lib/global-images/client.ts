import type { GlobalImagesPayload, SlotKey } from './types';
import type { RenderableImage } from '../images/types';

/**
 * Swaps admin uploaded images in, in the browser.
 *
 * The site is fully static, so every page ships the image it was built with.
 * This asks the API which slots hold a custom image and replaces only those,
 * after the page has already rendered. Every failure path is the same one:
 * leave the page exactly as it was served.
 */

const API_BASE = import.meta.env.PUBLIC_API_BASE_URL ?? 'http://localhost:4001';

/** Marks the `img` that renders a slot. Written by ConfigurableImage. */
export const SLOT_ATTRIBUTE = 'data-global-image';

/** One line, never the error itself, which can carry the url. */
const warn = (reason: string) =>
  console.warn(`global-images: ${reason}, keeping the images that ship with the site`);

/** Rejects a payload entry that is not shaped like something a browser can render. */
function isRenderable(value: unknown): value is RenderableImage {
  const image = value as RenderableImage | null;
  return (
    typeof image === 'object' &&
    image !== null &&
    typeof image.src === 'string' &&
    image.src.length > 0 &&
    typeof image.srcset === 'string' &&
    Number.isFinite(image.width) &&
    Number.isFinite(image.height)
  );
}

/**
 * Replaces one image, but only once the replacement is in the browser cache:
 * assigning `src` first would drop the built in image off the screen for the
 * length of the download, and this one is usually the largest thing on a page.
 *
 * The warm up uses the rendered width as its `sizes`, because an image that is
 * not in the document has no layout to resolve a relative `sizes` against and
 * would warm a candidate the target then does not ask for. `decode()` is not
 * used: on a detached image it never settles.
 */
async function swap(target: HTMLImageElement, image: RenderableImage): Promise<void> {
  const preload = new Image();
  preload.sizes = target.clientWidth > 0 ? `${target.clientWidth}px` : target.sizes;
  preload.srcset = image.srcset;
  preload.src = image.src;

  const loaded = await new Promise<boolean>((resolve) => {
    preload.addEventListener('load', () => resolve(true), { once: true });
    preload.addEventListener('error', () => resolve(false), { once: true });
  });

  if (!loaded) {
    warn(`the image uploaded for ${target.dataset.globalImage} could not be loaded`);
    return;
  }

  target.srcset = image.srcset;
  target.src = image.src;
  target.width = image.width;
  target.height = image.height;
}

/** Never throws. No configurable image on the page means no request at all. */
export async function applyGlobalImages(): Promise<void> {
  const targets = document.querySelectorAll<HTMLImageElement>(`img[${SLOT_ATTRIBUTE}]`);
  if (targets.length === 0) return;

  let slots: GlobalImagesPayload['slots'];

  try {
    const response = await fetch(`${API_BASE}/global-images`);
    if (!response.ok) {
      warn(`the API answered ${response.status}`);
      return;
    }

    const body: unknown = await response.json();
    slots = (body as GlobalImagesPayload | null)?.slots ?? {};
  } catch {
    warn('the API could not be reached');
    return;
  }

  await Promise.all(
    Array.from(targets, (target) => {
      const custom = slots[target.dataset.globalImage as SlotKey];
      if (custom === undefined) return;
      if (!isRenderable(custom)) {
        warn(`slot ${target.dataset.globalImage} came back in an unusable shape`);
        return;
      }
      return swap(target, custom);
    }),
  );
}
