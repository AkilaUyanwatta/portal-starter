import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { looksLikePdf } from '../src/lib/documents/pdf.js';

describe('looksLikePdf', () => {
  test('accepts a header in the first kilobyte and a trailer in the last', () => {
    assert.equal(looksLikePdf(Buffer.from('%PDF-1.7\nbody\n%%EOF\n')), true);
    assert.equal(looksLikePdf(Buffer.concat([Buffer.alloc(100), Buffer.from('%PDF-1.4 x %%EOF')])), true);
  });

  test('refuses a file without the header, without the trailer, or cut short', () => {
    assert.equal(looksLikePdf(Buffer.from('GIF89a %%EOF')), false);
    assert.equal(looksLikePdf(Buffer.from('%PDF-1.7\nbody that stops')), false);
    assert.equal(looksLikePdf(Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(2048), Buffer.from('%%EOF')])), true);
    assert.equal(looksLikePdf(Buffer.concat([Buffer.alloc(2048), Buffer.from('%PDF-1.7 %%EOF')])), false);
    assert.equal(looksLikePdf(Buffer.from('%PDF')), false);
  });

  test('refuses anything that is not a buffer', () => {
    assert.equal(looksLikePdf('%PDF-1.7 %%EOF'), false);
    assert.equal(looksLikePdf(undefined), false);
  });
});
