/**
 * What makes an upload a PDF here: its own bytes, never the file name or the
 * type the browser declared. The format puts `%PDF-` in the first kilobyte and
 * `%%EOF` in the last; a file without both is not a PDF, or was cut off on the
 * way up.
 */
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

const HEAD = Buffer.from('%PDF-');
const TAIL = Buffer.from('%%EOF');
const WINDOW = 1024;

/** @param {Buffer} buffer */
export function looksLikePdf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < HEAD.length + TAIL.length) return false;
  const head = buffer.subarray(0, WINDOW).indexOf(HEAD);
  const tail = buffer.subarray(Math.max(0, buffer.length - WINDOW)).indexOf(TAIL);
  return head !== -1 && tail !== -1;
}
