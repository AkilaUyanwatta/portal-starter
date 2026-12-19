/**
 * Generates the width variants for the images that ship with the site.
 *
 * The site is static and an admin uploaded image arrives already processed from
 * the API, so no image is ever transformed at request time. Every site image is
 * generated here instead, and rendered as a plain img with a srcset.
 *
 * Output: public/_img/{name}.{hash}.{width}.webp plus a manifest at
 * src/data/generated-images.json keyed by the file path used in images.ts.
 * Both are build products and are not committed.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assetsDir = path.join(root, 'src/assets/images');
const outputDir = path.join(root, 'public/_img');
const manifestPath = path.join(root, 'src/data/generated-images.json');
const imagesModule = path.join(root, 'src/data/images.ts');

/**
 * Superset of the widths the components ask for. Larger than the original is
 * skipped. 1920 is here so a full width hero on a 1920 viewport gets an exact
 * match instead of having to reach for the 2400 rung.
 */
const WIDTHS = [480, 800, 1200, 1600, 1920, 2400];
const QUALITY = 78;

/** Only the files images.ts actually names, so an unused asset costs no build time. */
async function referencedFiles() {
  const source = await fs.readFile(imagesModule, 'utf8');
  return [...new Set([...source.matchAll(/file:\s*"([^"]+)"/g)].map((match) => match[1]))].sort();
}

async function buildOne(file) {
  const input = await fs.readFile(path.join(assetsDir, file));
  const hash = crypto.createHash('sha256').update(input).digest('hex').slice(0, 12);
  const image = sharp(input, { failOn: 'error' }).rotate();
  const { width: originalWidth, height: originalHeight } = await image.metadata();

  const name = file.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
  const widths = WIDTHS.filter((width) => width <= originalWidth);
  if (widths.length === 0) widths.push(originalWidth);

  const variants = [];
  for (const width of widths) {
    const fileName = `${name}.${hash}.${width}.webp`;
    const target = path.join(outputDir, fileName);

    // The hash is in the name, so an unchanged source needs no work.
    const existing = await fs.stat(target).catch(() => null);
    const buffer = existing
      ? await fs.readFile(target)
      : await sharp(input, { failOn: 'error' })
          .rotate()
          .resize({ width, withoutEnlargement: true })
          .webp({ quality: QUALITY })
          .toBuffer();

    if (!existing) await fs.writeFile(target, buffer);

    const meta = await sharp(buffer).metadata();
    variants.push({ width: meta.width, height: meta.height, url: `/_img/${fileName}` });
  }

  return [file, { width: originalWidth, height: originalHeight, variants }];
}

const files = await referencedFiles();
await fs.mkdir(outputDir, { recursive: true });

const entries = [];
for (const file of files) entries.push(await buildOne(file));

// Written only when it actually changes. A dev server watches this file, and
// rewriting identical bytes under it invalidates the module for nothing — and
// briefly leaves it unresolvable, which is an import error in a running server.
// The variants above are already skipped when present, for the same reason.
const manifest = `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`;
const current = await fs.readFile(manifestPath, 'utf8').catch(() => null);
if (current !== manifest) await fs.writeFile(manifestPath, manifest);

const count = entries.reduce((total, [, image]) => total + image.variants.length, 0);
console.log(`build-images: ${entries.length} images, ${count} variants in public/_img`);
