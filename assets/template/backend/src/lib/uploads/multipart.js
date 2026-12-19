/**
 * Reads one uploaded file out of a multipart request, for any kind of upload
 * (images, PDF documents). What the bytes are is the caller's business; this
 * only gets them here safely.
 *
 * Multipart is parsed with the platform's own Request.formData rather than a
 * parser dependency. Node's fetch implementation already ships one, and an
 * upload endpoint is a small enough surface that adding a parser to the tree is
 * not worth it.
 */

/** Multipart framing costs a little on top of the file itself. */
const MULTIPART_OVERHEAD_BYTES = 8 * 1024;

/** TOO_LARGE or UNSUPPORTED_TYPE; callers map it to their own error type. */
export class UploadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'UploadError';
    this.code = code;
  }
}

/**
 * Reads the file field ("file" unless named), and every other text field, of
 * a multipart body. With `optional`, a form without the file (or with an empty
 * file input, which browsers send as a nameless empty part) answers
 * `buffer: null` instead of being refused.
 *
 * Content-Length is checked before anything is read, so an oversized upload is
 * refused without buffering it. That header can lie, so the body is also
 * counted while it streams and cut off at the same limit.
 *
 * @param {import('express').Request} request
 * @param {{ maxBytes: number, noun?: string, field?: string, optional?: boolean }} options `noun` names the file in messages
 * @returns {Promise<{ buffer: Buffer | null, filename: string, fields: Record<string, string> }>}
 * @throws {UploadError}
 */
export async function readUploadedFile(request, { maxBytes, noun = 'file', field = 'file', optional = false }) {
  const contentType = request.headers['content-type'] ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    throw new UploadError('UNSUPPORTED_TYPE', `Send the ${noun} as multipart form data.`);
  }

  const tooLarge = () =>
    new UploadError('TOO_LARGE', `That ${noun} is larger than the ${Math.floor(maxBytes / (1024 * 1024))} MB limit.`);

  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes + MULTIPART_OVERHEAD_BYTES) throw tooLarge();

  const form = await readForm(request, contentType, maxBytes + MULTIPART_OVERHEAD_BYTES, tooLarge);
  const fields = {};
  for (const [name, value] of form.entries()) {
    if (typeof value === 'string') fields[name] = value;
  }

  const file = form.get(field);
  const absent = !file || typeof file === 'string';
  if (optional && (absent || (file.size === 0 && !file.name))) return { buffer: null, filename: '', fields };
  if (absent) throw new UploadError('UNSUPPORTED_TYPE', 'No file field was sent.');

  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.byteLength > maxBytes) throw tooLarge();
  return { buffer, filename: typeof file.name === 'string' ? file.name : '', fields };
}

/** Counts bytes as they arrive so a lying Content-Length cannot get past the cap. */
async function readForm(request, contentType, ceiling, tooLarge) {
  let seen = 0;

  const body = new ReadableStream({
    start(controller) {
      request.on('data', (chunk) => {
        seen += chunk.length;
        if (seen > ceiling) {
          controller.error(tooLarge());
          request.destroy();
          return;
        }
        controller.enqueue(new Uint8Array(chunk));
      });
      request.on('end', () => {
        // The stream may already have been closed by the size guard above.
        try {
          controller.close();
        } catch {}
      });
      request.on('error', (error) => controller.error(error));
    },
  });

  try {
    return await new Request('http://upload.invalid', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body,
      duplex: 'half',
    }).formData();
  } catch (error) {
    if (error instanceof UploadError) throw error;
    throw new UploadError('UNSUPPORTED_TYPE', 'The upload could not be read.');
  }
}
