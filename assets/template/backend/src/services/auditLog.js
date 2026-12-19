/**
 * Where activity is recorded.
 *
 * Two promises, both of which matter more than the log being complete:
 *
 *  1. **Recording can never fail or slow a request.** `record` is synchronous,
 *     never throws, and only pushes onto an in-memory buffer. Anything that goes
 *     wrong later is logged by name and swallowed, exactly as the old image clean
 *     up in the global images routes is.
 *  2. **It cannot grow without bound.** The buffer has a ceiling and drops the
 *     oldest event past it. That matters because `bufferCommands` is off: with
 *     MongoDB unreachable a write rejects immediately, so an unbounded queue
 *     would simply fill.
 *
 * Successful events are batched — a page of admin reads is many small events,
 * and one insert per request is the wrong shape for that. Anything that is not
 * an ordinary success (a denial, a failure) is flushed promptly, because those
 * are the rows worth having if the process dies a moment later.
 */

const DEFAULT_FLUSH_MS = 2_000;
const DEFAULT_MAX_BUFFER = 1_000;
const DEFAULT_BATCH = 100;

const describe = (error) => `${error?.name ?? 'Error'}${error?.code ? ` (${error.code})` : ''}`;

/**
 * @param {object} deps
 * @param {{ insertMany: (events: any[]) => Promise<void> }} deps.repository
 * @param {number} [deps.flushMs] 0 disables the timer, for tests that flush by hand
 * @param {number} [deps.maxBuffer]
 * @param {number} [deps.batchSize] flush as soon as this many are waiting
 * @param {{ error: Function }} [deps.log]
 * @param {() => Date} [deps.now]
 */
export function createAuditLog({
  repository,
  flushMs = DEFAULT_FLUSH_MS,
  maxBuffer = DEFAULT_MAX_BUFFER,
  batchSize = DEFAULT_BATCH,
  log = console,
  now = () => new Date(),
}) {
  /** @type {any[]} */
  let buffer = [];
  let dropped = 0;
  let inFlight = Promise.resolve();
  let timer = null;

  const push = (event) => {
    buffer.push(event);
    // Past the ceiling the oldest goes: recent activity is what gets asked about.
    if (buffer.length > maxBuffer) {
      buffer.shift();
      dropped += 1;
    }
  };

  /** Writes what is waiting. Serialised, so two flushes never interleave a batch. */
  const flush = () => {
    inFlight = inFlight.then(async () => {
      if (buffer.length === 0) return;

      const batch = buffer;
      buffer = [];
      try {
        await repository.insertMany(batch);
      } catch (error) {
        log.error(`audit: could not write ${batch.length} events: ${describe(error)}`);
        // Put them back for the next attempt rather than lose them to a blip —
        // still bounded, so a long outage drops the oldest instead of growing.
        for (const event of batch.reverse()) {
          buffer.unshift(event);
          if (buffer.length > maxBuffer) {
            buffer.pop();
            dropped += 1;
          }
        }
      }
    });
    return inFlight;
  };

  if (flushMs > 0) {
    timer = setInterval(() => void flush(), flushMs);
    // A timer must never be the reason a process cannot exit: it would hang the
    // test runner and delay shutdown.
    timer.unref();
  }

  return {
    /**
     * Remembers something that happened. Never throws and never waits.
     *
     * @param {object} event
     * @param {{ id: string, name?: string } | null} [event.actor]
     * @param {string} event.action
     * @param {{ type: string, id?: string, label?: string }} [event.target]
     * @param {string} [event.ip]
     * @param {'ok' | 'denied' | 'failed'} [event.outcome]
     */
    record(event) {
      try {
        const outcome = event.outcome ?? 'ok';
        push({
          at: now(),
          actor: event.actor ?? undefined,
          action: event.action,
          target: event.target ?? undefined,
          ip: event.ip ?? '',
          outcome,
          status: event.status,
          meta: event.meta,
        });

        if (outcome !== 'ok' || buffer.length >= batchSize) void flush();
      } catch (error) {
        log.error(`audit: an event could not be recorded: ${describe(error)}`);
      }
    },

    /** Writes everything waiting. Awaited before a read, so the log is current. */
    flush,

    /** Stops the timer and writes what is left. Called on shutdown. */
    async close() {
      if (timer) clearInterval(timer);
      timer = null;
      await flush();
    },

    /** For the boot log and the tests. */
    stats: () => ({ buffered: buffer.length, dropped }),
  };
}
