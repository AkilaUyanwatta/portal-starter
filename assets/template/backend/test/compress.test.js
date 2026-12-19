import assert from 'node:assert/strict';
import http from 'node:http';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import express from 'express';
import test, { after, before, describe } from 'node:test';
import { compressJson } from '../src/middleware/compress.js';

/** Raw HTTP, so the body arrives exactly as sent (fetch would decompress it). */
const get = (port, path, headers = {}, method = 'GET') =>
  new Promise((resolve, reject) => {
    const request = http.request({ port, path, method, headers }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    request.on('error', reject);
    request.end();
  });

const BIG = { items: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `Listing number ${i}`, url: 'https://images.example/businesses/abc/400.webp' })) };

let server;
let port;
before(async () => {
  const app = express();
  app.use(compressJson());
  app.get('/big', (req, res) => res.json(BIG));
  app.get('/small', (req, res) => res.json({ ok: true }));
  app.get('/text', (req, res) => res.type('text').send('x'.repeat(5000)));
  app.get('/error', (req, res) => res.status(404).json({ error: 'no such thing', padding: 'y'.repeat(2000) }));
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  port = server.address().port;
});
after(() => new Promise((resolve) => server.close(resolve)));

describe('compressJson', () => {
  test('Brotli when offered, and the body round-trips', async () => {
    const response = await get(port, '/big', { 'accept-encoding': 'gzip, deflate, br' });
    assert.equal(response.headers['content-encoding'], 'br');
    assert.deepEqual(JSON.parse(brotliDecompressSync(response.body)), BIG);
    assert.ok(response.body.length < JSON.stringify(BIG).length / 4, 'much smaller');
    assert.equal(Number(response.headers['content-length']), response.body.length);
  });

  test('gzip when that is all the caller takes', async () => {
    const response = await get(port, '/big', { 'accept-encoding': 'gzip' });
    assert.equal(response.headers['content-encoding'], 'gzip');
    assert.deepEqual(JSON.parse(gunzipSync(response.body)), BIG);
  });

  test('uncompressed without Accept-Encoding, but Vary is always set', async () => {
    const response = await get(port, '/big');
    assert.equal(response.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(response.body), BIG);
    assert.match(response.headers.vary, /Accept-Encoding/i);
  });

  test('small bodies are left alone', async () => {
    const response = await get(port, '/small', { 'accept-encoding': 'br' });
    assert.equal(response.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(response.body), { ok: true });
  });

  test('only JSON is touched', async () => {
    const response = await get(port, '/text', { 'accept-encoding': 'br' });
    assert.equal(response.headers['content-encoding'], undefined);
  });

  test('error responses are compressed too, status kept', async () => {
    const response = await get(port, '/error', { 'accept-encoding': 'gzip' });
    assert.equal(response.status, 404);
    assert.equal(JSON.parse(gunzipSync(response.body)).error, 'no such thing');
  });

  test('a HEAD request carries no body', async () => {
    const response = await get(port, '/big', { 'accept-encoding': 'br' }, 'HEAD');
    assert.equal(response.body.length, 0);
  });
});
