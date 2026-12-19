/**
 * Origin allowlist for the browser frontend. The API authenticates with a
 * Bearer token rather than a cookie, so credentials are never allowed and no
 * wildcard is needed.
 */
export function cors(origins = []) {
  return (req, res, next) => {
    const origin = req.get('origin');
    if (origin && origins.includes(origin)) {
      res.set({
        'access-control-allow-origin': origin,
        'access-control-allow-headers': 'content-type,authorization,x-upload-token',
        'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        'access-control-max-age': '600',
        // A private file download names its file here; a browser hides the header unless it is exposed.
        'access-control-expose-headers': 'Content-Disposition',
      });
    }
    res.vary('Origin');

    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  };
}
