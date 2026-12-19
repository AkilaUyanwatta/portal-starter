import type { RenderableImage } from '../images/types';

/** Slot keys are a closed set, mirrored in backend/src/lib/global-images/slots.js. */
export type SlotKey = 'hero';

/** What the read endpoint answers with. Absent slots mean "use the default". */
export type GlobalImagesPayload = {
  slots: Partial<Record<SlotKey, RenderableImage>>;
};
