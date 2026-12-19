/**
 * Markdown in, safe HTML out. Generic: nothing here knows about articles, so a
 * later feature that needs authored rich text reuses it unchanged.
 *
 * Safe by construction rather than by sanitising: `html: false` escapes every
 * raw-HTML construct in the source, so the output is only ever the closed set
 * of tags markdown-it itself emits, plus the one <img> the image rule below
 * builds. Link destinations pass a strict allowlist, and an inline image is a
 * reference into the caller's own pool (`image:<24 hex id>`), never a URL —
 * an external picture would be a hotlink and a tracking pixel.
 *
 * @typedef {{ src: string, srcset: string, width: number, height: number, alt?: string }} RenderableImage
 */
import MarkdownIt from 'markdown-it';

/** An inline image is a reference into the caller's own pool, never a URL. */
const IMAGE_REF = /^image:([a-f0-9]{24})$/;

/**
 * Allowed link destinations: web, mail, phone, site-relative and in-page.
 * Protocol-relative (//host) is excluded, as are javascript:, data:, vbscript:
 * and file:, simply by not being listed. A link that fails this renders as its
 * literal source text; markdown-it never builds the token.
 */
const SAFE_LINK = /^(https?:|mailto:|tel:|\/(?!\/)|#)/i;

/** The text column is max-w-2xl (42rem). */
export const INLINE_IMAGE_SIZES = '(min-width: 768px) 42rem, 100vw';

const md = new MarkdownIt('default', { html: false, linkify: false, typographer: false });

// `image:` has to pass for images to be built at all; the core rule below
// stops it ever becoming a link.
md.validateLink = (url) => SAFE_LINK.test(url) || IMAGE_REF.test(url);

/**
 * After inline parsing:
 * - a link whose destination is an `image:` reference keeps its text but loses
 *   the <a>, so `[x](image:…)` cannot become `<a href="image:…">`;
 * - body headings drop one level: the page's <h1> is the article title, so a
 *   `#` in the body renders as <h2>.
 */
md.core.ruler.after('inline', 'portal_article', (state) => {
  for (const token of state.tokens) {
    if ((token.type === 'heading_open' || token.type === 'heading_close') && token.tag === 'h1') {
      token.tag = 'h2';
    }
    if (token.type !== 'inline' || !token.children) continue;

    let dropping = false;
    token.children = token.children.filter((child) => {
      if (child.type === 'link_open' && IMAGE_REF.test(child.attrGet('href') ?? '')) {
        dropping = true;
        return false;
      }
      if (child.type === 'link_close' && dropping) {
        dropping = false;
        return false;
      }
      return true;
    });
  }
});

const defaultLinkOpen =
  md.renderer.rules.link_open ?? ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));

/** Off-site links open in a new tab and pass no ranking or referrer. */
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  if (/^https?:/i.test(token.attrGet('href') ?? '')) {
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer nofollow');
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

md.renderer.rules.image = (tokens, idx, options, env) => {
  const token = tokens[idx];
  const src = token.attrGet('src') ?? '';
  const alt = md.renderer.renderInlineAsText(token.children ?? [], options, env);
  const match = IMAGE_REF.exec(src);
  if (!match) {
    env.warnings.push({ kind: 'external-image' });
    return '';
  }

  const image = env.resolveImage(match[1]);
  if (!image) {
    env.warnings.push({ kind: 'missing-image', id: match[1] });
    return '';
  }
  if (!env.used.includes(match[1])) env.used.push(match[1]);

  const e = md.utils.escapeHtml;
  return (
    `<img src="${e(String(image.src))}" srcset="${e(String(image.srcset ?? ''))}" sizes="${INLINE_IMAGE_SIZES}"` +
    ` width="${Number(image.width) || 0}" height="${Number(image.height) || 0}"` +
    ` alt="${e(alt || image.alt || '')}" loading="lazy" decoding="async"` +
    ` data-news-image="${match[1]}">`
  );
};

/**
 * @param {string} source
 * @param {{ resolveImage?: (id: string) => RenderableImage | null }} [options]
 * @returns {{ html: string, imageIds: string[], warnings: Array<{ kind: string, id?: string }> }}
 */
export function renderMarkdown(source, { resolveImage = () => null } = {}) {
  const env = { resolveImage, used: [], warnings: [] };
  return { html: md.render(String(source ?? ''), env), imageIds: env.used, warnings: env.warnings };
}

/**
 * Every image id the source references, in order, deduplicated. Found by the
 * same parser that renders, so a reference inside a code block is not a use.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function imageReferences(source) {
  const ids = [];
  for (const token of md.parse(String(source ?? ''), {})) {
    for (const child of token.children ?? []) {
      if (child.type !== 'image') continue;
      const match = IMAGE_REF.exec(child.attrGet('src') ?? '');
      if (match && !ids.includes(match[1])) ids.push(match[1]);
    }
  }
  return ids;
}
