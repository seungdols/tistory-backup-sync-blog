# GitHub Actions & Secrets 설정 가이드

매일 자동으로 티스토리 새 글을 감지해 **Markdown 변환 + 이미지 백업 + Pull Request 자동 생성**까지 실행하는 GitHub Actions 설정 방법입니다.

---

## 1단계: Repository Secrets 등록 (`imageStorage: "r2"` 사용 시)

내 GitHub 레포지토리에서 **`Settings → Secrets and variables → Actions → Secrets 탭 → New repository secret`**으로 이동해 아래 5개를 등록합니다.

| Secret Name | 설명 | 예시 |
|---|---|---|
| `R2_ACCOUNT_ID` | Cloudflare Account ID | `a1b2c3d4e5f6...` |
| `R2_ACCESS_KEY_ID` | R2 API Token의 Access Key ID | `9f8e7d6c...` |
| `R2_SECRET_ACCESS_KEY` | R2 API Token의 Secret Access Key | `0123abcd...` |
| `R2_BUCKET` | 생성한 R2 버킷 이름 | `my-blog-assets` |
| `R2_PUBLIC_BASE_URL` | R2 공용 접근 URL (끝 `/` 제외) | `https://pub-xxxx.r2.dev` |

> **선택 (Variables 탭)**: `sync.config.json` 대신 환경 변수로 티스토리 주소를 관리하고 싶다면 **Variables 탭**에 `TISTORY_ORIGIN` (`https://your-blog.tistory.com`)을 추가할 수 있습니다.
>
> **`imageStorage: "local"` 모드**를 쓰는 경우에는 위 R2 Secret 5개를 등록하지 않아도 됩니다.

---

## 2단계: GitHub Actions PR 생성 권한 활성화 (필수)

기본 설정에서는 Actions가 Pull Request를 만들 수 없으므로 아래 권한을 켜야 합니다.

1. 레포지토리 **`Settings → Actions → General`** 이동
2. 하단 **Workflow permissions** 섹션에서:
   - **Read and write permissions** 선택
   - **Allow GitHub Actions to create and approve pull requests** 체크
3. **Save** 클릭

---

## 3단계: 수동 실행으로 동작 테스트 (`workflow_dispatch`)

1. 레포지토리 상단 **Actions** 탭 → 좌측 **`Sync Tistory Posts (PR)`** 선택
2. 우측 **Run workflow** 버튼 클릭:
   - `mode`: `incremental` (최신 글 확인) 또는 `backfill` (전체 백필)
   - `limit`: `5` (처음 테스트는 5편 권장, 전체는 `all`)
   - `dry_run`: `true`로 먼저 돌리면 업로드/PR 없이 파싱 결과만 로그로 확인 가능
3. 정상 확인 후 `dry_run: false`로 실행하면 `sync/tistory-posts` 브랜치로 **PR이 자동 생성**됩니다.

---

## 4단계: 매일 자동 동기화 스케줄 변경

`.github/workflows/sync-tistory.yml`의 `cron` 표현식으로 실행 주기를 조절할 수 있습니다:

```yaml
on:
  schedule:
    # 매일 한국 시간(KST) 새벽 2시 (UTC 17:00)
    - cron: '0 17 * * *'
```

- 새 글이 없으면 PR을 만들지 않고 조용히 종료됩니다.
- 이미 열려 있는 `sync/tistory-posts` PR이 있으면 새 커밋으로 자동 업데이트됩니다.
- **기존 내 블로그 레포에 붙인 경우**: `.github/workflows/sync-tistory.yml`의 `Run tests before opening PR` 단계를 `npm run check && npm run build && npm test`처럼 본인 블로그 빌드 검증 명령으로 바꾸면, 깨진 마크다운이 머지되는 것을 사전에 막을 수 있습니다.

---

## Private 레포지토리 사용 시 참고
- Public 레포: GitHub Actions 무제한 무료
- Private 레포: GitHub Free 기준 **월 2,000분 무료** (매일 1회 동기화 시 월 약 30~40분 소요)
- 초기 수백 편 전체 백필은 로컬(`.env.local` + `npm run sync:backfill`)에서 한 번 실행하고, 이후 신규 글만 GitHub Actions로 자동화하는 방식을 권장합니다.
