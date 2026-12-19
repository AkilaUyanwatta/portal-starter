/**
 * Global images: one public read route and two guarded write routes.
 *
 * API contract
 *
 *   GET /global-images
 *     Public, no auth. Answers { slots: { [slotKey]: RenderableImage } } holding
 *     only the slots that have a custom image. A slot that is absent means the
 *     site falls back to the image shipped in the frontend. Always 200, even
 *     when the database is unreachable, in which case the payload is empty and
 *     the site renders its defaults.
 *
 *   GET /admin/global-images
 *     Administrators only (settings.manage). Answers the registry joined
 *     with the current state: { slots: [{ key, label, description, profile,
 *     source, image }] }, for the admin list.
 *
 *   POST /admin/global-images/:slot
 *     Multipart, field "file". Administrators only (settings.manage).
 *     200 { slot, source: "custom", image: RenderableImage }
 *     400 { error } unreadable or corrupt image, or missing file field
 *     401 { error } no or invalid token
 *     403 { error } signed in without settings.manage, or untrusted origin
 *     404 { error } unknown slot
 *     413 { error } larger than the profile's byte limit
 *     415 { error } type not allowed, decided by decoding and not by extension
 *
 *   DELETE /admin/global-images/:slot
 *     Same guard. Clears the slot so the site falls back to its default.
 *     200 { slot, source: "default", image: null }
 *     404 { error } unknown slot
 */
import { Router } from 'express';
import { deleteImageAsset, storeImageAsset, toRenderableImage } from '../lib/images/assets.js';
import { getProfile } from '../lib/images/profiles.js';
import { imageErrorToResponse, parseImageUpload } from '../lib/images/upload.js';
import { GLOBAL_IMAGE_SLOTS, findSlot, slotNamespace } from '../lib/global-images/slots.js';
import { audited } from '../middleware/audit.js';
import { requireAbility, staffRequest } from '../middleware/staff.js';

/**
 * @param {{ repository: any, service: any, storage: any, corsOrigins: string[] }} deps
 */
/** The variants of `asset` whose keys `keep` does not also use. */
function staleVariants(asset, keep) {
  const kept = new Set((keep?.variants ?? []).map((variant) => variant.key));
  return (asset?.variants ?? []).filter((variant) => !kept.has(variant.key));
}

export function globalImageRoutes({ repository, service, storage, corsOrigins = [] }) {
  const router = Router();

  /** The public read path. Never fails: an empty payload means "use defaults". */
  router.get('/global-images', async (req, res) => {
    res.json(await service.readAll());
  });

  const admin = Router();
  admin.use(staffRequest(corsOrigins), requireAbility('settings.manage'));

  /** The registry joined with what is stored, so the admin list needs one call. */
  admin.get('/', audited('globalImage.listed'), async (req, res) => {
    const { slots } = await service.readAll();
    res.json({
      slots: GLOBAL_IMAGE_SLOTS.map((slot) => ({
        key: slot.key,
        label: slot.label,
        description: slot.description,
        profile: slot.profile,
        maxBytes: getProfile(slot.profile).maxBytes,
        source: slots[slot.key] ? 'custom' : 'default',
        image: slots[slot.key] ?? null,
      })),
    });
  });

  admin.post(
    '/:slot',
    audited('globalImage.replaced', (req) => ({ target: { type: 'globalImage', id: req.params.slot } })),
    async (req, res) => {
    // Only a key in the registry is ever used, so no request can name an
    // arbitrary storage prefix or mongo document.
    const slot = findSlot(req.params.slot);
    if (!slot) return res.status(404).json({ error: 'unknown slot' });

    const profile = getProfile(slot.profile);

    let input;
    try {
      input = await parseImageUpload(req, { profile });
    } catch (error) {
      const mapped = imageErrorToResponse(error);
      if (!mapped) throw error;
      return res.status(mapped.status).json(mapped.body);
    }

    const previous = await repository.get(slot.key);

    let asset;
    try {
      asset = await storeImageAsset(
        { namespace: slotNamespace(slot.key), input, profile },
        { storage },
      );
    } catch (error) {
      const mapped = imageErrorToResponse(error);
      if (!mapped) throw error;
      return res.status(mapped.status).json(mapped.body);
    }

    try {
      await repository.upsert({ slot: slot.key, asset, updatedBy: req.user.id });
    } catch (error) {
      // The write failed, so nothing points at the objects just uploaded.
      // Remove them rather than leaving them to pay rent in the bucket, but
      // keep any the still live previous asset shares with them.
      await deleteImageAsset({ variants: staleVariants(asset, previous?.asset) }, { storage }).catch(
        () => {},
      );
      throw error;
    }

    service.invalidate();

    // Best effort: the new asset is live either way, and an orphaned object is
    // cheaper than a failed request.
    // Keys hold a content hash, so re-uploading the same file lands on the very
    // keys the previous asset used. Only the ones the new asset does not use
    // may be removed, or the image that was just stored would be deleted.
    const replaced = staleVariants(previous?.asset, asset);
    if (replaced.length > 0) {
      deleteImageAsset({ variants: replaced }, { storage }).catch((error) =>
        console.error(`global-images: could not remove the replaced objects: ${error.message}`),
      );
    }

    res.json({
      slot: slot.key,
      source: 'custom',
      image: toRenderableImage(asset, undefined, undefined, { storage }),
    });
    },
  );

  admin.delete(
    '/:slot',
    audited('globalImage.cleared', (req) => ({ target: { type: 'globalImage', id: req.params.slot } })),
    async (req, res) => {
    const slot = findSlot(req.params.slot);
    if (!slot) return res.status(404).json({ error: 'unknown slot' });

    const removed = await repository.remove(slot.key);
    service.invalidate();

    if (removed?.asset) {
      deleteImageAsset(removed.asset, { storage }).catch((error) =>
        console.error(`global-images: could not remove the cleared objects: ${error.message}`),
      );
    }

    res.json({ slot: slot.key, source: 'default', image: null });
    },
  );

  router.use('/admin/global-images', admin);

  return router;
}
