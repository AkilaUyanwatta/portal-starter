/**
 * The HTTP edge of the generic image layer: multipart in, Buffer out, and
 * image errors mapped to status codes. Reading the body is the shared upload
 * reader's job (lib/uploads/multipart.js); this names the file an image and
 * speaks the image layer's error type.
 *
 * @typedef {import('./types.js').ImageProfile} ImageProfile
 */
import { UploadError, readUploadedFile } from '../uploads/multipart.js';
import { ImageProcessingError } from './types.js';

/**
 * Reads the "file" field of a multipart request body.
 *
 * The declared type is not trusted anywhere: processImage decides the real
 * format by decoding. Size is the only thing worth rejecting this early.
 *
 * @param {import('express').Request} request
 * @param {{ profile: ImageProfile }} options
 * @returns {Promise<Buffer>}
 * @throws {ImageProcessingError} TOO_LARGE or UNSUPPORTED_TYPE
 */
export async function parseImageUpload(request, { profile }) {
  try {
    const { buffer } = await readUploadedFile(request, { maxBytes: profile.maxBytes, noun: 'image' });
    return buffer;
  } catch (error) {
    if (error instanceof UploadError) throw new ImageProcessingError(error.code, error.message);
    throw error;
  }
}

/**
 * Maps an image error to its HTTP answer: 413 for size, 415 for type, 400 for
 * anything else wrong with the bytes.
 *
 * @param {unknown} error
 * @returns {{ status: number, body: { error: string, code: string } } | null} null when the
 *   error is not an image error and should surface as a 500
 */
export function imageErrorToResponse(error) {
  if (!(error instanceof ImageProcessingError)) return null;

  const status = { TOO_LARGE: 413, UNSUPPORTED_TYPE: 415 }[error.code] ?? 400;
  return { status, body: { error: error.message, code: error.code } };
}
