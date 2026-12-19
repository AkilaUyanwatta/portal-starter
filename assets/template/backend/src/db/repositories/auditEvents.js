import { trusted } from 'mongoose';

const READ_TIMEOUT_MS = 3_000;
const WRITE_TIMEOUT_MS = 5_000;

const PAGE_LIMIT = 100;

const toEvent = (doc) =>
  doc && {
    id: String(doc._id),
    at: doc.at,
    actor: doc.actor ? { id: doc.actor.id, name: doc.actor.name ?? '' } : null,
    action: doc.action,
    target: doc.target ? { type: doc.target.type, id: doc.target.id ?? '', label: doc.target.label ?? '' } : null,
    ip: doc.ip ?? '',
    outcome: doc.outcome,
    status: doc.status ?? null,
    meta: doc.meta ?? null,
  };

/**
 * The activity log. Written in batches by the buffered service; read by the
 * admin pages, newest first.
 *
 * @param {{ AuditEvent: import('mongoose').Model<any> }} models
 */
export function createAuditEventsRepository({ AuditEvent }) {
  return {
    /**
     * One round trip for a whole batch. Unordered, so one bad row cannot sink
     * the rest.
     *
     * Mongoose skips a document that fails validation instead of rejecting, and
     * that is the right behaviour here — throwing would make the caller re-queue
     * the whole batch, re-inserting the good rows over and over because of one
     * bad one. But skipping without a word would hide a bug in whatever produced
     * the row, so the shortfall is counted and logged.
     *
     * @returns {Promise<number>} how many were actually stored
     */
    async insertMany(events) {
      if (events.length === 0) return 0;

      const saved = await AuditEvent.insertMany(events, { ordered: false, maxTimeMS: WRITE_TIMEOUT_MS });
      if (saved.length < events.length) {
        console.error(`audit: ${events.length - saved.length} events failed validation and were not stored`);
      }
      return saved.length;
    },

    /**
     * Newest first, optionally one person's or one action's.
     *
     * Paging is by time, not by offset: `before` is the `at` of the last row
     * already seen, so a busy log does not shift under the reader.
     */
    async list({ actorId, action, before, limit = 50 } = {}) {
      const filter = {};

      if (typeof actorId === 'string') filter['actor.id'] = actorId;
      if (typeof action === 'string') filter.action = action;
      if (before instanceof Date && !Number.isNaN(before.getTime())) {
        filter.at = trusted({ $lt: before });
      }

      const docs = await AuditEvent.find(filter)
        .sort({ at: -1 })
        .limit(Math.min(Number.isInteger(limit) && limit > 0 ? limit : 50, PAGE_LIMIT))
        .maxTimeMS(READ_TIMEOUT_MS)
        .lean()
        .exec();
      return docs.map(toEvent);
    },
  };
}
