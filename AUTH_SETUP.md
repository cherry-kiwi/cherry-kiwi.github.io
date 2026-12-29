# 운영 연결 · 최초 한 번

현재 프로젝트는 로컬 복사본입니다. 운영 블로그는 변경하지 않았습니다. 이 문서의 외부 등록과 운영 반영은 계정 소유자의 권한이 필요합니다. 비밀값은 채팅이나 저장소에 붙여 넣지 마세요.

## 1. GitHub App 등록

GitHub Settings → Developer settings → GitHub Apps → New GitHub App에서 본인 전용 앱을 만듭니다.

- Homepage URL은 https://cherry-kiwi.github.io/ 입니다.
- Callback URL은 https://cherry-kiwi.github.io/admin/ 입니다. 끝의 /를 포함합니다.
- Webhook은 끕니다. 사용자 토큰 만료를 유지합니다. Repository permissions에서 Contents는 Read and write, Actions는 Read-only, Metadata는 기본 Read-only를 사용합니다. 그 외 권한은 추가하지 않습니다.
- Only on this account로 등록하고 Install App에서 cherry-kiwi/cherry-kiwi.github.io 하나만 설치합니다. main에 직접 커밋할 수 있는 저장소에서 작동합니다. 필수 PR·서명 정책을 임의로 풀지 마세요. 해당 정책이 있다면 PR 방식으로 별도 변경해야 합니다.
- Client ID와 새로 만든 Client secret을 구분합니다. App ID, 개인 토큰, 개인 키는 사용하지 않습니다. 관리자 숫자 ID는 공개 [계정 정보](https://api.github.com/users/cherry-kiwi)에서 확인한 86244674로 설정했습니다. 다른 계정을 허용하려면 Worker 설정을 의도적으로 변경해야 합니다.

## 2. Cloudflare Worker와 D1 연결

Cloudflare 계정에서 workers.dev 하위 도메인을 활성화합니다. PowerShell에서 프로젝트의 _studio 폴더로 들어가 다음 순서로 실행합니다.

```powershell
npm.cmd ci --ignore-scripts
npx.cmd wrangler@4 login
npx.cmd wrangler@4 d1 create taste-login
```

생성된 database_id를 wrangler.toml의 REPLACE_WITH_DATABASE_ID 자리에 넣습니다. 바인딩 이름은 DB입니다. 자동 생성된 중복 바인딩은 필요 없습니다. 아래 두 secret put은 각각 한 번씩 실행하고 터미널이 물어볼 때 값을 입력합니다. 초기 Worker 생성 여부를 묻는 경우 taste-archive 이름을 확인합니다.

```powershell
npx.cmd wrangler@4 d1 execute taste-login --remote --file schema.sql
npx.cmd wrangler@4 d1 execute taste-login --remote --file drafts.sql
npx.cmd wrangler@4 d1 execute taste-login --remote --file watchlist.sql
npx.cmd wrangler@4 secret put CLIENT_ID
npx.cmd wrangler@4 secret put CLIENT_SECRET
npx.cmd wrangler@4 deploy
```

배포로 얻은 https://taste-archive.본인하위도메인.workers.dev 형태의 실제 HTTPS 주소를 루트 _config.yml의 worker 값에 넣습니다. 끝의 /는 빼세요. 공개 주소만 기록합니다. Worker 설정의 SITE도 끝에 /가 없습니다. 별도 도메인을 쓰면 OAuth 콜백과 허용 출처를 모두 맞춥니다.

## 3. 운영 반영

1. [백업](BACKUP_GUIDE.md)을 먼저 만들고 main이 복제 후 변경되었는지 확인합니다. 로컬 빌드 명령은 루트에서 bundle install 후 node _studio/build.js 입니다. 새 환경에서는 먼저 _studio에서 npm ci를 실행합니다.
2. 저장소 Settings → Pages → Source가 GitHub Actions인지 확인합니다. 기존 워크플로 파일은 .github/workflows/pages.yml입니다. GitHub Desktop에서 현재 taste-archive 저장소를 추가하고 변경 내용을 검토한 뒤 최초 한 번 커밋 및 Push합니다. 워크플로 변경 권한이 있는 소유자 계정이 필요합니다. 내장 체험판, 비밀 파일, _lab, node_modules와 _site는 올리지 않습니다.
3. 배포가 성공하면 /catalog.json의 head와 main 최신 커밋이 일치하는지 확인합니다. /admin/에서 로그인해 대시보드를 확인합니다. 운영에 발행할 글만 발행하세요.
4. 이후 웹 발행은 Worker가 원본과 현재 브랜치를 확인한 뒤 [GitHub 커밋 API](https://docs.github.com/en/graphql/reference/commits)로 첨부 이미지와 글을 함께 커밋합니다. main push로 Pages 워크플로가 시작됩니다. 저장과 배포 성공은 별도로 표시합니다. 빌드에는 Node와 Jekyll 모두 필요합니다. Jekyll만 단독 배포하지 마세요.

## 보안 및 제한

[GitHub App 사용자 인증](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)에 state와 PKCE를 적용했습니다. Worker는 GitHub 토큰과 만료 시각을 서버 측 D1에 보관합니다. D1 접근 권한은 운영자에게만 허용하세요. 로그인 탭의 sessionStorage와 Worker의 Secure, HttpOnly, Partitioned 쿠키에 무작위 세션 ID를 저장합니다. 탭 사이에는 만료 시각만 localStorage로 알리고 각 탭이 Worker에서 운영자 권한을 확인합니다. 쿠키로 인증되면 탭에 보관한 세션 ID는 지웁니다. 로그인 유효 기간은 최대 400일이고 방문 시 하루 단위로 연장됩니다. GitHub에서 만료되는 토큰을 발급하면 Worker가 갱신 토큰을 서버에서 교체합니다. 갱신 토큰이 만료되거나 기존 세션에 갱신 토큰이 없으면 GitHub 재인증이 필요할 수 있습니다. 로그아웃하면 쿠키와 서버 세션을 제거합니다. 만료된 행은 다음 로그인 때 정리합니다. GitHub에서 토큰을 취소하면 다음 권한 검사부터 거절됩니다.

허용 출처와 GitHub 숫자 ID를 서버에서 검사합니다. 공개 정적 파일은 누구나 읽을 수 있습니다. 이 도메인의 다른 프로젝트 스크립트도 같은 출처이므로 신뢰할 수 없는 스크립트를 올리지 마세요. 운영 사이트의 초안과 첨부 파일은 IndexedDB와 운영자 전용 D1에 저장되며 종단 간 암호화되지 않습니다. 휴지통과 체험판 초안은 기기에만 남습니다. 대용량 첨부 전에는 Worker CPU와 메모리, GitHub API 및 Pages 한도를 확인하세요.
