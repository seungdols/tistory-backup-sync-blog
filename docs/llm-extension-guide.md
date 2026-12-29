# LLM 활용 확장 가이드 (Future with LLMs)

티스토리 글을 깨끗한 **Markdown + Frontmatter** 형태로 Git 저장소에 자산화해 두면, 단순 백업을 넘어 **LLM 및 AI 코딩 에이전트와 결합한 다양한 자동화**가 가능해집니다.

---

## 1. AI 코딩 에이전트로 내 블로그에 맞게 즉시 커스터마이징

Claude Code, Codex, Antigravity, Cursor 같은 AI 코딩 에이전트 환경에서 이 레포지토리를 열고 자연어로 커스터마이징을 맡길 수 있습니다.

### 활용 프롬프트 예시
- **다른 정적 블로그 포맷으로 변환**
  > "`scripts/lib/tistory-sync.mjs`의 `buildFrontmatter`를 Hugo(또는 Jekyll/Obsidian) 형식에 맞게 수정하고, `tags` 배열도 티스토리 해시태그에서 추출하도록 테스트와 함께 반영해 줘."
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
