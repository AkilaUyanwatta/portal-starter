/**
 * The backend's node:test suite, run once and split in two for the report:
 * the offline unit tests, and integration.test.js, which needs a real MongoDB
 * (MONGODB_TEST_URI) and skips itself without one.
 */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { moduleFor } from '../model.js';
import { REPO_ROOT, mongoAddress, portOpen, run } from '../lib/system.js';

const BACKEND = path.join(REPO_ROOT, 'backend');
const REPORTER = fileURLToPath(new URL('../node-reporter.js', import.meta.url));
const INTEGRATION_FILE = 'integration.test.js';

const UNIT = {
  id: 'backend-unit',
  title: 'Backend unit tests',
  description:
    'The rules of the back end, tested without a network or a database: permissions, validation, ' +
    'every API response, image handling, article formatting and safety. In-memory stand-ins replace ' +
    'the database and storage.',
};
const INTEGRATION = {
  id: 'backend-integration',
  title: 'Backend integration tests (real MongoDB)',
  description:
    'The database layer against a real MongoDB in a throwaway database: queries, indexes, ordering ' +
    'and the checks the in-memory stand-ins cannot catch.',
};

/** A node tree from node-reporter.js, flattened to one row per test. */
function flatten(nodes, trail = []) {
  return nodes.flatMap((node) => {
    if (node.kind === 'suite' && node.children?.length) {
      const rows = flatten(node.children, [...trail, node.name]);
      // A group that failed for its own reasons (a before/after hook), not just
      // because a test inside it failed, gets a row of its own.
      if (node.status === 'failed' && node.error?.failureType !== 'subtestsFailed') {
        rows.push({ path: [...trail, node.name], name: '(setup or teardown of this group)', status: 'failed', durationMs: node.durationMs, error: node.error });
      }
      return rows;
    }
    const row = { path: trail, name: node.name, status: node.status, durationMs: node.durationMs };
    if (node.skipReason) row.skipReason = node.skipReason;
    if (node.error) row.error = node.error;
    return [row];
  });
}

async function mongoUri() {
  const uri = process.env.MONGODB_TEST_URI;
  if (!uri) return { uri: null, reason: 'MONGODB_TEST_URI is not set (see test-report/.env.example)' };
  const address = mongoAddress(uri);
  if (!address) return { uri: null, reason: 'MONGODB_TEST_URI is not a valid connection string' };
  if (!(await portOpen(address.host, address.port))) {
    return { uri: null, reason: `MongoDB is not reachable at ${address.host}:${address.port}` };
  }
  return { uri };
}

export async function runBackend({ rawDir }) {
  if (!existsSync(path.join(BACKEND, 'node_modules'))) {
    const reason = 'backend dependencies are not installed (cd backend && npm install)';
    return [UNIT, INTEGRATION].map((suite) => ({ ...suite, status: 'error', reason, durationMs: 0, modules: [] }));
  }

  const mongo = await mongoUri();
  const output = path.join(rawDir, 'backend.json');
  rmSync(output, { force: true });

  console.log(`\n▶ Backend tests${mongo.uri ? ' (with MongoDB)' : ` (without MongoDB: ${mongo.reason})`}\n`);
  // The same glob as `npm test`, plus a second reporter that writes the JSON.
  const result = await run(
    process.execPath,
    [
      '--test',
      '--test-reporter=dot', '--test-reporter-destination=stdout',
      `--test-reporter=${REPORTER}`, `--test-reporter-destination=${output}`,
      'test/*.test.js',
    ],
    { cwd: BACKEND, env: mongo.uri ? { MONGODB_TEST_URI: mongo.uri } : { MONGODB_TEST_URI: '' } },
  );

  if (!existsSync(output)) {
    const reason = `the test runner produced no results (exit code ${result.code})`;
    return [UNIT, INTEGRATION].map((suite) => ({ ...suite, status: 'error', reason, durationMs: result.durationMs, modules: [], log: result.log }));
  }

  const { files } = JSON.parse(readFileSync(output, 'utf8'));
  const modules = Object.entries(files)
    .map(([file, nodes]) => ({
      module: moduleFor(path.relative(REPO_ROOT, file), flatten(nodes)),
      durationMs: nodes.reduce((sum, node) => sum + node.durationMs, 0),
      integration: file.endsWith(INTEGRATION_FILE),
    }))
    .sort((a, b) => a.module.file.localeCompare(b.module.file));

  const build = (meta, picked, status, reason) => ({
    ...meta,
    status,
    ...(reason ? { reason } : {}),
    durationMs: picked.reduce((sum, entry) => sum + entry.durationMs, 0),
    modules: picked.map((entry) => entry.module),
  });

  const unit = modules.filter((entry) => !entry.integration);
  const integration = modules.filter((entry) => entry.integration);
  const anyFailed = modules.some((entry) => entry.module.tests.some((test) => test.status === 'failed'));
  const unitSuite = result.code !== 0 && !anyFailed
    ? { ...build(UNIT, unit, 'error', `the test runner exited with code ${result.code} without a failing test`), log: result.log }
    : build(UNIT, unit, 'ran');

  return [
    unitSuite,
    mongo.uri ? build(INTEGRATION, integration, 'ran') : build(INTEGRATION, integration, 'not-run', mongo.reason),
  ];
}
