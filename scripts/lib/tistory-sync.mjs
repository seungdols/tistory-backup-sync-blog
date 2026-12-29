import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const VALID_CATEGORY_STRATEGIES = new Set(['unicode', 'ascii', 'map-only']);
const VALID_CATEGORY_HIERARCHIES = new Set(['nested', 'leaf', 'none']);

function normalizeCategoryKey(category) {
  return String(category ?? '')
    .normalize('NFC')
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
    .join('/')
    .toLowerCase();
}

function sanitizeMappedCategoryPath(rawPath) {
  const raw = String(rawPath ?? '').normalize('NFC').trim();
  if (!raw) return '';
  const segments = raw.replace(/\\/g, '/').split('/');
  const cleaned = [];

  for (const seg of segments) {
    const trimmed = seg.trim();
    if (!trimmed) continue;
    if (trimmed === '.' || trimmed === '..') {
      throw new Error(`Invalid category path "${rawPath}": path traversal segments are not allowed.`);
    }
    const safe = trimmed.replace(/[<>:"|?*\x00-\x1f]/g, '').replace(/^\.+|\.+$/g, '');
    if (safe) cleaned.push(safe);
  }

  return cleaned.join('/');
}

function sanitizeCategorySegment(segment, strategy = 'unicode') {
  const normalized = String(segment ?? '').normalize('NFC').trim().toLowerCase();
  if (!normalized) return '';
  const cleaned =
    strategy === 'ascii'
      ? normalized.replace(/\s+/g, '-').replace(/[^a-z0-9\-_]/g, '')
      : normalized.replace(/\s+/g, '-').replace(/[^\p{L}\p{N}\-_]/gu, '');
  const collapsed = cleaned.replace(/-+/g, '-').replace(/^[-_.]+|[-_.]+$/g, '');
  if (!collapsed || collapsed === '.' || collapsed === '..') return '';
  return collapsed;
}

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
    ? raw.excludedCategories
        .map((c) => String(c).normalize('NFC').trim())
        .filter(Boolean)
    : [];

  const categoryStrategy = String(raw.categoryStrategy ?? 'unicode').trim().toLowerCase();
  if (!VALID_CATEGORY_STRATEGIES.has(categoryStrategy)) {
    throw new Error(
      `Invalid "categoryStrategy": "${categoryStrategy}". Expected "unicode", "ascii", or "map-only".`
    );
  }

  const categoryHierarchy = String(raw.categoryHierarchy ?? 'nested').trim().toLowerCase();
  if (!VALID_CATEGORY_HIERARCHIES.has(categoryHierarchy)) {
    throw new Error(
      `Invalid "categoryHierarchy": "${categoryHierarchy}". Expected "nested", "leaf", or "none".`
    );
  }

  const categoryMap = {};
  if (raw.categoryMap && typeof raw.categoryMap === 'object') {
    for (const [k, v] of Object.entries(raw.categoryMap)) {
      const key = normalizeCategoryKey(k);
      const val = sanitizeMappedCategoryPath(v);
      if (key && val) categoryMap[key] = val;
    }
  }

  const defaultCategory = sanitizeMappedCategoryPath(raw.defaultCategory ?? 'blog') || 'blog';
  const incrementalLimit = Number(raw.incrementalLimit ?? 25);
  const delayMs = Number(raw.delayMs ?? 250);
  const imageMaxWidth = Number(raw.imageMaxWidth ?? 1400);
  const imageQuality = Number(raw.imageQuality ?? 82);

  const frontmatter = {
    includeTistoryId: raw.frontmatter?.includeTistoryId !== false,
    includeSourceUrl: raw.frontmatter?.includeSourceUrl !== false,
    includeTags: raw.frontmatter?.includeTags !== false,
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
    categoryStrategy,
    categoryHierarchy,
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
  const normalized = normalizeCategoryKey(category);
  if (!normalized || !Array.isArray(excluded) || excluded.length === 0) return false;
  return excluded.some((item) => {
    const target = normalizeCategoryKey(item);
    return Boolean(target) && (normalized === target || normalized.startsWith(`${target}/`));
  });
}

export function mapCategoryToSlug(
  category,
  categoryMap = {},
  defaultCategory = 'blog',
  options = {}
) {
  const strategy = VALID_CATEGORY_STRATEGIES.has(options.strategy) ? options.strategy : 'unicode';
  const hierarchy = VALID_CATEGORY_HIERARCHIES.has(options.hierarchy) ? options.hierarchy : 'nested';
  const fallback = sanitizeMappedCategoryPath(defaultCategory) || 'blog';

  const segments = String(category ?? '')
    .normalize('NFC')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return fallback;

  const lowerMap = new Map();
  if (categoryMap && typeof categoryMap === 'object') {
    for (const [k, v] of Object.entries(categoryMap)) {
      const key = normalizeCategoryKey(k);
      const val = sanitizeMappedCategoryPath(v);
      if (key && val) lowerMap.set(key, val);
    }
  }

  // Exact match first, then deepest-to-shallowest parent prefix fallback
  for (let len = segments.length; len >= 1; len--) {
    const candidateKey = segments.slice(0, len).join('/').toLowerCase();
    if (lowerMap.has(candidateKey)) {
      return lowerMap.get(candidateKey);
    }
  }

  if (strategy === 'map-only') {
    return fallback;
  }

  const targetSegments = hierarchy === 'leaf' ? [segments[segments.length - 1]] : segments;
  const slugSegments = targetSegments
    .map((seg) => sanitizeCategorySegment(seg, strategy))
    .filter(Boolean);

  return slugSegments.length > 0 ? slugSegments.join('/') : fallback;
}

export function resolveCategorySubdir(categorySlug, hierarchy = 'nested') {
  if (hierarchy === 'none') return '';
  return sanitizeMappedCategoryPath(categorySlug);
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

function normalizeTagValue(rawTag) {
  return String(rawTag ?? '')
    .normalize('NFC')
    .trim()
    .replace(/^#+/, '')
    .replace(/,+$/, '')
    .trim();
}

function dedupeTags(rawTags) {
  const seen = new Set();
  const result = [];
  for (const item of rawTags) {
    const tag = normalizeTagValue(item);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }
  return result;
}

const EXCLUDED_TAG_CONTAINERS = 'aside, #aside, .sidebar, .tagbox, .box_tag, nav, .another_category';

export function extractTistoryTags($, fallbackTags = []) {
  const relTags = [];
  $('a[rel~="tag"]').each((_, el) => {
    const $el = $(el);
    if ($el.closest(EXCLUDED_TAG_CONTAINERS).length > 0) return;
    relTags.push($el.text());
  });
  const fromRel = dedupeTags(relTags);
  if (fromRel.length > 0) return fromRel;

  const containerTags = [];
  $(
    '.area_tag a[href*="/tag/"], .tag_label a[href*="/tag/"], .article_tag a[href*="/tag/"], .article-tag a[href*="/tag/"], .post_tag a[href*="/tag/"], .entry-tags a[href*="/tag/"], .tag-list a[href*="/tag/"], .tt_tag a[href*="/tag/"], .tags a[href*="/tag/"]'
  ).each((_, el) => {
    const $el = $(el);
    if ($el.closest(EXCLUDED_TAG_CONTAINERS).length > 0) return;
    containerTags.push($el.text());
  });
  const fromContainer = dedupeTags(containerTags);
  if (fromContainer.length > 0) return fromContainer;

  const metaTags = [];
  $('meta[property="article:tag"]').each((_, el) => {
    const content = $(el).attr('content');
    if (content) {
      metaTags.push(...content.split(','));
    }
  });
  const fromMeta = dedupeTags(metaTags);
  if (fromMeta.length > 0) return fromMeta;

  const jsonLdTags = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const parsed = JSON.parse($(el).text());
      const entries = Array.isArray(parsed) ? parsed : [parsed];
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const type = entry['@type'];
        const types = Array.isArray(type) ? type : [type];
        if (!types.some((t) => ['BlogPosting', 'Article', 'NewsArticle'].includes(t))) continue;
        if (Array.isArray(entry.keywords)) {
          jsonLdTags.push(...entry.keywords);
        } else if (typeof entry.keywords === 'string') {
          jsonLdTags.push(...entry.keywords.split(','));
        }
      }
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  });
  const fromJsonLd = dedupeTags(jsonLdTags);
  if (fromJsonLd.length > 0) return fromJsonLd;

  return Array.isArray(fallbackTags) ? dedupeTags(fallbackTags) : [];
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
      // Fallback to meta/RSS category
    }
  }
  if (!category) {
    const metaSection = $('meta[property="article:section"]').attr('content')?.trim();
    if (metaSection) {
      category = metaSection;
    }
  }

  const tags = extractTistoryTags($, fallbackMeta.tags);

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
    tags,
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

function formatYamlScalar(value) {
  const str = String(value ?? '');
  const isPlainSafe =
    /^[\p{L}\p{N}_][\p{L}\p{N}_\-/]*$/u.test(str) &&
    !/^(true|false|null|yes|no|on|off|\d+)$/i.test(str);
  return isPlainSafe ? str : JSON.stringify(str);
}

export function buildFrontmatter(
  { title, date, category, tags = [], tistoryId, sourceUrl },
  options = { includeTistoryId: true, includeSourceUrl: true, includeTags: true, draft: false }
) {
  const lines = [
    '---',
    `title: ${JSON.stringify(String(title ?? ''))}`,
    `date: ${date.toISOString()}`,
    `category: ${formatYamlScalar(category)}`,
  ];
  const normalizedTags = Array.isArray(tags) ? dedupeTags(tags) : [];
  if (options.includeTags !== false && normalizedTags.length > 0) {
    lines.push('tags:');
    for (const tag of normalizedTags) {
      lines.push(`  - ${formatYamlScalar(tag)}`);
    }
  }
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
