import mongoose from 'mongoose';
import { redactUri } from '../config/env.js';

/*
 * Mongoose 9.10.0 against MongoDB 8.2.3.
 *
 * The global mongoose object is used for these four switches and nothing else.
 * Everything else hangs off the Connection this module returns.
 */
mongoose.set('strictQuery', true); // unknown filter paths throw instead of matching everything
mongoose.set('sanitizeFilter', true); // strips query operators ($gt, $ne, ...) out of user input
mongoose.set('autoIndex', false); // never build indexes at runtime, see scripts/sync-indexes.js
mongoose.set('autoCreate', false); // never create collections at runtime

/**
 * One explicit connection, created but not yet awaited. The caller awaits
 * `connection.asPromise()` at boot and exits non-zero if it rejects: a bad URI
 * must crash on deploy, not on the first request.
 */
export function createDbConnection({ uri, dbName, appName, slowQueryMs = 0, log = console }) {
  const connection = mongoose.createConnection(uri, {
    dbName,
    appName, // identifies this process in mongod logs and db.currentOp()

    // The default queues operations while disconnected, which turns an outage
    // into hanging requests instead of fast failures.
    bufferCommands: false,
    autoIndex: false,
    autoCreate: false,

    // One Express host serving login traffic: a handful of concurrent requests,
    // each a single short query. Ten sockets is headroom, one kept warm so the
    // first request after an idle period does not pay connection setup.
    maxPoolSize: 10,
    minPoolSize: 1,
    maxIdleTimeMS: 60_000, // retire sockets idle for a minute
    waitQueueTimeoutMS: 5_000, // fail fast rather than pile up when the pool is exhausted

    serverSelectionTimeoutMS: 5_000, // how long to look for a reachable server
    connectTimeoutMS: 10_000, // TCP + handshake budget
    socketTimeoutMS: 45_000, // ceiling on a single operation's socket
    heartbeatFrequencyMS: 10_000, // topology refresh interval

    retryWrites: true, // the driver retries one transient write failure
    retryReads: true, // ... and one transient read failure
    writeConcern: { w: 'majority' }, // acknowledged by a majority before we report success
    readPreference: 'primary', // login must never read a stale secondary

    // zlib ships with Node. zstd and snappy need optional native modules that
    // are not installed here.
    compressors: ['zlib'],

    monitorCommands: slowQueryMs > 0,
  });

  connection.on('connected', () => {
    log.info?.(`mongodb connected: ${redactUri(uri)} db=${dbName}`);
    if (slowQueryMs > 0) watchSlowCommands(connection, slowQueryMs, log);
  });
  connection.on('reconnected', () => log.info?.('mongodb reconnected'));
  connection.on('disconnected', () => log.warn?.('mongodb disconnected'));
  // Never log the error's URI-bearing fields, only its message.
  connection.on('error', (error) => log.error?.(`mongodb error: ${error.message}`));

  return connection;
}

/** Command monitoring, for spotting slow queries in development. Never logs payloads. */
function watchSlowCommands(connection, thresholdMs, log) {
  const client = connection.getClient();
  if (client.listenerCount('commandSucceeded') > 0) return; // survives a reconnect
  client.on('commandSucceeded', (event) => {
    if (event.duration >= thresholdMs) {
      log.debug?.(`slow command ${event.commandName} took ${event.duration}ms`);
    }
  });
}

/** Liveness/readiness view of the connection, injected into the health routes. */
export function dbHealth(connection) {
  return {
    get readyState() {
      return connection.readyState; // 1 = connected
    },
    ping: () => connection.db.admin().command({ ping: 1 }, { maxTimeMS: 1_000 }),
  };
}

/**
 * Shuts the connection down, with a hard timeout so a hung close still lets the
 * process exit.
 */
export async function closeDbConnection(connection, timeoutMs = 5_000) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([connection.close(false), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
