import { ValidationError } from '../db/errors.js';

const MAX_PAGE = 100;

/**
 * Reading the activity log. Who may is the route's question (reports.read,
 * administrators only), and they see every row.
 *
 * @param {object} deps
 * @param {any} deps.repository audit events repository
 * @param {{ flush: () => Promise<void> }} deps.auditLog flushed before every read
 */
export function createActivityService({ repository, auditLog }) {
  return {
    /** @param {{ userId?: string, action?: string, before?: string, limit?: number }} [query] */
    async list({ userId, action, before, limit } = {}) {
      let cursor;
      if (before !== undefined) {
        cursor = new Date(before);
        if (typeof before !== 'string' || Number.isNaN(cursor.getTime())) {
          throw new ValidationError('before must be a date');
        }
      }

      // The buffer is a few seconds behind the database. Reading without
      // flushing would make "I just did that" invisible in the log.
      await auditLog.flush();

      const pageSize = Math.min(Number.isInteger(limit) && limit > 0 ? limit : 50, MAX_PAGE);
      const events = await repository.list({
        actorId: userId,
        action: typeof action === 'string' ? action : undefined,
        before: cursor,
        limit: pageSize,
      });

      return {
        events: events.map((event) => ({
          id: event.id,
          at: event.at,
          actor: event.actor,
          action: event.action,
          target: event.target,
          outcome: event.outcome,
          status: event.status,
          meta: event.meta,
          ip: event.ip,
        })),
        // Hand back the cursor for the next page, or nothing when this is the last.
        next: events.length === pageSize ? events[events.length - 1].at : null,
      };
    },
  };
}
