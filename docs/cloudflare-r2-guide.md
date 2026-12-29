# Cloudflare R2 연동 가이드

티스토리 블로그의 본문 이미지를 **WebP로 압축해 Cloudflare R2에 영구 저장**하기 위한 최초 1회 설정 가이드입니다.  
Cloudflare R2는 **매월 10GB 저장 무료 + 트래픽 비용(Egress) \$0** 정책을 제공해, 수백~수천 편의 블로그 이미지를 보관·서빙하는 데 매우 유리합니다.

> **참고**: R2 최초 활성화 시 Cloudflare 계정에 결제 카드 등록이 1회 필요합니다(무료 한도 내 과금 없음). 카드 등록 없이 쓰고 싶다면 `sync.config.json`에서 `"imageStorage": "local"`로 변경하면 별도 클라우드 없이 레포/로컬 폴더에 WebP로 저장할 수 있습니다.

---

## 1단계: R2 버킷 생성 (`R2_BUCKET`)

1. [Cloudflare Dashboard](https://dash.cloudflare.com/) 로그인 후 좌측 메뉴에서 **R2 Object Storage** 선택
2. **Create bucket** 클릭
3. **Bucket name** 입력 (예: `my-blog-assets`) — 이 값이 `R2_BUCKET`이 됩니다.
4. **Location**: `Automatic` 또는 `Asia-Pacific (APAC)` 선택 후 **Create bucket**

---

## 2단계: Public URL 활성화 (`R2_PUBLIC_BASE_URL`)

생성한 버킷을 클릭 → 상단 **Settings** 탭 → **Public Access** 섹션에서 아래 둘 중 하나를 선택합니다.

### 방법 A — 기본 `r2.dev` 공용 주소 사용 (가장 빠름)
1. **Public Development URL** 항목에서 **Enable / Allow Access** 클릭
2. 생성된 `https://pub-xxxxxxxxxxxxxxxx.r2.dev` 주소 복사

### 방법 B — 커스텀 도메인 연결 (선택, Cloudflare DNS 사용 시)
1. **Custom Domains** → **Connect Domain** 클릭
2. 예: `assets.yourdomain.com` 입력 후 연결 완료

> 복사한 주소의 **끝 슬래시(`/`)를 제외한 값**이 `R2_PUBLIC_BASE_URL`입니다.  
> 예: `https://pub-xxxxxxxxxxxxxxxx.r2.dev`

---

## 3단계: R2 API 토큰 발급 (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`)

1. R2 Overview 화면 우측 → **Manage R2 API Tokens** 클릭
2. **Create API token** 클릭
3. 권한 설정:
   - **Token name**: `tistory-backup-sync`
   - **Permissions**: **Object Read & Write**
   - **Specify bucket(s)**: **Apply to specific buckets only** → 1단계에서 만든 버킷만 선택 (최소 권한 원칙)
   - **TTL**: 원하는 기간(예: Forever)
4. **Create API Token** 클릭 후 화면에 표시되는 3가지 값을 즉시 복사합니다:
   - **Account ID**: S3 Endpoint `https://<여기가_ACCOUNT_ID>.r2.cloudflarestorage.com` 앞부분 (또는 R2 Overview 우측 상단) → `R2_ACCOUNT_ID`
   - **Access Key ID** → `R2_ACCESS_KEY_ID`
   - **Secret Access Key** → `R2_SECRET_ACCESS_KEY`

> **자주 묻는 질문 — `Token value`도 필요한가요?**  
> **아니요!** 화면에 같이 표시되는 `Token value`는 Cloudflare REST API(Bearer 인증)용입니다.  
> 이 도구는 S3 호환 API(`@aws-sdk/client-s3`)를 사용하므로 **`Access Key ID`**와 **`Secret Access Key`**, **`Account ID`**만 있으면 됩니다.
>
> **주의**: `Secret Access Key`는 발급 직후 화면을 닫으면 다시 조회할 수 없으니 바로 `.env.local`이나 GitHub Secrets에 저장하세요.

---

## 4단계: 로컬 `.env.local` 또는 GitHub Secrets에 등록

### 로컬 백필용 (`.env.local`)
```bash
cp .env.example .env.local
```
`.env.local` 파일을 열어 5개 값을 입력합니다 (`.env.local`은 `.gitignore`에 포함되어 커밋되지 않습니다):
```env
R2_ACCOUNT_ID=여기에_Account_ID
R2_ACCESS_KEY_ID=여기에_Access_Key_ID
R2_SECRET_ACCESS_KEY=여기에_Secret_Access_Key
R2_BUCKET=my-blog-assets
R2_PUBLIC_BASE_URL=https://pub-xxxxxxxxxxxxxxxx.r2.dev
```

### GitHub Actions 자동화용
GitHub Secrets 등록 방법은 [GitHub Actions 설정 가이드](./github-actions-guide.md)를 참고하세요.

---

## 업로드 구조 & 멱등성
- 저장 경로: `{r2KeyPrefix}/{postId}/{url-sha256-12chars}.{ext}`
  - PNG / JPEG → `sharp`로 최대 폭 `1400px` WebP(quality 82) 변환 후 업로드
  - GIF / SVG → 애니메이션·벡터 손실 방지를 위해 원본 포맷 유지
- 이미 업로드된 키는 `HeadObject`로 확인해 중복 업로드를 건너뜁니다.
- 모든 오브젝트에 `Cache-Control: public, max-age=31536000, immutable` 헤더를 적용합니다.
