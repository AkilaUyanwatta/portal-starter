/** Small helpers for talking to the machine: child processes, ports, git. */
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * Runs a command, echoing its output live while keeping the last lines for the
 * report. Never rejects: a non-zero exit is a result, not an error.
 */
export function run(command, args, { cwd, env, keepLines = 60 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = [];
    const keep = (chunk, stream) => {
      stream.write(chunk);
      tail = tail.concat(stripAnsi(String(chunk)).split('\n')).slice(-keepLines);
    };
    child.stdout.on('data', (chunk) => keep(chunk, process.stdout));
    child.stderr.on('data', (chunk) => keep(chunk, process.stderr));
    child.on('error', (error) => resolve({ code: -1, durationMs: Date.now() - started, log: String(error) }));
    child.on('close', (code) => resolve({ code, durationMs: Date.now() - started, log: tail.join('\n').trim() }));
  });
}

/** Is something listening on host:port? Resolves false after `timeoutMs`. */
export function portOpen(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** Host and port of a mongodb:// URI, or null when it cannot be read. */
export function mongoAddress(uri) {
  try {
    const { hostname, port } = new URL(uri);
    return { host: hostname, port: Number(port || 27017) };
  } catch {
    return null;
  }
}

export function gitInfo() {
  const git = (...args) => {
    try {
      return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return null;
    }
  };
  const status = git('status', '--porcelain');
  return {
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    commit: git('rev-parse', '--short', 'HEAD'),
    subject: git('log', '-1', '--format=%s'),
    uncommitted: status === null ? null : status.split('\n').filter(Boolean).length,
  };
}

// eslint-disable-next-line no-control-regex
export const stripAnsi = (text) => String(text).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
