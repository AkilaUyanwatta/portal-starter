import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test, { describe } from 'node:test';
import { importSrc } from './setup.js';

const { open, seal } = await importSrc('services/secretBox.js');

describe('seal / open', () => {
  test('round trips, and the sealed form does not contain the plain text', () => {
    const sealed = seal('JBSWY3DPEHPK3PXP');
    assert.match(sealed, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    assert.ok(!sealed.includes('JBSWY3DPEHPK3PXP'));
    assert.equal(open(sealed), 'JBSWY3DPEHPK3PXP');
  });

  test('a fresh IV each time: the same text seals differently', () => {
    assert.notEqual(seal('same'), seal('same'));
  });

  test('detects tampering with the ciphertext, the tag or the IV', () => {
    const [version, iv, tag, body] = seal('JBSWY3DPEHPK3PXP').split('.');
    const flip = (part) => (part[0] === 'A' ? 'B' : 'A') + part.slice(1);
    assert.equal(open([version, iv, tag, flip(body)].join('.')), null);
    assert.equal(open([version, iv, flip(tag), body].join('.')), null);
    assert.equal(open([version, flip(iv), tag, body].join('.')), null);
  });

  test('null for anything malformed', () => {
    for (const value of [undefined, null, '', 'v1', 'v2.a.b.c', 'v1.a.b', 42]) assert.equal(open(value), null, String(value));
  });

  test('a value sealed under another AUTH_SECRET does not open', () => {
    const other = spawnSync(process.execPath, ['--input-type=module', '-e', "const { seal } = await import('./src/services/secretBox.js'); process.stdout.write(seal('x'))"], {
      cwd: new URL('..', import.meta.url),
      env: { PATH: process.env.PATH, AUTH_SECRET: 'a-different-secret' },
      encoding: 'utf8',
    });
    assert.equal(other.status, 0, other.stderr);
    assert.equal(open(other.stdout), null);
  });

  test('refuses to load without AUTH_SECRET', () => {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./src/services/secretBox.js')"], {
      cwd: new URL('..', import.meta.url),
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /AUTH_SECRET is not set/);
  });
});
