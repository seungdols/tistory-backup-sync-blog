# LLM 활용 & 작업 진행 가이드 (Working with LLMs)

티스토리 글을 깨끗한 **Markdown + Frontmatter** 형태로 Git 저장소에 자산화하는 전 과정을 **AI 코딩 에이전트(Claude Code, Antigravity, Cursor, Codex 등)**와 함께 진행하는 실전 가이드와 향후 확장 아이디어입니다.

---

## 0. LLM과 함께 5단계로 작업 진행하기 (복붙용 프롬프트)

설정을 손으로 일일이 맞추기보다, 레포지토리를 연 상태에서 아래 5단계 프롬프트를 순서대로 실행하면 훨씬 빠르고 안전하게 백필·자동화를 마칠 수 있습니다.

> **보안 수칙**: R2 `Secret Access Key` 등 비밀 키는 절대 채팅창에 붙여넣지 말고, gitignore 처리된 `.env.local` 파일과 GitHub Repository Secrets UI에만 직접 입력하세요.

### Step 1. 내 티스토리 카테고리 분석 & `sync.config.json` 세팅
```text
내 티스토리 주소는 https://내블로그.tistory.com 이야.
sync.config.json의 tistoryOrigin을 내 주소로 설정하고,
카테고리 목록과 글 수를 확인해서 제외할 카테고리(excludedCategories)와
필요한 경우 categoryStrategy / categoryHierarchy / categoryMap을 내 블로그 구조에 맞게 구성해 줘.
```

### Step 2. 드라이런(`--dry-run`)으로 파싱·스킨 호환성 확인
```text
npm run sync:dry-run 을 실행해서 제목, 카테고리, 해시태그(tags), 이미지 개수가 정상 추출되는지 확인해 줘.
내 티스토리 스킨 때문에 본문·카테고리·해시태그가 안 잡히면 scripts/lib/tistory-sync.mjs를 보완하고
tests/sync.test.mjs에 테스트도 추가해 줘.
```

### Step 3. `.env.local` 생성 & 이미지 포함 글 1편 R2 업로드 검증
```text
.env.example 기준으로 .env.local을 만들어 줘. (R2 키 5개는 내가 직접 입력할게.)
입력 끝났다고 하면 이미지가 들어 있는 글 1편만 동기화해서
Cloudflare R2에 WebP로 올라가고 공개 URL이 HTTP 200으로 열리는지 확인해 줘.
```

### Step 4. 소량 파일럿 → 전체 백필 & 빌드·테스트 검증
```text
20편 먼저 백필해서 마크다운과 이미지 URL을 확인하고,
문제없으면 전체 백필(npm run sync:backfill)을 실행해 줘.
끝나면 테스트와 블로그 빌드를 돌려서 깨진 마크다운이나 인코딩 에러가 있으면 같이 수정해 줘.
```

### Step 5. GitHub Actions 자동 PR 실전 테스트
```text
GitHub Secrets와 Actions PR 권한 설정을 마쳤어.
sync-tistory.yml 워크플로우를 limit=5로 수동 실행해서
자동 PR 생성까지 통과하는지 확인하고, 실패하면 로그를 보고 수정해 줘.
```

---

## 1. AI 코딩 에이전트로 내 블로그에 맞게 즉시 커스터마이징

Claude Code, Codex, Antigravity, Cursor 같은 AI 코딩 에이전트 환경에서 이 레포지토리를 열고 자연어로 커스터마이징을 맡길 수 있습니다.

### 활용 프롬프트 예시
- **다른 정적 블로그 포맷으로 변환**
  > "`scripts/lib/tistory-sync.mjs`의 `buildFrontmatter`를 Hugo(또는 Jekyll/Obsidian) 형식에 맞게 수정하고, `description`이나 `slug` 필드도 추가하도록 테스트와 함께 반영해 줘."
- **내 티스토리 카테고리 매핑 자동 생성**
  > "`https://내블로그.tistory.com/`의 카테고리 목록을 확인해서 `sync.config.json`의 `categoryMap`과 `excludedCategories`를 채워 줘."
- **특수 티스토리 스킨 본문 셀렉터 대응**
  > "내 블로그 글(`https://내블로그.tistory.com/123`)의 HTML 구조를 확인해서 본문이 누락되지 않도록 `parseTistoryPostHtml` 셀렉터를 보강해 줘."

---

## 2. GitHub Actions PR 파이프라인에 LLM 후처리 붙이기

`.github/workflows/sync-tistory.yml`에서 마크다운이 생성된 직후(PR 생성 전 단계)에 Gemini API / OpenAI API / Claude API를 호출하는 작은 스크립트를 끼워 넣으면 다음과 같은 자동화가 가능합니다:

1. **SEO 메타데이터 & 3줄 요약 자동 생성**
   - 본문을 LLM에 전달해 `description`(120~150자), 추천 `tags` 3~5개, 글 상단 TL;DR 요약을 Frontmatter에 자동 추가.
2. **한/영 자동 번역 동시 발행 (`KO → EN`)**
   - 한국어 티스토리 글이 동기화될 때 영문 마크다운(`en/` 경로)을 함께 생성해 글로벌 포트폴리오·영문 블로그를 자동으로 운영.
3. **레거시 글 포맷 클린업**
   - 과거 글에서 누락된 코드 블록 언어 태그(` ``` ` → ` ```java `), 깨진 표, 오탈자를 PR diff 형태로 제안받아 사람이 최종 검토 후 머지.

> **권장 운영 원칙**: LLM 후처리 결과는 `master`/`main`에 바로 덮어쓰지 않고 **현재 워크플로우처럼 PR로 올린 뒤 diff를 확인하고 머지**하면 환각(hallucination)이나 원문 왜곡을 안전하게 차단할 수 있습니다.

---

## 3. 내 블로그 아카이브를 개인 지식 베이스(RAG / Knowledge Graph)로 활용

수백 편의 글이 `posts/` 디렉터리에 순수 마크다운으로 축적되면, 별도 크롤링 없이 곧바로 AI의 입력 소스로 활용할 수 있습니다.

- **NotebookLM / 사내·개인 RAG**: 카테고리별 마크다운 파일을 소스로 올려 *"내가 예전에 정리했던 Spring Batch / Ansible 트러블슈팅 사례 요약해 줘"*처럼 질의.
- **Knowledge Graph (Graphify 등) / MCP 연동**: 로컬 마크다운 폴더를 지식 그래프나 파일시스템 MCP 서버에 연결해, AI 코딩 에이전트가 실제 개발 중 과거 내가 해결했던 이슈와 노하우를 바로 참고하도록 구성.
- **회고·포트폴리오 초안 생성**: 연도별/주제별 글을 묶어 연간 회고, 기술 발표 목차, 이력서 경력 기술서 초안을 작성하는 재료로 활용.
