/**
 * Where everything lives. One place, so the config, the launcher and the tests
 * cannot disagree about a port.
 *
 * The ports are not the dev ports (4001, 4321/4322) on purpose: the suite
 * boots its own servers against its own database, and must never collide with,
 * or write into, whatever a developer has running.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const API = 'http://localhost:4011';
export const SITE = 'http://localhost:4331';

/**
 * The test API's signing key (scripts/start-backend.mjs sets it). Known here
 * only so a test can forge a token of an older shape and see it refused.
 */
export const AUTH_SECRET = 'e2e-secret-that-is-not-used-anywhere-real';

/** The S3 emulator (docker compose's Garage); upload tests skip themselves when it does not answer. */
export const STORAGE_ENDPOINT = process.env.E2E_STORAGE_ENDPOINT ?? 'http://localhost:3900';

/** The launcher tees everything the API prints here; the console mailer prints links. */
export const MAIL_FILE = resolve(here, '../.tmp/mail.log');

export const BACKEND_DIR = resolve(here, '../../backend');
export const FRONTEND_DIR = resolve(here, '../../frontend');

/**
 * Only ever a database whose name ends in this. The launcher drops it on every
 * start, so the guard is what stands between the suite and real data.
 */
export const E2E_DB_SUFFIX = '_e2e';
