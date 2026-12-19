import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { INLINE_IMAGE_SIZES, imageReferences, renderMarkdown } from '../src/lib/markdown/index.js';

/**
 * The renderer is the one place authored text becomes HTML the site puts in
 * innerHTML, so every way in is pinned here. An upgrade of markdown-it that
 * changes a default fails this file.
 */

const ID = 'a'.repeat(24);
const OTHER = 'b'.repeat(24);
const image = { src: 'https://images.example/news/x/1600.webp', srcset: 'a 400w, b 1600w', width: 1600, height: 900, alt: 'The caption' };
const resolveImage = (id) => (id === ID ? image : null);
const html = (source) => renderMarkdown(source, { resolveImage }).html;

describe('raw HTML in the source', () => {
  test('a script tag is escaped, never emitted', () => {
    const out = html('<script>alert(1)</script>');
    assert.doesNotMatch(out, /<script/);
    assert.match(out, /&lt;script&gt;/);
  });

  test('an inline tag with an event handler is escaped', () => {
    const out = html('hi <img src=x onerror=alert(1)> there <b>bold</b>');
    assert.doesNotMatch(out, /<img|<b>/);
    assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
  });

  test('an HTML block is escaped as text', () => {
    const out = html('<div onclick="x()">\nhello\n</div>');
    assert.doesNotMatch(out, /<div/);
  });
});

describe('links', () => {
  for (const href of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<b>x</b>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    '//evil.example/path',
  ]) {
    test(`${href} is not a link, and its text survives`, () => {
      const out = html(`[x](${href})`);
      assert.doesNotMatch(out, /<a /);
      assert.match(out, /\[x\]/);
    });
  }

  test('an autolink to javascript: is not a link', () => {
    assert.doesNotMatch(html('<javascript:alert(1)>'), /<a /);
  });

  test('an off-site link opens in a new tab and passes no ranking or referrer', () => {
    const out = html('[site](https://example.gov.lk)');
    assert.match(out, /<a href="https:\/\/example\.gov\.lk" target="_blank" rel="noopener noreferrer nofollow">site<\/a>/);
  });

  test('site-relative, mail and phone links are left alone', () => {
    const out = html('[events](/events?e=x) [mail](mailto:a@b.lk) [call](tel:+94812222222)');
    assert.match(out, /<a href="\/events\?e=x">events<\/a>/);
    assert.match(out, /<a href="mailto:a@b\.lk">mail<\/a>/);
    assert.match(out, /<a href="tel:\+94812222222">call<\/a>/);
    assert.doesNotMatch(out, /target=/);
  });

  test('a link pointing at an image reference loses the link but keeps its text', () => {
    const out = html(`[click](image:${ID})`);
    assert.doesNotMatch(out, /<a /);
    assert.match(out, /click/);
  });
});

describe('images', () => {
  test('an external picture renders nothing, and says so to the author', () => {
    const result = renderMarkdown('![a](https://tracker.example/p.gif)', { resolveImage });
    assert.doesNotMatch(result.html, /<img/);
    assert.deepEqual(result.warnings, [{ kind: 'external-image' }]);
  });

  test('a data: picture renders nothing', () => {
    assert.doesNotMatch(html('![a](data:image/png;base64,iVBORw0KGgo=)'), /<img/);
  });

  test('a pool reference becomes a responsive, lazy image the viewer can find', () => {
    const result = renderMarkdown(`![Lake](image:${ID})`, { resolveImage });
    assert.match(result.html, /<img /);
    assert.match(result.html, new RegExp(`src="${image.src.replace(/[./]/g, '\\$&')}"`));
    assert.match(result.html, /srcset="a 400w, b 1600w"/);
    assert.ok(result.html.includes(`sizes="${INLINE_IMAGE_SIZES}"`));
    assert.match(result.html, /width="1600" height="900"/);
    assert.match(result.html, /alt="Lake"/);
    assert.match(result.html, /loading="lazy"/);
    assert.match(result.html, new RegExp(`data-news-image="${ID}"`));
    assert.deepEqual(result.imageIds, [ID]);
  });

  test('an empty alt falls back to the caption', () => {
    assert.match(html(`![](image:${ID})`), /alt="The caption"/);
  });

  test('a reference to a picture not in the pool renders nothing, with a warning', () => {
    const result = renderMarkdown(`![x](image:${OTHER})`, { resolveImage });
    assert.doesNotMatch(result.html, /<img/);
    assert.deepEqual(result.warnings, [{ kind: 'missing-image', id: OTHER }]);
  });

  test('a malformed reference renders nothing', () => {
    assert.doesNotMatch(html('![x](image:123) ![y](image:../../x)'), /<img/);
  });

  test('alt text and resolved values are attribute-escaped', () => {
    const out = renderMarkdown(`![\"><script>](image:${ID})`, {
      resolveImage: () => ({ ...image, src: 'https://x/"onload="alert(1)' }),
    }).html;
    assert.doesNotMatch(out, /<script/);
    assert.doesNotMatch(out, /"onload="/);
    assert.match(out, /&quot;&gt;&lt;script&gt;/);
  });
});

describe('headings', () => {
  test('a top-level heading drops to h2, because the page title is the h1', () => {
    const out = html('# Title\n\n## Section\n\n### Sub');
    assert.doesNotMatch(out, /<h1/);
    assert.match(out, /<h2>Title<\/h2>/);
    assert.match(out, /<h2>Section<\/h2>/);
    assert.match(out, /<h3>Sub<\/h3>/);
  });
});

describe('imageReferences', () => {
  test('finds each id once, in order', () => {
    assert.deepEqual(imageReferences(`![a](image:${OTHER}) ![b](image:${ID}) ![c](image:${OTHER})`), [OTHER, ID]);
  });

  test('ignores references inside code, and links', () => {
    const source = `\`![a](image:${ID})\`\n\n\`\`\`\n![b](image:${OTHER})\n\`\`\`\n\n[c](image:${ID})`;
    assert.deepEqual(imageReferences(source), []);
  });

  test('is safe on anything that is not a string', () => {
    assert.deepEqual(imageReferences(undefined), []);
    assert.deepEqual(imageReferences(null), []);
  });
});
