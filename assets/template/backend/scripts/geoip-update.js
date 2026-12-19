/**
 * Downloads the country database for analytics now. The server already does
 * this by itself (at start-up when the file is missing or over a month old,
 * and daily after); this is for doing it by hand, e.g. before going offline.
 *
 *   npm run geoip:update
 */
import { downloadCountryFile, geoipPathFromEnv } from '../src/lib/analytics/geo.js';

const path = geoipPathFromEnv();
try {
  const month = await downloadCountryFile(path);
  console.log(`country database ${month} saved to ${path}`);
} catch (error) {
  console.error(`${error.message}; countries will be counted as unknown`);
  process.exit(1);
}
