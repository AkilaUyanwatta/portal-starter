import assert from 'node:assert/strict';
import express from 'express';
import test, { after, before, describe } from 'node:test';
import { UploadError, readUploadedFile } from '../src/lib/uploads/multipart.js';

/**
 * The shared upload reader over real HTTP, as upload.test.js does for images:
 * it reads a live request stream. The size and framing cases the image path
 * already covers are not repeated; these are what documents add.
 */
let base;
let server;

before(async () => {
  const app = express();
  app.post('/optional', async (req, res) => {
    try {
      const { buffer, filename, fields } = await readUploadedFile(req, { maxBytes: 1024, noun: 'CV', field: 'cv', optional: true });
      res.json({ bytes: buffer?.byteLength ?? null, filename, fields });
    } catch (error) {
      res.status(400).json({ code: error.code, error: error.message });
    }
  });
  app.post('/upload', async (req, res) => {
    try {
      const { buffer, filename, fields } = await readUploadedFile(req, { maxBytes: 1024, noun: 'PDF' });
      res.json({ bytes: buffer.byteLength, filename, fields });
    } catch (error) {
      if (!(error instanceof UploadError)) return res.status(500).end();
      res.status(400).json({ code: error.code, error: error.message });
    }
  });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

const send = (form) => fetch(`${base}/upload`, { method: 'POST', body: form });

describe('readUploadedFile', () => {
  test("returns the file's bytes and name, and the other text fields", async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from('12345')], { type: 'application/pdf' }), 'Report.pdf');
    form.append('note', 'Second edition');
    assert.deepEqual(await (await send(form)).json(), { bytes: 5, filename: 'Report.pdf', fields: { note: 'Second edition' } });
  });

  test('names the file with the noun it was given', async () => {
    const big = new FormData();
    big.append('file', new Blob([Buffer.alloc(2048)]), 'big.pdf');
    const refused = await (await send(big)).json();
    assert.equal(refused.code, 'TOO_LARGE');
    assert.match(refused.error, /^That PDF is larger than the \d+ MB limit\.$/);

    const res = await fetch(`${base}/upload`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
    assert.equal((await res.json()).error, 'Send the PDF as multipart form data.');
  });

  test('a form with no file field is refused', async () => {
    const form = new FormData();
    form.append('file', 'just text');
    assert.equal((await (await send(form)).json()).code, 'UNSUPPORTED_TYPE');
  });
});

describe('readUploadedFile with a named, optional file field', () => {
  const sendOptional = (form) => fetch(`${base}/optional`, { method: 'POST', body: form }).then((res) => res.json());

  test('reads the named field', async () => {
    const form = new FormData();
    form.append('cv', new Blob([Buffer.from('123')]), 'cv.pdf');
    form.append('name', 'Test');
    assert.deepEqual(await sendOptional(form), { bytes: 3, filename: 'cv.pdf', fields: { name: 'Test' } });
  });

  test('no file field: buffer null, the text fields still read', async () => {
    const form = new FormData();
    form.append('name', 'Test');
    assert.deepEqual(await sendOptional(form), { bytes: null, filename: '', fields: { name: 'Test' } });
  });

  test('an empty file input, as a browser sends it: buffer null', async () => {
    const form = new FormData();
    form.append('cv', new Blob([]), '');
    assert.equal((await sendOptional(form)).bytes, null);
  });

  test('still refuses a file over the limit', async () => {
    const form = new FormData();
    form.append('cv', new Blob([Buffer.alloc(2048)]), 'big.pdf');
    assert.equal((await sendOptional(form)).code, 'TOO_LARGE');
  });
});
