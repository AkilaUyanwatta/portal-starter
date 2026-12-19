/**
 * Shapes specific to the global images feature.
 *
 * The mongo document holds the generic ImageAsset as an opaque object: this
 * layer never reaches inside it beyond passing it back to the generic layer.
 *
 * @typedef {import('../images/types.js').ImageAsset} ImageAsset
 * @typedef {import('../images/types.js').RenderableImage} RenderableImage
 *
 * @typedef {object} GlobalImageDocument
 * @property {string} _id the slot key
 * @property {ImageAsset} asset
 * @property {Date} updatedAt
 * @property {string} updatedBy user id
 *
 * @typedef {object} GlobalImageResponse
 * @property {string} slot
 * @property {"custom"} source
 * @property {RenderableImage} image
 *
 * The read endpoint answers with one entry per slot that has a custom image.
 * Slots with no entry are absent, which the frontend reads as "use the default".
 * @typedef {{ slots: Record<string, RenderableImage> }} GlobalImagesPayload
 */
export {};
