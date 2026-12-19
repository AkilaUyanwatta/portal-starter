/**
 * Builds the indexes declared in the schemas. autoIndex is off, so nothing is
 * built at boot — run this deliberately, as a step in a deploy.
 *
 * syncIndexes() also DROPS any index on the collection that the schema does not
 * declare. That is the point (schema is the source of truth), but it means this
 * must never run automatically.
 */
import { loadEnv } from '../src/config/env.js';
import { closeDbConnection, createDbConnection } from '../src/db/connection.js';
import { registerModels } from '../src/db/models/index.js';
import { registerAnalyticsModels } from '../src/db/analytics/models.js';

const env = loadEnv();
const connection = createDbConnection(env);
await connection.asPromise();

const models = { ...registerModels(connection), ...registerAnalyticsModels(connection, env.analytics.dbName) };
for (const [name, model] of Object.entries(models)) {
  const dropped = await model.syncIndexes();
  console.log(`${name}: indexes synced${dropped.length ? `, dropped ${dropped.join(', ')}` : ''}`);
}

await closeDbConnection(connection);
