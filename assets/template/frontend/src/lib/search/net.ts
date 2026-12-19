/**
 * Search's requests, made for slow connections: each gives up after a time
 * limit instead of waiting forever, and can be cancelled when a newer one
 * makes it pointless, so the connection is not spent on answers nobody reads.
 */

/** Thrown when the time limit ran out (a cancellation throws the browser's AbortError). */
export class TimedOut extends Error {
  constructor() {
    super("timed out");
    this.name = "TimedOut";
  }
}

/**
 * fetch with a time limit. `cancel` aborts it early (a newer request took its
 * place). A plain timer rather than AbortSignal.timeout, so it behaves the
 * same in every browser that runs the site.
 */
export async function fetchWithin(url: string, ms: number, cancel?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    controller.abort();
  }, ms);
  const onCancel = () => controller.abort();
  cancel?.addEventListener("abort", onCancel);
  try {
    return await fetch(url, { signal: controller.signal });
  } catch (error) {
    throw expired ? new TimedOut() : error;
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener("abort", onCancel);
  }
}

type Connection = { saveData?: boolean; effectiveType?: string };

/** The browser's own report of the connection, where it gives one (Chromium-based browsers do). */
const connection = (): Connection | undefined => (navigator as Navigator & { connection?: Connection }).connection;

/** The visitor has asked to save data: send nothing that is only a convenience. */
export const savingData = () => connection()?.saveData === true;

/** How long to wait after a keystroke before asking: longer on a slow link, so fewer requests queue up. */
export function typingPause(): number {
  switch (connection()?.effectiveType) {
    case "slow-2g":
    case "2g":
      return 450;
    case "3g":
      return 250;
    default:
      return 150;
  }
}
