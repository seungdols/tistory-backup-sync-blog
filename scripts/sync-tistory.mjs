import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import {
  buildFrontmatter,
  buildTistoryFilename,
  htmlToMarkdown,
  isDuplicateOfExistingPost,
  isExcludedCategory,
  mapCategoryToSlug,
  normalizeConfig,
  normalizeTitleForDedup,
  parseRssPostIds,
  parseSitemapPostIds,
  parseTistoryPostHtml,
  resolveCategorySubdir,
} from './lib/tistory-sync.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

function loadLocalEnvFiles() {
  for (const filename of ['.env.local', '.env']) {
    const filePath = resolve(REPO_ROOT, filename);
    if (!existsSync(filePath)) continue;
    const raw = readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && !(key in process.env) && val !== '') {
        process.env[key] = val;
      }
    }
  }
}

loadLocalEnvFiles();

function parseArgs(argv) {
  const opts = {
    configPath: resolve(REPO_ROOT, 'sync.config.json'),
    mode: 'incremental',
    limit: null,
    fromId: null,
    toId: null,
    delayMs: null,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--all') {
      opts.mode = 'backfill';
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--config' && argv[i + 1]) {
      opts.configPath = resolve(process.cwd(), argv[++i]);
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i];
    } else if (arg === '--limit' && argv[i + 1]) {
      const val = argv[++i];
      opts.limit = val.toLowerCase() === 'all' ? null : Number(val);
    } else if (arg === '--from' && argv[i + 1]) {
      opts.fromId = Number(argv[++i]);
    } else if (arg === '--to' && argv[i + 1]) {
      opts.toId = Number(argv[++i]);
    } else if (arg === '--delay-ms' && argv[i + 1]) {
      opts.delayMs = Number(argv[++i]);
    }
  }

  return opts;
}

function loadConfig(configPath) {
  const raw = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
  const merged = {
    ...raw,
    ...(process.env.TISTORY_ORIGIN ? { tistoryOrigin: process.env.TISTORY_ORIGIN } : {}),
    ...(process.env.IMAGE_STORAGE ? { imageStorage: process.env.IMAGE_STORAGE } : {}),
  };
  return normalizeConfig(merged);
}

function sleep(ms) {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

function buildExistingIndex(rootDir) {
  const tistoryIds = new Set();
  const normalizedTitles = new Set();

  if (!existsSync(rootDir)) {
    return { tistoryIds, normalizedTitles };
  }

  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.name.endsWith('.md')) {
        const content = readFileSync(fullPath, 'utf8');
        const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (!fmMatch) continue;
        const fm = fmMatch[1];

        const idMatch = fm.match(/^tistoryId:\s*(\d+)/m);
        if (idMatch) tistoryIds.add(Number(idMatch[1]));

        const titleMatch = fm.match(/^title:\s*(.+)$/m);
        if (titleMatch) {
          let rawTitle = titleMatch[1].trim();
          if (
            (rawTitle.startsWith('"') && rawTitle.endsWith('"')) ||
            (rawTitle.startsWith("'") && rawTitle.endsWith("'"))
          ) {
            rawTitle = rawTitle.slice(1, -1);
          }
          const norm = normalizeTitleForDedup(rawTitle);
          if (norm) normalizedTitles.add(norm);
        }
      }
    }
  }

  walk(rootDir);
  return { tistoryIds, normalizedTitles };
}

async function downloadAndOptimizeImage(postId, sourceUrl, config) {
  const res = await fetch(sourceUrl, {
    headers: {
      'User-Agent': USER_AGENT,
      Referer: `${config.tistoryOrigin}/${postId}`,
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${sourceUrl}`);
  }

  const rawBuffer = Buffer.from(await res.arrayBuffer());
  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  let buffer = rawBuffer;
  let ext = 'webp';
  let finalContentType = 'image/webp';

  if (contentType.includes('image/gif')) {
    ext = 'gif';
    finalContentType = 'image/gif';
  } else if (contentType.includes('image/svg')) {
    ext = 'svg';
    finalContentType = 'image/svg+xml';
  } else {
    try {
      buffer = await sharp(rawBuffer)
        .rotate()
        .resize({ width: config.imageMaxWidth, withoutEnlargement: true })
        .webp({ quality: config.imageQuality })
        .toBuffer();
    } catch {
      ext = contentType.includes('png') ? 'png' : 'jpg';
      finalContentType = contentType || 'application/octet-stream';
    }
  }

  const hash = createHash('sha256').update(sourceUrl).digest('hex').slice(0, 12);
  return { buffer, ext, contentType: finalContentType, filename: `${hash}.${ext}` };
}

function createR2Storage(config) {
  const required = [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET',
    'R2_PUBLIC_BASE_URL',
  ];
  const missing = required.filter((key) => !process.env[key]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `Missing Cloudflare R2 environment variables: ${missing.join(', ')}. ` +
        `Set them in .env.local or GitHub Secrets, or switch "imageStorage" to "local" in sync.config.json.`
    );
  }

  const accountId = process.env.R2_ACCOUNT_ID.trim();
  const bucket = process.env.R2_BUCKET.trim();
  const publicBase = process.env.R2_PUBLIC_BASE_URL.trim().replace(/\/+$/, '');

  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID.trim(),
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY.trim(),
    },
  });

  return {
    async saveImage(postId, sourceUrl) {
      const asset = await downloadAndOptimizeImage(postId, sourceUrl, config);
      const key = `${config.r2KeyPrefix}/${postId}/${asset.filename}`;

      try {
        await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { url: `${publicBase}/${key}`, reused: true };
      } catch {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: asset.buffer,
            ContentType: asset.contentType,
            CacheControl: 'public, max-age=31536000, immutable',
          })
        );
        return { url: `${publicBase}/${key}`, reused: false };
      }
    },
  };
}

function createLocalStorage(config) {
  const baseDir = resolve(REPO_ROOT, config.localImageDir);

  return {
    async saveImage(postId, sourceUrl) {
      const asset = await downloadAndOptimizeImage(postId, sourceUrl, config);
      const postDir = join(baseDir, String(postId));
      const targetPath = join(postDir, asset.filename);
      const publicUrl = `${config.localImagePublicPrefix}/${postId}/${asset.filename}`;

      if (existsSync(targetPath)) {
        return { url: publicUrl, reused: true };
      }
      mkdirSync(postDir, { recursive: true });
      writeFileSync(targetPath, asset.buffer);
      return { url: publicUrl, reused: false };
    },
  };
}

async function fetchCandidatePostIds(config, mode) {
  const headers = { 'User-Agent': USER_AGENT };
  const sitemapRes = await fetch(`${config.tistoryOrigin}/sitemap.xml`, { headers });
  if (!sitemapRes.ok) {
    throw new Error(`Failed to fetch sitemap.xml: HTTP ${sitemapRes.status}`);
  }
  const sitemapIds = parseSitemapPostIds(await sitemapRes.text());

  if (mode === 'backfill') {
    return sitemapIds;
  }

  const rssRes = await fetch(`${config.tistoryOrigin}/rss`, { headers });
  const rssIds = rssRes.ok ? parseRssPostIds(await rssRes.text()) : [];
  const merged = new Set([...rssIds, ...sitemapIds.slice(0, Math.max(30, config.incrementalLimit))]);
  return [...merged].sort((a, b) => b - a);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const config = loadConfig(opts.configPath);
  const limit = opts.mode === 'incremental' && opts.limit === null ? config.incrementalLimit : opts.limit;
  const delayMs = opts.delayMs ?? config.delayMs;

  const storage = opts.dryRun
    ? null
    : config.imageStorage === 'r2'
      ? createR2Storage(config)
      : createLocalStorage(config);

  const outputRoot = resolve(REPO_ROOT, config.outputDir);
  const existingIndex = buildExistingIndex(outputRoot);

  let postIds = await fetchCandidatePostIds(config, opts.mode);
  if (opts.fromId !== null) postIds = postIds.filter((id) => id >= opts.fromId);
  if (opts.toId !== null) postIds = postIds.filter((id) => id <= opts.toId);

  const summary = {
    mode: opts.mode,
    dryRun: opts.dryRun,
    imageStorage: config.imageStorage,
    candidates: postIds.length,
    synced: 0,
    skippedExcluded: 0,
    skippedExisting: 0,
    imagesSaved: 0,
    imagesReused: 0,
    failed: [],
    syncedFiles: [],
  };

  for (const postId of postIds) {
    if (limit !== null && summary.synced >= limit) {
      break;
    }

    if (existingIndex.tistoryIds.has(postId)) {
      summary.skippedExisting++;
      continue;
    }

    try {
      const postUrl = `${config.tistoryOrigin}/${postId}`;
      const res = await fetch(postUrl, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) {
        summary.failed.push({ postId, reason: `HTTP ${res.status}` });
        await sleep(delayMs);
        continue;
      }

      const html = await res.text();
      const parsed = parseTistoryPostHtml(html, postId);

      if (isExcludedCategory(parsed.category, config.excludedCategories)) {
        summary.skippedExcluded++;
        console.log(`[skip:excluded] #${postId} (${parsed.category}) ${parsed.title}`);
        await sleep(delayMs);
        continue;
      }

      if (isDuplicateOfExistingPost({ tistoryId: postId, title: parsed.title }, existingIndex)) {
        summary.skippedExisting++;
        console.log(`[skip:duplicate] #${postId} ${parsed.title}`);
        await sleep(delayMs);
        continue;
      }

      if (!parsed.bodyHtml) {
        summary.failed.push({ postId, reason: 'Empty article body' });
        await sleep(delayMs);
        continue;
      }

      const imageMap = new Map();
      if (!opts.dryRun && storage) {
        for (const imgUrl of parsed.imageUrls) {
          try {
            const { url, reused } = await storage.saveImage(postId, imgUrl);
            imageMap.set(imgUrl, url);
            if (reused) summary.imagesReused++;
            else summary.imagesSaved++;
          } catch (imgErr) {
            console.warn(`[warn:image] #${postId} ${imgUrl}: ${imgErr.message}`);
          }
        }
      }

      const categorySlug = mapCategoryToSlug(
        parsed.category,
        config.categoryMap,
        config.defaultCategory,
        {
          strategy: config.categoryStrategy,
          hierarchy: config.categoryHierarchy,
        }
      );
      const filename = buildTistoryFilename(parsed.publishedAt, postId);
      const markdownBody = htmlToMarkdown(parsed.bodyHtml, imageMap);
      const frontmatter = buildFrontmatter(
        {
          title: parsed.title,
          date: parsed.publishedAt,
          category: categorySlug,
          tags: parsed.tags,
          tistoryId: postId,
          sourceUrl: postUrl,
        },
        config.frontmatter
      );

      const categorySubdir = resolveCategorySubdir(categorySlug, config.categoryHierarchy);
      const relTarget = categorySubdir
        ? `${config.outputDir}/${categorySubdir}/${filename}`
        : `${config.outputDir}/${filename}`;
      if (!opts.dryRun) {
        const targetDir = categorySubdir
          ? join(outputRoot, ...categorySubdir.split('/'))
          : outputRoot;
        mkdirSync(targetDir, { recursive: true });
        writeFileSync(join(targetDir, filename), `${frontmatter}\n${markdownBody}`, 'utf8');
      }

      existingIndex.tistoryIds.add(postId);
      existingIndex.normalizedTitles.add(normalizeTitleForDedup(parsed.title));
      summary.synced++;
      summary.syncedFiles.push({
        postId,
        category: parsed.category,
        slug: categorySlug,
        tags: parsed.tags,
        file: relTarget,
        images: parsed.imageUrls.length,
      });
      const tagSuffix = parsed.tags.length > 0 ? `, ${parsed.tags.length} tags` : '';
      console.log(
        `[${opts.dryRun ? 'dry-run' : 'synced'}] #${postId} [${parsed.category || 'uncategorized'} -> ${categorySlug}] ${parsed.title} (${parsed.imageUrls.length} images${tagSuffix})`
      );
    } catch (err) {
      summary.failed.push({ postId, reason: err.message });
      console.error(`[error] #${postId}: ${err.message}`);
    }

    await sleep(delayMs);
  }

  console.log('\n=== Tistory Sync Summary ===');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
