# tistory-backup-sync-blog

티스토리(Tistory) 블로그 글을 **Markdown(GFM)으로 자동 백업·동기화**하고, 본문 이미지를 **WebP로 압축해 Cloudflare R2(또는 로컬 폴더)에 영구 자산화**한 뒤, **GitHub Actions로 매일 자동 PR을 생성**해 주는 오픈소스 스타터 키트입니다.

> 티스토리 에디터의 편한 글쓰기·사진 업로드 경험은 그대로 유지하면서, 서비스 정책 변경·CDN 핫링크 차단·이미지 만료 걱정 없이 **내 Git 저장소와 정적 블로그(Astro, Next.js, Hugo, Jekyll, Obsidian 등)로 콘텐츠를 영구 백업·연동**할 수 있습니다.

---

## 주요 기능

- **전체 백필 & 일일 증분 동기화**: `/sitemap.xml` 기반 과거 전체 글 백필(`--mode backfill`) + `/rss`·상위 사이트맵 기반 신규 글 증분 감지(`--mode incremental`)
- **이미지 영구 자산화 (듀얼 스토리지)**:
  - **`r2` 모드 (추천)**: 티스토리 이미지를 `Referer` 헤더로 다운로드 → `sharp`로 WebP 리사이징 압축(GIF/SVG 원본 유지) → **Cloudflare R2** 업로드(`HeadObject` 멱등 스킵) → 마크다운 URL 자동 치환
  - **`local` 모드**: 외부 클라우드 설정 없이 레포 내 로컬 폴더(`assets/images/{postId}/`)에 WebP 저장
- **범용 카테고리 자동 매핑 & 해시태그 추출**: `window.T.entryInfo.categoryLabel`(+ `article:section` 폴백)과 본문 해시태그(`tags`)를 자동 추출합니다. 별도 `categoryMap`을 작성하지 않아도 한글·유니코드 카테고리명과 상위/하위 계층이 그대로 폴더로 보존되며, `categoryStrategy`(`unicode`/`ascii`/`map-only`), `categoryHierarchy`(`nested`/`leaf`/`none`), `categoryMap`, `excludedCategories`로 어떤 블로그 구조에도 맞출 수 있습니다.
- **중복 방지(멱등성)**: `tistoryId`와 정규화된 제목으로 기존 글·기동기화 글을 자동 스킵
- **깨끗한 GFM 마크다운 변환**: 티스토리 공감 버튼·관련 글·광고 스크립트 제거, 언어 지정 코드블록(` ```java `, ` ```bash ` 등) 보존, 옛 EUC-KR 퍼센트 인코딩 이미지 URL 안전 이스케이프
- **GitHub Actions 자동 PR**: 매일 KST 02:00 자동 실행 + 수동 실행(`workflow_dispatch`) 지원, 새 글 감지 시 자동 PR 생성/업데이트

---

## 동작 흐름

```mermaid
flowchart LR
  T["Tistory Blog<br/>(/rss & /sitemap.xml)"] --> S["scripts/sync-tistory.mjs<br/>HTML 파싱 · 제외 카테고리 필터"]
  S --> IMG{"imageStorage"}
  IMG -- "r2 (추천)" --> R2["Cloudflare R2<br/>WebP 압축 · 영구 CDN"]
  IMG -- "local" --> LOC["Local Folder<br/>assets/images/"]
  R2 --> MD["Markdown + Frontmatter<br/>{outputDir}/{category}/*.md"]
  LOC --> MD
  MD --> PR["GitHub Actions<br/>테스트 검증 후 자동 PR 생성"]
```

---

## 빠른 시작: 2가지 사용 방법

### 방법 1 — Fork해서 독립 백업/동기화 레포로 바로 쓰기 (가장 쉬움)

별도 블로그 레포가 아직 없거나, 티스토리 전체 글을 먼저 내 GitHub에 자동 백업해 두고 싶을 때 추천합니다.

1. 이 레포지토리 우측 상단 **Fork** 클릭 → 본인 계정으로 복사 (비공개 백업이 필요하면 새 Private 레포를 만들어 `git clone` 후 push)
2. [`sync.config.json`](./sync.config.json)에서 **`tistoryOrigin`**만 본인 블로그 주소로 수정 후 커밋합니다 (카테고리는 기본 설정으로도 한글/계층 그대로 자동 분류되며, 필요 시 `excludedCategories`·`categoryMap`을 추가할 수 있습니다):
   ```json
   {
     "tistoryOrigin": "https://내블로그.tistory.com",
     "outputDir": "posts",
     "imageStorage": "r2"
   }
   ```
3. **이미지 저장소 설정**:
   - **Cloudflare R2 사용 시**: [Cloudflare R2 연동 가이드](./docs/cloudflare-r2-guide.md) → [GitHub Actions Secrets 가이드](./docs/github-actions-guide.md) 순서대로 5개 Secret 등록 + PR 권한 활성화
   - **로컬 저장 사용 시**: `sync.config.json`의 `"imageStorage"`를 `"local"`로 변경 후 PR 권한만 활성화
4. **초기 전체 백필 실행** (권장: 글이 많다면 로컬에서 1회 실행):
   ```bash
   git clone https://github.com/<본인계정>/tistory-backup-sync-blog.git
   cd tistory-backup-sync-blog
   npm install
   cp .env.example .env.local   # R2 모드인 경우 .env.local에 키 5개 기입

   # 1) 드라이런으로 파싱·카테고리 필터 확인 (업로드/파일 생성 없음)
   npm run sync:dry-run

   # 2) 소량 10편 먼저 테스트
   npm run sync:backfill -- --limit 10

   # 3) 나머지 전체 백필 후 커밋 & 푸시
   npm run sync:backfill
   git add posts/ assets/
   git commit -m "chore: initial Tistory backup"
   git push
   ```
5. 이후에는 매일 새벽 2시(KST)마다 GitHub Actions가 새 글을 감지해 자동으로 PR을 열어줍니다.

---

### 방법 2 — 다운로드해서 기존 내 블로그 레포(Astro·Next.js·Hugo 등)에 붙이기

이미 운영 중인 개인 블로그 레포지토리(예: Astro Content Collections `src/content/blog/`)에 티스토리 글을 자동 동기화하고 싶을 때 추천합니다.

1. 이 레포지토리를 ZIP 다운로드하거나 클론한 뒤, 아래 파일들만 본인 블로그 레포에 복사합니다:
   - `scripts/sync-tistory.mjs`
   - `scripts/lib/tistory-sync.mjs`
   - `sync.config.json`
   - `.github/workflows/sync-tistory.yml`
   - `.env.example` (선택)
2. 본인 블로그 레포에 필요한 패키지를 설치합니다:
   ```bash
   npm install -D @aws-sdk/client-s3 cheerio sharp turndown turndown-plugin-gfm
   ```
   *(로컬 이미지 모드만 쓰더라도 스크립트 import를 위해 패키지 설치가 필요합니다.)*
3. 본인 블로그 레포의 `package.json`에 스크립트를 추가합니다:
   ```json
   {
     "scripts": {
       "sync:tistory": "node scripts/sync-tistory.mjs",
       "sync:tistory:backfill": "node scripts/sync-tistory.mjs --mode backfill"
     }
   }
   ```
4. `sync.config.json`의 `outputDir`을 본인 블로그 콘텐츠 폴더에 맞게 수정합니다:
   - **Astro**: `"outputDir": "src/content/blog"` (로컬 이미지 사용 시 `"localImageDir": "public/blog-images"`, `"localImagePublicPrefix": "/blog-images"`)
   - **Hugo**: `"outputDir": "content/posts"`
   - **Next.js / Docusaurus**: `"outputDir": "content/blog"` 또는 `"blog"`
5. [Cloudflare R2 연동 가이드](./docs/cloudflare-r2-guide.md)와 [GitHub Actions 설정 가이드](./docs/github-actions-guide.md)에 따라 Secrets와 PR 권한을 설정합니다.
6. *(권장)* `.github/workflows/sync-tistory.yml`의 테스트 단계를 `npm run build && npm test` 등 본인 블로그 검증 명령으로 맞춰두면 PR 생성 전 빌드 안전성까지 자동 검증됩니다.

---

## `sync.config.json` 설정 레퍼런스

| 필드 | 기본값 | 설명 |
|---|---|---|
| `tistoryOrigin` | *(필수)* | 본인 티스토리 주소 (예: `https://myblog.tistory.com`) |
| `outputDir` | `"posts"` | 마크다운 파일이 저장될 디렉터리 |
| `imageStorage` | `"r2"` | `"r2"` (Cloudflare R2 업로드) 또는 `"local"` (로컬 폴더 저장) |
| `localImageDir` | `"assets/images"` | `imageStorage: "local"`일 때 이미지 저장 경로 |
| `localImagePublicPrefix` | `"/assets/images"` | `local` 모드에서 마크다운에 기록할 이미지 URL 접두사 |
| `r2KeyPrefix` | `"blog/tistory"` | R2 버킷 내부 키 접두사 (`{prefix}/{postId}/{hash}.webp`) |
| `excludedCategories` | `[]` | 동기화에서 제외할 카테고리 목록 (하위 카테고리 자동 포함) |
| `categoryStrategy` | `"unicode"` | `categoryMap`에 없는 카테고리 처리 방식: `"unicode"`(한글·영문 유지), `"ascii"`(영문 슬러그만 허용), `"map-only"`(`categoryMap` 외 전부 `defaultCategory`) |
| `categoryHierarchy` | `"nested"` | 상위/하위 카테고리 폴더 구조: `"nested"`(`개발/백엔드`), `"leaf"`(하위 1단계 `백엔드`), `"none"`(하위 폴더 없이 `outputDir/`에 평탄 저장) |
| `categoryMap` | `{}` | 특정 티스토리 카테고리명 → 원하는 폴더/슬러그 오버라이드 테이블 (정확 일치 → 상위 카테고리 순으로 우선 적용) |
| `defaultCategory` | `"blog"` | 미분류 글 또는 매핑/슬러그 생성 불가 시 기본 카테고리 |
| `incrementalLimit` | `25` | 증분 모드 1회 실행 시 최대 동기화 글 수 |
| `delayMs` | `250` | 요청 간 대기 시간(ms) |
| `imageMaxWidth` | `1400` | WebP 리사이징 최대 가로 폭(px, 원본보다 작으면 확대 안 함) |
| `imageQuality` | `82` | WebP 압축 품질 (1~100) |
| `frontmatter` | `{ includeTistoryId: true, includeSourceUrl: true, includeTags: true, draft: false }` | 생성할 YAML Frontmatter 옵션 (`includeTags`: 본문 해시태그 자동 기록) |

### 카테고리 매핑 커스터마이징 예시

기본값(`categoryStrategy: "unicode"`, `categoryHierarchy: "nested"`, `categoryMap: {}`)은 **별도 매핑 없이도** 티스토리의 한글·영문 카테고리 계층(`개발/백엔드` → `posts/개발/백엔드/`, `책 리뷰` → `posts/책-리뷰/`)을 그대로 백업합니다.

- **영문 슬러그만 필요한 정적 블로그(Astro/Hugo 등)**:
  ```json
  {
    "excludedCategories": ["취미", "잡담"],
    "categoryStrategy": "ascii",
    "categoryHierarchy": "leaf",
    "categoryMap": {
      "프로그래밍/Java": "java",
      "Spring": "spring",
      "인프라": "infra",
      "책 리뷰": "book"
    },
    "defaultCategory": "blog"
  }
  ```
- **하위 폴더 없이 `posts/*.md`로 모아두고 Frontmatter `category`·`tags`로만 관리(Obsidian 등)**:
  ```json
  {
    "categoryStrategy": "unicode",
    "categoryHierarchy": "none"
  }
  ```
- **허용된 카테고리만 분류하고 나머지는 모두 `defaultCategory`로 통일**:
  ```json
  {
    "categoryStrategy": "map-only",
    "categoryMap": {
      "개발": "dev",
      "회고": "retrospective"
    },
    "defaultCategory": "etc"
  }
  ```

---

## CLI 옵션

```bash
# 최신 글 증분 동기화 (기본)
npm run sync

# 파싱 결과만 미리보기 (파일 생성·R2 업로드 안 함)
npm run sync:dry-run

# 전체 백필 (sitemap.xml 전체 스캔)
npm run sync:backfill

# 특정 글 번호 구간 / 개수 / 요청 간격 / 커스텀 설정 파일 지정
node scripts/sync-tistory.mjs --mode backfill --from 500 --to 600 --limit 20 --delay-ms 150
node scripts/sync-tistory.mjs --config ./my-sync.config.json --dry-run
```

---

## 상세 문서

- ☁️ [Cloudflare R2 연동 가이드](./docs/cloudflare-r2-guide.md)
- ⚙️ [GitHub Actions & Secrets 설정 가이드](./docs/github-actions-guide.md)
- 🤖 [LLM 활용 확장 가이드](./docs/llm-extension-guide.md) — AI 코딩 에이전트 커스터마이징, 자동 번역/SEO/요약, 개인 RAG 활용법
- 🔒 [보안 정책 (SECURITY.md)](./SECURITY.md)

---

## 개발 및 테스트

```bash
npm install
npm test
```

## 라이선스

[MIT License](./LICENSE) — 개인·상업 프로젝트 모두 자유롭게 포크하고 수정해 사용하실 수 있습니다.
