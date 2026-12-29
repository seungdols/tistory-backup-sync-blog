import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

export function normalizeConfig(raw = {}) {
  const origin = String(raw.tistoryOrigin ?? '')
    .trim()
    .replace(/\/+$/, '');

  if (
    !origin ||
    !/^https?:\/\/[^/]+/.test(origin) ||
    origin.includes('your-blog.tistory.com')
  ) {
    throw new Error(
      'Invalid "tistoryOrigin" in sync.config.json (or TISTORY_ORIGIN env). ' +
        'Set it to your real Tistory URL, e.g. "https://myblog.tistory.com".'
    );
  }

  const imageStorage = String(raw.imageStorage ?? 'r2').trim().toLowerCase();
  if (imageStorage !== 'r2' && imageStorage !== 'local') {
    throw new Error(`Invalid "imageStorage": "${imageStorage}". Expected "r2" or "local".`);
  }

  const outputDir = String(raw.outputDir ?? 'posts').trim().replace(/^\/+|\/+$/g, '') || 'posts';
  const localImageDir =
    String(raw.localImageDir ?? 'assets/images').trim().replace(/^\/+|\/+$/g, '') || 'assets/images';
  const localImagePublicPrefix = String(raw.localImagePublicPrefix ?? `/${localImageDir}`)
    .trim()
    .replace(/\/+$/, '');
  const r2KeyPrefix =
    String(raw.r2KeyPrefix ?? 'blog/tistory').trim().replace(/^\/+|\/+$/g, '') || 'blog/tistory';

  const excludedCategories = Array.isArray(raw.excludedCategories)
    ? raw.excludedCategories.map((c) => String(c).trim()).filter(Boolean)
    : [];

  const categoryMap = {};
  if (raw.categoryMap && typeof raw.categoryMap === 'object') {
    for (const [k, v] of Object.entries(raw.categoryMap)) {
      const key = String(k).trim().toLowerCase();
      const val = String(v).trim();
      if (key && val) categoryMap[key] = val;
    }
  }

  const defaultCategory = String(raw.defaultCategory ?? 'blog').trim() || 'blog';
  const incrementalLimit = Number(raw.incrementalLimit ?? 25);
  const delayMs = Number(raw.delayMs ?? 250);
  const imageMaxWidth = Number(raw.imageMaxWidth ?? 1400);
  const imageQuality = Number(raw.imageQuality ?? 82);

  const frontmatter = {
    includeTistoryId: raw.frontmatter?.includeTistoryId !== false,
    includeSourceUrl: raw.frontmatter?.includeSourceUrl !== false,
    draft: Boolean(raw.frontmatter?.draft ?? false),
  };

  return {
    tistoryOrigin: origin,
    outputDir,
    imageStorage,
    localImageDir,
    localImagePublicPrefix,
    r2KeyPrefix,
    excludedCategories,
    categoryMap,
    defaultCategory,
    incrementalLimit: Number.isFinite(incrementalLimit) && incrementalLimit > 0 ? incrementalLimit : 25,
    delayMs: Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 250,
    imageMaxWidth: Number.isFinite(imageMaxWidth) && imageMaxWidth > 0 ? imageMaxWidth : 1400,
    imageQuality: Number.isFinite(imageQuality) && imageQuality >= 1 && imageQuality <= 100 ? imageQuality : 82,
    frontmatter,
  };
}

export function normalizeTitleForDedup(title) {
  return String(title ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export function isExcludedCategory(category, excluded = []) {
  const normalized = String(category ?? '').trim().toLowerCase();
  if (!normalized || !Array.isArray(excluded) || excluded.length === 0) return false;
  return excluded.some((item) => {
    const target = String(item).trim().toLowerCase();
    return Boolean(target) && (normalized === target || normalized.startsWith(`${target}/`));
  });
}

export function mapCategoryToSlug(category, categoryMap = {}, defaultCategory = 'blog') {
  const raw = String(category ?? '').trim();
  if (!raw) return defaultCategory;

  const lowerMap = new Map(
    Object.entries(categoryMap).map(([k, v]) => [k.trim().toLowerCase(), String(v).trim()])
  );

  const exact = lowerMap.get(raw.toLowerCase());
  if (exact) return exact;

  const top = raw.split('/')[0]?.trim().toLowerCase();
  if (top && lowerMap.has(top)) {
    return lowerMap.get(top);
  }

  const ascii = raw
    .split('/')
    .pop()
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9\-_]/g, '')
    .replace(/^-+|-+$/g, '');
  return ascii || defaultCategory;
}

export function normalizeImageUrl(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed || trimmed.startsWith('data:')) return null;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://')) return `https://${trimmed.slice(7)}`;
  if (trimmed.startsWith('https://')) return trimmed;
  return null;
}

function isIgnorableTistoryAsset(url) {
  return (
    url.includes('/tistory_admin/') ||
    url.includes('googleusercontent.com/s2/favicons')
  );
}

export function parseTistoryPostHtml(html, postId, fallbackMeta = {}) {
  const $ = cheerio.load(html);

  const ogTitle = $('meta[property="og:title"]').attr('content')?.trim();
  const title = ogTitle || fallbackMeta.title || $('title').text().trim() || `Tistory Post #${postId}`;

  const publishedRaw =
    $('meta[property="article:published_time"]').attr('content')?.trim() ||
    fallbackMeta.pubDate ||
    '';
  const parsedDate = publishedRaw ? new Date(publishedRaw) : new Date();
  const publishedAt = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

  let category = fallbackMeta.category || '';
  const entryInfoMatch = html.match(/window\.T\.entryInfo\s*=\s*(\{[\s\S]*?\});/);
  if (entryInfoMatch) {
    try {
      const info = JSON.parse(entryInfoMatch[1]);
      if (typeof info.categoryLabel === 'string' && info.categoryLabel.trim()) {
        category = info.categoryLabel.trim();
      }
    } catch {
      // Fallback to RSS/meta category
    }
  }

  const contentRoot = $('.contents_style').first().length
    ? $('.contents_style').first().clone()
    : $('.tt_article_useless_p_margin').first().clone();

  contentRoot
    .find(
      [
        'script',
        'style',
        'noscript',
        '.container_postbtn',
        '.another_category',
        '.revenue_unit_wrap',
        '.tt_adsense_bottom',
        '.tt_adsense_top',
        'ins.adsbygoogle',
        '[data-tistory-react-app]',
      ].join(', ')
    )
    .remove();

  const firstChild = contentRoot.children().first();
  if (
    firstChild.is('h1') &&
    normalizeTitleForDedup(firstChild.text()) === normalizeTitleForDedup(title)
  ) {
    firstChild.remove();
  }

  const imageUrlSet = new Set();
  contentRoot.find('img').each((_, el) => {
    const $img = $(el);
    const candidate =
      normalizeImageUrl($img.attr('data-origin-src')) ||
      normalizeImageUrl($img.attr('data-ke-src')) ||
      normalizeImageUrl($img.attr('src'));

    if (!candidate || isIgnorableTistoryAsset(candidate)) {
      return;
    }

    imageUrlSet.add(candidate);
    $img.attr('src', candidate);
    $img.removeAttr('srcset');
    $img.removeAttr('data-ke-src');
    $img.removeAttr('data-origin-src');
  });

  return {
    postId,
    title,
    publishedAt,
    category,
    bodyHtml: contentRoot.html()?.trim() ?? '',
    imageUrls: [...imageUrlSet],
  };
}

function sanitizeMarkdownImageUrl(url) {
  try {
    decodeURI(url);
    return url;
  } catch {
    return url.replace(/%/g, '%25');
  }
}

export function htmlToMarkdown(bodyHtml, imageUrlMap = new Map()) {
  const $ = cheerio.load(`<div id="__root">${bodyHtml}</div>`);
  const $root = $('#__root');

  $root.find('img').each((_, el) => {
    const $img = $(el);
    const normalized =
      normalizeImageUrl($img.attr('data-origin-src')) ||
      normalizeImageUrl($img.attr('data-ke-src')) ||
      normalizeImageUrl($img.attr('src'));
    if (!normalized) return;

    const mapped = sanitizeMarkdownImageUrl(imageUrlMap.get(normalized) || normalized);
    $img.attr('src', mapped);
    $img.removeAttr('srcset');
    $img.removeAttr('data-ke-src');
    $img.removeAttr('data-origin-src');
  });

  $root.find('figure').each((_, el) => {
    const $fig = $(el);
    const $img = $fig.find('img').first();
    if ($img.length && $fig.find('pre, table').length === 0) {
      const caption = $fig.find('figcaption').text().trim();
      if (caption && !$img.attr('alt')) {
        $img.attr('alt', caption);
      }
      $fig.replaceWith($('<p></p>').append($img));
    }
  });

  const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    fence: '```',
    bulletListMarker: '-',
  });
  turndown.use(gfm);

  turndown.addRule('fencedCodeWithLang', {
    filter: (node) => node.nodeName === 'PRE' && node.firstChild?.nodeName === 'CODE',
    replacement: (_content, node) => {
      const codeEl = node.firstChild;
      const classAttr = codeEl.getAttribute?.('class') || '';
      const langMatch = classAttr.match(/(?:language-|lang-)([a-zA-Z0-9_+#-]+)/);
      const lang = (langMatch?.[1] || '').toLowerCase();
      const rawCode = (codeEl.textContent || '').replace(/\n$/, '');
      return `\n\n\`\`\`${lang}\n${rawCode}\n\`\`\`\n\n`;
    },
  });

  const md = turndown.turndown($root.html() || '');
  return `${md.replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

export function buildTistoryFilename(date, postId) {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}-tistory-${postId}.md`;
}

export function buildFrontmatter(
  { title, date, category, tistoryId, sourceUrl },
  options = { includeTistoryId: true, includeSourceUrl: true, draft: false }
) {
  const lines = [
    '---',
    `title: ${JSON.stringify(String(title ?? ''))}`,
    `date: ${date.toISOString()}`,
    `category: ${category}`,
  ];
  if (options.includeTistoryId !== false) {
    lines.push(`tistoryId: ${tistoryId}`);
  }
  if (options.includeSourceUrl !== false) {
    lines.push(`sourceUrl: ${sourceUrl}`);
  }
  lines.push(`draft: ${Boolean(options.draft)}`);
  lines.push('---');
  return `${lines.join('\n')}\n`;
}

export function isDuplicateOfExistingPost(post, existingIndex) {
  if (existingIndex.tistoryIds.has(post.tistoryId)) {
    return true;
  }
  const normalizedTitle = normalizeTitleForDedup(post.title);
  return Boolean(normalizedTitle && existingIndex.normalizedTitles.has(normalizedTitle));
}

export function parseSitemapPostIds(xml) {
  const ids = new Set();
  for (const m of String(xml).matchAll(/<loc>https?:\/\/[^<]*tistory\.com\/(\d+)<\/loc>/g)) {
    ids.add(Number(m[1]));
  }
  return [...ids].sort((a, b) => b - a);
}

export function parseRssPostIds(xml) {
  const ids = new Set();
  for (const m of String(xml).matchAll(/<link>https?:\/\/[^<]*tistory\.com\/(\d+)<\/link>/g)) {
    ids.add(Number(m[1]));
  }
  return [...ids].sort((a, b) => b - a);
}
