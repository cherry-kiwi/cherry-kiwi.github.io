# 취향보관함 기술 선택

기존 Jekyll, _posts, assets/images, GitHub Pages를 유지합니다. 글의 최종 원본은 Git이며 D1에는 인증 세션만 둡니다. [레퍼런스](https://bbsh1.tistory.com/)의 검은 왼쪽 바와 사이드바를 참고했고 로고 및 배너는 새로 제작했습니다.

## 아키텍처 판단

| 후보 | 글쓰기·커스텀 | Pages·Markdown·백업 | 인증·첨부 | 운영 부담·요금 |
|---|---|---|---|---|
| A · Decap / Pages CMS | 파일 편집과 구조화 입력에 적합. 반 별점·비교 이미지·본문 관리 버튼은 확장 필요 | Git 기반이라 유리 | GitHub 연동과 미디어 입력 지원. 초안 공개 여부 별도 검토 | 오픈소스. 호스팅·인증은 구성에 따라 다름 |
| B · 자체 UI + GitHub App + Worker | 유형별 양식과 캡처 붙여넣기, 관리 동선 직접 구현 | 기존 Jekyll 원본, 이미지와 Git 이력 유지 | 서버 측 계정 검사, 단일 커밋, 브라우저 초안 | 직접 유지보수 필요. 소규모 무료 한도에서 운영 가능성 높음 |
| C · Supabase / Firebase | 자유로운 데이터 모델과 비공개 동기화에 유리 | Git 원본을 유지하려면 별도 내보내기·빌드 연결 필요 | 인증·저장소의 별도 접근 규칙 설계 필요 | 무료 시작 가능. 파일 저장, 전송 및 플랜 조건에 따라 과금 |

글쓰기와 원본 호환성을 우선해 B를 선택했습니다. 기존 작성 환경과 새 관리자 UI를 병행할 수 있습니다. 공개 저장소는 GitHub Free에서 Pages를 지원합니다. 배포 사이트 1GB 한도와 대역폭을 모니터링해야 합니다. [Pages 제한](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

무료 Workers 요청은 하루 10만 건, D1 무료 행 읽기와 쓰기는 하루 각각 500만·10만 건입니다. CPU·메모리·요청 크기 제한은 별도여서 대형 이미지 전송은 과금 전에도 거부될 수 있습니다. [Workers 가격](https://developers.cloudflare.com/workers/platform/pricing/) · [Workers 제한](https://developers.cloudflare.com/workers/platform/limits/) · [D1 요금](https://developers.cloudflare.com/d1/platform/pricing/)

[Decap](https://decapcms.org/docs/intro/)과 [Pages CMS](https://pagescms.org/docs/)는 Git 편집용입니다. 소프트웨어 공개와 호스팅 무상 보장은 별개입니다. [Supabase Free](https://supabase.com/pricing)는 DB 500MB, 파일 1GB 기준입니다. [Firebase](https://firebase.google.com/pricing)는 Spark와 종량제 Blaze의 서비스별 무료 범위가 다릅니다. 장기 무료를 보장하지 않습니다.

## 편집기

[TOAST UI](https://ui.toast.com/tui-editor)는 이중 편집, [Lexical](https://lexical.dev/)은 사용자 정의 노드, [Tiptap](https://tiptap.dev/docs/editor/markdown)은 확장 가능한 Markdown 변환에 강점이 있습니다. 임의의 기존 HTML·Liquid의 왕복 보존은 별도 문제입니다. 기본 편집은 브라우저 contenteditable과 서식 명령, 원문은 별도 textarea로 구현했습니다. [Marked](https://github.com/markedjs/marked/blob/master/LICENSE)는 MIT, [DOMPurify](https://github.com/cure53/DOMPurify)는 Apache 2.0 또는 MPL 2.0, [sanitize-html](https://github.com/apostrophecms/sanitize-html)은 MIT로 로컬 사용에 구독이 필요 없습니다. execCommand는 폐기 예정 API여서 브라우저별 회귀 테스트 및 장기 교체가 필요합니다. 본문을 일반 모드에서 고치면 HTML이 원본에 들어가며 순수 Markdown으로 자동 역변환하지 않습니다.

## 작품 정보와 표지

- [TMDB](https://developer.themoviedb.org/docs/faq)는 비상업 용도에서 출처 표시 조건으로 데이터 및 이미지 API를 무료로 제공합니다. 정해진 로고와 비보증 고지, 크레딧 영역이 필요합니다.
- [AniList](https://anilist.gitbook.io/anilist-apiv2-docs/docs/guide/terms-of-use)는 비상업 용도 무료이며 월 매출 150달러 미만 조건을 명시합니다. 대량 수집, 저장·백업 서비스, 경쟁 서비스 제한을 고려해야 합니다.
- [IGDB](https://api-docs.igdb.com/index.html)는 무료 API와 상업 파트너 조건을 안내합니다. 상업 연동 시 사용자에게 보이는 고정 출처와 파트너 조건을 확인해야 합니다.
- [알라딘 안내](https://blog.aladin.co.kr/openapi/6695306)에서 일 5천 회 제한을 안내합니다. [약관](https://blog.aladin.co.kr/openapi/13851154)은 키 발급과 허용 범위 외 저장·가공·재배포 금지를 명시합니다.

각 서비스의 API 접근 가능 여부와 포스터 파일을 공개 Git 이력에 영구 재배포할 권리는 따로 확인해야 합니다. 특히 AniList·IGDB·알라딘의 개별 표지 재게시 허락은 확인하지 못했습니다. 자동 검색·재호스팅을 활성화하지 않았습니다. 직접 사용 권리가 있는 그림만 첨부하세요.

## 댓글과 방명록

[giscus](https://giscus.app/)는 GitHub Discussions 및 GitHub 로그인으로 답글·날짜·관리 기능을 활용할 수 있습니다. [utterances](https://utteranc.es/)는 Issues 기반이며 두 서비스 모두 무료 오픈소스입니다. 비개발자에게는 GitHub 가입 장벽이 있습니다. [Disqus](https://disqus.com/pricing/) 같은 서비스는 게스트 허용 설정을 검토할 수 있지만 광고, 플랜, 추적과 제3자 정보 전송을 점검해야 합니다. 개인 정보 고지, 스팸 대응, 외부 서비스 선택이 끝난 뒤 게시글별 식별자와 방명록 전용 스레드를 연결하는 방식을 권합니다. 현재는 방문자 입력을 받지 않습니다.
