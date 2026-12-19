// Prints the PUBLIC_SITE_PASSWORD_HASH value for a preview password:
//   npm run site-password -- "the password"
import { createHash } from 'node:crypto';

const password = process.argv[2];
if (!password) {
  console.error('usage: npm run site-password -- "<password>"');
  process.exit(1);
}
console.log(createHash('sha256').update(password).digest('hex'));
