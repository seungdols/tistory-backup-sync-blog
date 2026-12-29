import { describe, expect, it } from 'vitest';
import {
  buildFrontmatter,
  buildTistoryFilename,
  htmlToMarkdown,
  isDuplicateOfExistingPost,
  isExcludedCategory,
  mapCategoryToSlug,
  normalizeConfig,
  parseRssPostIds,
  parseSitemapPostIds,
  parseTistoryPostHtml,
  resolveCategorySubdir,
} from '../scripts/lib/tistory-sync.mjs';

describe('tistory-backup-sync-blog core utilities', () => {
  it('validates and normalizes sync.config.json values', () => {
    const cfg = normalizeConfig({
      tistoryOrigin: 'https://demo.tistory.com/',
      outputDir: 'src/content/blog',
      imageStorage: 'local',
      excludedCategories: ['취미', '잡담'],
      categoryMap: { '프로그래밍 / Java': 'dev/java' },
    });

    expect(cfg.tistoryOrigin).toBe('https://demo.tistory.com');
    expect(cfg.outputDir).toBe('src/content/blog');
    expect(cfg.imageStorage).toBe('local');
    expect(cfg.categoryStrategy).toBe('unicode');
    expect(cfg.categoryHierarchy).toBe('nested');
    expect(cfg.categoryMap).toEqual({ '프로그래밍/java': 'dev/java' });
    expect(cfg.defaultCategory).toBe('blog');
    expect(cfg.imageMaxWidth).toBe(1400);
    expect(cfg.imageQuality).toBe(82);
    expect(cfg.frontmatter).toEqual({
      includeTistoryId: true,
      includeSourceUrl: true,
      includeTags: true,
      draft: false,
    });

    expect(() =>
      normalizeConfig({ tistoryOrigin: 'https://your-blog.tistory.com', imageStorage: 'r2' })
    ).toThrow(/tistoryOrigin/i);

    expect(() =>
      normalizeConfig({ tistoryOrigin: 'https://demo.tistory.com', imageStorage: 'invalid' })
    ).toThrow(/imageStorage/i);

    expect(() =>
      normalizeConfig({ tistoryOrigin: 'https://demo.tistory.com', categoryStrategy: 'invalid' })
    ).toThrow(/categoryStrategy/i);

    expect(() =>
      normalizeConfig({ tistoryOrigin: 'https://demo.tistory.com', categoryHierarchy: 'invalid' })
    ).toThrow(/categoryHierarchy/i);

    expect(() =>
      normalizeConfig({
        tistoryOrigin: 'https://demo.tistory.com',
        categoryMap: { 개발: '../escape' },
      })
    ).toThrow(/path traversal/i);
  });

  it('excludes configured categories including nested subcategories, spacing, and NFD/NFC Korean', () => {
    const excluded = ['취미', '다른 이들의 이야기'];
    expect(isExcludedCategory('취미', excluded)).toBe(true);
    expect(isExcludedCategory('취미/영화', excluded)).toBe(true);
    expect(isExcludedCategory('취미 / 영화', excluded)).toBe(true);
    expect(isExcludedCategory('취미'.normalize('NFD') + '/영화', excluded)).toBe(true);
    expect(isExcludedCategory('다른 이들의 이야기/인터뷰', excluded)).toBe(true);
    expect(isExcludedCategory('프로그래밍/Java', excluded)).toBe(false);
    expect(isExcludedCategory('', excluded)).toBe(false);
  });

  it('maps Tistory categories generically across unicode/ascii/map-only strategies and nested/leaf/none hierarchies', () => {
    // 1) Zero-config default: unicode + nested preserves Korean & English hierarchy
    expect(mapCategoryToSlug('개발/백엔드', {}, 'blog')).toBe('개발/백엔드');
    expect(mapCategoryToSlug('프로그래밍 / Java', {}, 'blog')).toBe('프로그래밍/java');
    expect(mapCategoryToSlug('책 리뷰', {}, 'blog')).toBe('책-리뷰');
    expect(mapCategoryToSlug('', {}, 'blog')).toBe('blog');

    // 2) unicode + leaf: single-level folder using leaf segment
    expect(mapCategoryToSlug('개발/백엔드', {}, 'blog', { strategy: 'unicode', hierarchy: 'leaf' })).toBe('백엔드');
    expect(mapCategoryToSlug('DevOps/Kubernetes', {}, 'blog', { strategy: 'unicode', hierarchy: 'leaf' })).toBe('kubernetes');

    // 3) ascii strategy: ASCII-only slugs with defaultCategory fallback for non-ASCII
    expect(mapCategoryToSlug('DevOps/Kubernetes', {}, 'blog', { strategy: 'ascii', hierarchy: 'nested' })).toBe('devops/kubernetes');
    expect(mapCategoryToSlug('DevOps/Kubernetes', {}, 'blog', { strategy: 'ascii', hierarchy: 'leaf' })).toBe('kubernetes');
    expect(mapCategoryToSlug('프로그래밍/Java', {}, 'blog', { strategy: 'ascii', hierarchy: 'nested' })).toBe('java');
    expect(mapCategoryToSlug('일상 메모', {}, 'blog', { strategy: 'ascii', hierarchy: 'nested' })).toBe('blog');

    // 4) map-only strategy: only explicitly mapped categories pass through
    const map = {
      '프로그래밍/Java': 'java',
      '프로그래밍/Java/Spring': 'spring',
      Spring: 'spring',
      '책 리뷰': 'book',
    };
    expect(mapCategoryToSlug('프로그래밍/Java', map, 'blog', { strategy: 'map-only' })).toBe('java');
    expect(mapCategoryToSlug('프로그래밍/Java/Spring/Batch', map, 'blog', { strategy: 'map-only' })).toBe('spring');
    expect(mapCategoryToSlug('Spring/Spring Batch', map, 'blog', { strategy: 'map-only' })).toBe('spring');
    expect(mapCategoryToSlug('책 리뷰'.normalize('NFD'), map, 'blog', { strategy: 'map-only' })).toBe('book');
    expect(mapCategoryToSlug('DevOps/Kubernetes', map, 'blog', { strategy: 'map-only' })).toBe('blog');

    // 5) hierarchy: none omits subdirectory while preserving frontmatter category slug
    expect(mapCategoryToSlug('개발/백엔드', {}, 'blog', { strategy: 'unicode', hierarchy: 'none' })).toBe('개발/백엔드');
    expect(resolveCategorySubdir('개발/백엔드', 'none')).toBe('');
    expect(resolveCategorySubdir('개발/백엔드', 'nested')).toBe('개발/백엔드');
  });

  it('parses Tistory HTML metadata, category, hashtags, images, and strips ads/widgets', () => {
    const html = `<!doctype html>
    <html>
      <head>
        <meta property="og:title" content="테스트 글: 마크다운 변환" />
        <meta property="article:published_time" content="2026-12-20T10:00:00+09:00" />
      </head>
      <body>
        <script>
          window.T.entryInfo = {"entryId":42,"isAuthor":false,"categoryId":1,"categoryLabel":"프로그래밍/Java"};
        </script>
        <div class="contents_style">
          <h1>테스트 글: 마크다운 변환</h1>
          <p>본문 내용입니다.</p>
          <figure><img src="//blog.kakaocdn.net/dn/sample/img.png" alt="예시" /></figure>
          <pre><code class="language-ts">const x: number = 1;</code></pre>
          <div class="container_postbtn">공감</div>
          <div class="another_category">관련글</div>
          <div class="revenue_unit_wrap">광고</div>
        </div>
        <div class="area_tag">
          <a href="/tag/Java" rel="tag">#Java</a>,
          <a href="/tag/Spring%20Boot" rel="tag">Spring Boot</a>,
          <a href="/tag/java" rel="tag">java</a>
        </div>
        <aside>
          <div class="tagbox">
            <a href="/tag/사이드바태그" rel="tag">사이드바태그</a>
          </div>
        </aside>
      </body>
    </html>`;

    const parsed = parseTistoryPostHtml(html, 42);
    expect(parsed.title).toBe('테스트 글: 마크다운 변환');
    expect(parsed.category).toBe('프로그래밍/Java');
    expect(parsed.tags).toEqual(['Java', 'Spring Boot']);
    expect(parsed.publishedAt.toISOString()).toBe('2026-12-20T01:00:00.000Z');
    expect(parsed.imageUrls).toEqual(['https://blog.kakaocdn.net/dn/sample/img.png']);
    expect(parsed.bodyHtml).not.toContain('공감');
    expect(parsed.bodyHtml).not.toContain('관련글');
    expect(parsed.bodyHtml).not.toContain('광고');
    expect(parsed.bodyHtml).not.toContain('<h1>');
  });

  it('extracts category and hashtags via fallback selectors (meta tags, container links, JSON-LD)', () => {
    const htmlWithMeta = `<!doctype html>
    <html>
      <head>
        <meta property="og:title" content="메타 폴백 테스트" />
        <meta property="article:section" content="개발/백엔드" />
        <meta property="article:tag" content="Node.js" />
        <meta property="article:tag" content="#티스토리, 백업" />
      </head>
      <body>
        <div class="contents_style"><p>내용</p></div>
      </body>
    </html>`;
    const parsedMeta = parseTistoryPostHtml(htmlWithMeta, 7);
    expect(parsedMeta.category).toBe('개발/백엔드');
    expect(parsedMeta.tags).toEqual(['Node.js', '티스토리', '백업']);

    const htmlWithContainer = `<!doctype html>
    <html>
      <head>
        <meta property="og:title" content="컨테이너 폴백 테스트" />
      </head>
      <body>
        <div class="contents_style"><p>내용</p></div>
        <div class="tag_label">
          <a href="/tag/Kotlin">#Kotlin</a>
          <a href="/tag/Spring">Spring,</a>
        </div>
        <aside class="sidebar">
          <div class="tags"><a href="/tag/무시할태그">무시할태그</a></div>
        </aside>
      </body>
    </html>`;
    const parsedContainer = parseTistoryPostHtml(htmlWithContainer, 9);
    expect(parsedContainer.tags).toEqual(['Kotlin', 'Spring']);

    const htmlWithJsonLd = `<!doctype html>
    <html>
      <head>
        <meta property="og:title" content="JSON-LD 폴백 테스트" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"BlogPosting","keywords":["Astro","Cloudflare R2"]}
        </script>
      </head>
      <body>
        <div class="contents_style"><p>내용</p></div>
      </body>
    </html>`;
    const parsedLd = parseTistoryPostHtml(htmlWithJsonLd, 8);
    expect(parsedLd.tags).toEqual(['Astro', 'Cloudflare R2']);
  });

  it('converts HTML to GFM Markdown, rewrites images, and escapes malformed legacy EUC-KR URIs', () => {
    const bodyHtml = `
      <h2>섹션</h2>
      <p><img src="https://blog.kakaocdn.net/dn/sample/img.png" alt="다이어그램" /></p>
      <p><img src="https://legacy.example.com/%C0%CC%B9%CC%C1%F6.jpg" alt="old" /></p>
      <pre><code class="language-bash">npm run sync</code></pre>
    `;
    const imageMap = new Map([
      ['https://blog.kakaocdn.net/dn/sample/img.png', 'https://pub-demo.r2.dev/blog/tistory/42/abc.webp'],
    ]);

    const md = htmlToMarkdown(bodyHtml, imageMap);
    expect(md).toContain('## 섹션');
    expect(md).toContain('![다이어그램](https://pub-demo.r2.dev/blog/tistory/42/abc.webp)');
    expect(md).toContain('```bash\nnpm run sync\n```');

    const legacyUrl = md.match(/!\[old\]\(([^)]+)\)/)?.[1];
    expect(legacyUrl).toBeDefined();
    expect(() => decodeURI(legacyUrl)).not.toThrow();
  });

  it('builds safe YAML frontmatter, deterministic filename, and deduplicates posts', () => {
    const date = new Date('2026-12-20T01:00:00.000Z');
    expect(buildTistoryFilename(date, 42)).toBe('2026-12-20-tistory-42.md');

    const fm = buildFrontmatter(
      {
        title: 'Title with: "quotes"',
        date,
        category: '개발/백엔드',
        tags: ['Java', 'Spring Boot', '2026'],
        tistoryId: 42,
        sourceUrl: 'https://demo.tistory.com/42',
      },
      { includeTistoryId: true, includeSourceUrl: true, includeTags: true, draft: false }
    );
    expect(fm).toContain('title: "Title with: \\"quotes\\""');
    expect(fm).toContain('category: 개발/백엔드');
    expect(fm).toContain('tags:\n  - Java\n  - "Spring Boot"\n  - "2026"');
    expect(fm).toContain('tistoryId: 42');
    expect(fm).toContain('sourceUrl: https://demo.tistory.com/42');
    expect(fm).toContain('draft: false');

    const fmNoTags = buildFrontmatter(
      {
        title: 'No Tags',
        date,
        category: 'C# / .NET',
        tags: ['ignored'],
        tistoryId: 43,
        sourceUrl: 'https://demo.tistory.com/43',
      },
      { includeTistoryId: false, includeSourceUrl: false, includeTags: false, draft: true }
    );
    expect(fmNoTags).toContain('category: "C# / .NET"');
    expect(fmNoTags).not.toContain('tags:');
    expect(fmNoTags).not.toContain('tistoryId:');
    expect(fmNoTags).not.toContain('sourceUrl:');
    expect(fmNoTags).toContain('draft: true');

    const existing = {
      tistoryIds: new Set([42]),
      normalizedTitles: new Set(['기존글제목']),
    };
    expect(isDuplicateOfExistingPost({ tistoryId: 42, title: '다른 제목' }, existing)).toBe(true);
    expect(isDuplicateOfExistingPost({ tistoryId: 99, title: '⚡ 기존 글 제목!' }, existing)).toBe(true);
    expect(isDuplicateOfExistingPost({ tistoryId: 100, title: '새로운 글' }, existing)).toBe(false);
  });

  it('parses unique descending post IDs from any Tistory sitemap or RSS XML', () => {
    const sitemap = `
      <urlset>
        <url><loc>https://demo.tistory.com/12</loc></url>
        <url><loc>https://demo.tistory.com/45</loc></url>
        <url><loc>https://demo.tistory.com/category/java</loc></url>
        <url><loc>https://demo.tistory.com/45</loc></url>
      </urlset>
    `;
    expect(parseSitemapPostIds(sitemap)).toEqual([45, 12]);

    const rss = `
      <rss><channel>
        <item><link>https://demo.tistory.com/45</link></item>
        <item><link>https://demo.tistory.com/44</link></item>
      </channel></rss>
    `;
    expect(parseRssPostIds(rss)).toEqual([45, 44]);
  });
});
