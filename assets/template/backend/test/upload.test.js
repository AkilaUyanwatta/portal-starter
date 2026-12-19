import assert from 'node:assert/strict';
import express from 'express';
import test, { after, before, describe } from 'node:test';
import { getProfile } from '../src/lib/images/profiles.js';
import { imageErrorToResponse, parseImageUpload } from '../src/lib/images/upload.js';
import { ImageProcessingError } from '../src/lib/images/types.js';

/**
 * parseImageUpload reads a live request stream, so these go over real HTTP on
 * an ephemeral port rather than faking a request object.
 */
let base;
let server;

/** A small limit keeps the oversized cases fast. */
const profile = { ...getProfile('standard'), maxBytes: 1024 };

before(async () => {
  const app = express();
  app.post('/upload', async (req, res) => {
    try {
      const buffer = await parseImageUpload(req, { profile });
      res.json({ bytes: buffer.byteLength, first: buffer[0] });
    } catch (error) {
      const mapped = imageErrorToResponse(error);
      if (!mapped) return res.status(500).json({ error: 'internal error' });
      res.status(mapped.status).json(mapped.body);
    }
  });

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

const send = (body, headers = {}) => fetch(`${base}/upload`, { method: 'POST', body, headers });

const form = (bytes, name = 'file', filename = 'photo.jpg') => {
  const data = new FormData();
  data.append(name, new Blob([bytes], { type: 'image/jpeg' }), filename);
  return data;
};

describe('parseImageUpload', () => {
  test('returns the bytes of the file field', async () => {
    const bytes = Uint8Array.from({ length: 64 }, (unused, index) => index);
    const res = await send(form(bytes));

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { bytes: 64, first: 0 });
  });

  test('rejects a body that is not multipart', async () => {
    const res = await send(JSON.stringify({ file: 'x' }), { 'content-type': 'application/json' });
    assert.equal(res.status, 415);
    assert.equal((await res.json()).code, 'UNSUPPORTED_TYPE');
  });

  test('rejects a multipart body with no file field', async () => {
    const res = await send(form(new Uint8Array(8), 'image'));
    assert.equal(res.status, 415);
    assert.match((await res.json()).error, /no file field/i);
  });

  test('rejects a file over the profile limit', async () => {
    const res = await send(form(new Uint8Array(profile.maxBytes + 1)));
    assert.equal(res.status, 413);
    assert.equal((await res.json()).code, 'TOO_LARGE');
  });

  test('accepts a file exactly at the limit', async () => {
    const res = await send(form(new Uint8Array(profile.maxBytes)));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).bytes, profile.maxBytes);
  });

  test('stops a body that is far larger than the limit', async () => {
    // Well past the overhead allowance, so the counter cuts the stream off
    // rather than buffering it all and checking afterwards.
    const res = await send(form(new Uint8Array(profile.maxBytes * 40)));
    assert.equal(res.status, 413);
  });

  test('rejects a text field sent where the file belongs', async () => {
    const data = new FormData();
    data.append('file', 'not a file');
    const res = await send(data);
    assert.equal(res.status, 415);
  });
});

describe('imageErrorToResponse', () => {
  test('maps each image error to its status', () => {
    const cases = [
      ['TOO_LARGE', 413],
      ['UNSUPPORTED_TYPE', 415],
      ['CORRUPT', 400],
      ['TOO_MANY_PIXELS', 400],
    ];

    for (const [code, status] of cases) {
      const mapped = imageErrorToResponse(new ImageProcessingError(code, 'message'));
      assert.equal(mapped.status, status, code);
      assert.deepEqual(mapped.body, { error: 'message', code });
    }
  });

  test('returns null for anything that is not an image error, so it surfaces as a 500', () => {
    assert.equal(imageErrorToResponse(new Error('mongo is down')), null);
    assert.equal(imageErrorToResponse(undefined), null);
  });
});
