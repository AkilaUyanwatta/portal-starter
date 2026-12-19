/**
 * Runs the seed against the database in the environment. Safe to run
 * repeatedly; refuses to touch a database that is not local unless
 * SEED_ALLOW_REMOTE=true.
 *
 * With SEED_DEV_DATA=true it also loads the dev data from seeds/data.js — the
 * same fixtures the tests run against, every one of them marked as test data.
 * The server does the same at start-up when that flag is set, so this script
 * is only needed to seed without booting the API.
 *
 * Run `npm run db:indexes` first — the unique indexes are what stop a second
 * account being created for the same address.
 */
import { loadEnv } from '../src/config/env.js';
import { closeDbConnection, createDbConnection } from '../src/db/connection.js';
import { registerModels } from '../src/db/models/index.js';
import { createLanguagesRepository } from '../src/db/repositories/languages.js';
import { createUiTextsRepository } from '../src/db/repositories/uiTexts.js';
import { createUsersRepository } from '../src/db/repositories/users.js';
import { seedDatabase, seedTargetRefusal } from '../src/services/seed.js';

const env = loadEnv();

const refusal = seedTargetRefusal(env);
if (refusal) {
  console.error(refusal);
  process.exit(1);
}

const connection = createDbConnection(env);
await connection.asPromise();

const models = registerModels(connection);
const users = createUsersRepository(models);
await seedDatabase({
  users,
  languages: createLanguagesRepository(models),
  uiTexts: createUiTextsRepository(models),
  devData: env.seedDevData,
});

await closeDbConnection(connection);
