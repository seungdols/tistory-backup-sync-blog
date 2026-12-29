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
} from '../scripts/lib/tistory-sync.mjs';

describe('tistory-backup-sync-blog core utilities', () => {
  it('validates and normalizes sync.config.json values', () => {
    const cfg = normalizeConfig({
      tistoryOrigin: 'https://demo.tistory.com/',
      outputDir: 'src/content/blog',
      imageStorage: 'local',
      excludedCategories: ['취미', '잡담'],
      categoryMap: { '프로그래밍/Java': 'java' },
    });

    expect(cfg.tistoryOrigin).toBe('https://demo.tistory.com');
    expect(cfg.outputDir).toBe('src/content/blog');
    expect(cfg.imageStorage).toBe('local');
    expect(cfg.defaultCategory).toBe('blog');
    expect(cfg.imageMaxWidth).toBe(1400);
    expect(cfg.imageQuality).toBe(82);

    expect(() =>
      normalizeConfig({ tistoryOrigin: 'https://your-blog.tistory.com', imageStorage: 'r2' })
    ).toThrow(/tistoryOrigin/i);

    expect(() =>
      normalizeConfig({ tistoryOrigin: 'https://demo.tistory.com', imageStorage: 'invalid' })
    ).toThrow(/imageStorage/i);
  });

  it('excludes configured categories including nested subcategories', () => {
    const excluded = ['취미', '다른 이들의 이야기'];
    expect(isExcludedCategory('취미', excluded)).toBe(true);
    expect(isExcludedCategory('취미/영화', excluded)).toBe(true);
    expect(isExcludedCategory('다른 이들의 이야기/인터뷰', excluded)).toBe(true);
    expect(isExcludedCategory('프로그래밍/Java', excluded)).toBe(false);
    expect(isExcludedCategory('', excluded)).toBe(false);
  });

  it('maps Tistory categories via user categoryMap, parent fallback, ASCII slug, or defaultCategory', () => {
    const map = {
      '프로그래밍/Java': 'java',
      Spring: 'spring',
      '책 리뷰': 'book',
    };
    expect(mapCategoryToSlug('프로그래밍/Java', map, 'blog')).toBe('java');
    expect(mapCategoryToSlug('Spring/Spring Batch', map, 'blog')).toBe('spring');
    expect(mapCategoryToSlug('책 리뷰', map, 'blog')).toBe('book');
    expect(mapCategoryToSlug('DevOps/Kubernetes', map, 'blog')).toBe('kubernetes');
    expect(mapCategoryToSlug('일상 메모', map, 'blog')).toBe('blog');
    expect(mapCategoryToSlug('', map, 'blog')).toBe('blog');
  });

  it('parses Tistory HTML metadata, window.T.entryInfo category, images, and strips ads/widgets', () => {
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
      </body>
    </html>`;

    const parsed = parseTistoryPostHtml(html, 42);
    expect(parsed.title).toBe('테스트 글: 마크다운 변환');
    expect(parsed.category).toBe('프로그래밍/Java');
    expect(parsed.publishedAt.toISOString()).toBe('2026-12-20T01:00:00.000Z');
    expect(parsed.imageUrls).toEqual(['https://blog.kakaocdn.net/dn/sample/img.png']);
    expect(parsed.bodyHtml).not.toContain('공감');
    expect(parsed.bodyHtml).not.toContain('관련글');
    expect(parsed.bodyHtml).not.toContain('광고');
    expect(parsed.bodyHtml).not.toContain('<h1>');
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
        category: 'java',
        tistoryId: 42,
        sourceUrl: 'https://demo.tistory.com/42',
      },
      { includeTistoryId: true, includeSourceUrl: true, draft: false }
    );
    expect(fm).toContain('title: "Title with: \\"quotes\\""');
    expect(fm).toContain('tistoryId: 42');
    expect(fm).toContain('sourceUrl: https://demo.tistory.com/42');
    expect(fm).toContain('draft: false');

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
