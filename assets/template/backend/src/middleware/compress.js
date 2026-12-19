/**
 * Compresses JSON responses, with Node's own zlib and no dependency.
 *
 * Every response this API sends of any size is JSON, and JSON full of repeated
 * keys and image URLs shrinks by 80–90%. Brotli is used when the caller
 * offers it, gzip otherwise; anything smaller than `minBytes` goes out as is,
 * where the saving is not worth the work.
 *
 * It hooks `res.send`, which `res.json` ends in, so every route and the error
 * handler are covered without touching them. Compression is synchronous: at
 * this API's sizes (tens of kilobytes) that is about a millisecond, and Brotli
 * runs at a fast quality level rather than its slow default.
 *
 * `Vary: Accept-Encoding` is set on every JSON response, compressed or not, so
 * a shared cache never hands a compressed body to a caller that cannot read it.
 */
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const BROTLI_OPTIONS = { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } };

export function compressJson({ minBytes = 1024 } = {}) {
  return (req, res, next) => {
    const send = res.send.bind(res);

    res.send = (body) => {
      const isJson = /json/i.test(res.get('content-type') ?? '');
      if (!isJson || typeof body !== 'string' || res.get('content-encoding')) return send(body);

      res.vary('Accept-Encoding');
      if (Buffer.byteLength(body) < minBytes) return send(body);

      // Brotli whenever it is accepted at all: browsers list gzip first but read both.
      const encoding = req.acceptsEncodings('br') === 'br' ? 'br' : req.acceptsEncodings('gzip') === 'gzip' ? 'gzip' : null;
      if (!encoding) return send(body);

      res.set('content-encoding', encoding);
      return send(encoding === 'br' ? brotliCompressSync(body, BROTLI_OPTIONS) : gzipSync(body));
    };

    next();
  };
}
