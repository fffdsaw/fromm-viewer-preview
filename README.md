# 2026-12-18 · 맨 위로 버튼 유리가 한 가지 색으로 굳던 문제 (실험용만)

- 캔버스를 켜면 맨 위로 버튼이 처음 나타날 때부터 검은 원이었습니다(12-17 배포에서 생김). 원인: 사진이 캔버스에 다시 그려지기 전에 버튼 유리가 장면을 찍었고(사진 자리의 어두운 자리표시), 그 뒤 다시 찍으라는 알림이 먼저 지나가 버려 그대로 남았습니다. 고친 것(`overrides/preview-hic.js`):
  - 두 장면 뒤에 미리 알린 것은 다음 다시 그리기 뒤에 한 번 더 알립니다.
  - 목록이 움직인 뒤 2초 동안은 캔버스가 다시 그려질 때마다 유리에도 알립니다. 크게 건너뛴 뒤(맨 위로 갔다가 다시 내려오기) 사진이 다시 그려지기까지 잠깐 어두운 자리표시가 보이는데, 그때 찍은 장면이 남지 않게 합니다.
- 운영에도 있는 문제: 맨 위에서 버튼이 한 번 숨었다가 다시 나타나면 유리가 마지막 장면에서 멈춰 한 가지 색으로 보였습니다(숨을 때 유리를 멈추고, 다시 시작할 때 '보임'으로 돌려놓지 않음). 실험용 빌드에서만 `js/web-webgl-glass.js`의 다시 시작(`resume`)이 화면 안이면 다시 보이게 합니다. 운영 파일은 그대로입니다.
- 자동 테스트: 휠로 맨 위에서 내려와 버튼이 처음 나타날 때, 조금 더 내려갔을 때, 맨 위로 갔다가 두 곳으로 다시 내려왔을 때 버튼 유리가 찍은 장면이 지금 캔버스와 같은지, 숨었다 나타난 뒤에도 유리가 바뀌는지(캔버스 켬·끔 모두) 확인합니다. 지금 배포본 사본과 옛 빌드에서는 실패, 고친 빌드에서는 통과합니다.

---

# 2026-12-17 · 윈도우 버벅임 고침 (캔버스 방식, 실험용만)

- 사용자 윈도우(RTX 4070 Ti SUPER, Direct3D 11)에서 캔버스를 켜면 전체적으로 버벅였습니다. 끄면 정상, 운영 사이트도 정상이었습니다. 측정: 평소 1초 120장이지만 20장 중 1장꼴로 33ms 이상, 50ms 넘게 멈춘 게 13번(맥은 0번). 그래픽카드에서 그림을 CPU로 읽어 오는 시간은 느린 쪽 5%가 11.6ms 이상, 최대 29.5ms였습니다.
- 고친 것:
  - 맨 위로 버튼과 새 메시지 버튼의 유리는 화살표를 밝게 할지 어둡게 할지 정하려고 스크롤 중 0.16초마다 버튼 아래 밝기를 읽습니다. 캔버스가 켜져 있으면 그 그림에 목록 캔버스가 들어 있어서, 읽을 때마다 그래픽카드가 목록을 다 그릴 때까지 기다립니다(윈도우에서 특히 김). 캔버스가 켜져 있을 때는 스크롤이 멈춘 뒤(마지막으로 다시 찍은 뒤 0.18초) 한 번만 읽습니다(빌드에서 `lens-glass.js` 수정).
  - 목록 안의 끝없는 움직임(사진 로딩 반짝임, 목록 끝 로딩 원, 영상 로딩 고리, 재생 중인 음성 파형, LIVE 점)이 화면 밖에서도 돌면 캔버스 전체와 상단바 유리를 매 장면 다시 그렸습니다. 캔버스가 켜져 있을 때는 화면 안에 있는 것만 움직입니다(미디어 탭에서 가만히 있을 때 다시 그리기 3초 16번 → 0번).
  - 사진이 로드 알림보다 먼저 그려지면 다음 다시 그리기가 오지 않아 옆 유리가 알림을 못 받던 틈: 두 장면 안에 다시 그리기가 없으면 그때 알립니다.
  - `FrommPreviewHic.report()`에 그림 읽기 시간(`readbacks`, `readMsP50/P95/Max`)과 50ms 넘은 장면의 원인(`longFrames`, `longest`: 그리기 시간 `render`, 스크립트 `함수@파일 ms`)을 더했습니다.
- 테스트에서 찾은 운영 문제(12-18 실험용에서 고침): 맨 위로 버튼이 맨 위에서 한 번 숨었다가 다시 나타나면 그 유리가 그림을 다시 찍지 않습니다(캔버스와 무관, 운영도 같음: 숨을 때 멈추고, 다시 시작할 때 '보임'으로 돌려놓지 않음, `js/web-webgl-glass.js`).

---

# 2026-12-16 · 운영 main 기반으로 다시 만든 실험용 사이트

- 운영 저장소 `fffdsaw/fromm-viewer`의 main 커밋 `7b38ba7`을 **읽기 전용으로 복사해서** 만듭니다(`scripts/build-preview.py`). 운영 저장소는 수정하지 않습니다.
- 유리 효과는 운영과 같은 WebGL 엔진(Bilal Abdullah Gürşen `liquid-glass`, MIT) 하나입니다. 예전 실험용의 ybouane 엔진과 '광학 엔진' 선택, Artist 필터·피드, 팬 닉네임 표시는 뺐습니다(필요하면 커밋 `9630b31`에서 되살릴 수 있음). Meapri는 운영처럼 WebGL이 안 될 때의 예비와 모핑 메뉴 움직임에만 남습니다.
- 운영과 다른 점:
  - 실험용 배지와 제목, 저장 공간 분리(localStorage 접두사 `fromm.preview.v1::`, 대화 캐시 `fromm-preview-conversations-v1`, 저장 폴더 `fromm-preview-save-folders`, 서비스 워커 범위·캐시, PWA 주소).
  - PC 크롬 157 이상에서 모든 탭 목록을 HTML-in-Canvas로 그리고, 상단바 유리는 그 캔버스에서 그림을 가져옵니다(`overrides/preview-hic.js`). 운영의 WebGL 유리가 켜지는 곳(그래픽 카드)에서만 켜집니다.
  - 상단바 유리의 서리(흐림)에도 색수차가 보이는 엔진 사본(`vendor/liquid-glass-webgl/engine.js`).
  - 캔버스가 켜져 있을 때도 운영 유리(맨 위로 버튼, 메뉴, 패널)가 사진이 로드된 뒤 다시 그림을 찍고, 화면 근처 감지(예전 메시지 미리 불러오기 등)가 운영과 같은 거리에서 동작하게 하는 보정(`overrides/preview-observe.js`, 빌드에서 lens/card glass에 한 줄 추가).
- 확인: `preview-build.json`의 `sourceCommit`과 `previewWorkflowCommit`. 배포는 실험용 저장소 `main`에 올릴 때만, 테스트(빌드·저장 분리, HTML-in-Canvas, 운영 단위 테스트)가 통과한 뒤에 됩니다.

---

# 2026-12-16 · 모든 탭 HTML-in-Canvas 실험 (2026-12-15 미디어 탭에서 넓힘)

- PC 크롬 157 이상에서 **모든 탭**(전체 대화, 미디어, 사진, 영상, 음성, 투표 등)의 목록(`#timeline`)을 화면 크기 캔버스(`<canvas content="drawable">`) 안의 상자로 옮깁니다. 목록은 브라우저가 그 캔버스에 직접 그립니다. 클릭, 두 번 눌러 크게 보기, 글자 선택, 영상 재생 막대는 그대로 됩니다(2026-12-16 사용자 Mac 확인: 영상·음성 재생, 진행 바 이동).
- 페이지 스크롤은 그대로입니다: 목록이 있던 자리에 같은 크기의 빈 상자를 남겨 두고, 캔버스 안 상자가 페이지 스크롤을 따라갑니다. 그래서 대화의 예전 메시지 불러오기, 날짜·검색 이동, 맨 위로 버튼, 보던 위치 기억이 원래 코드 그대로 동작합니다. 페이지가 높이를 읽거나 스크롤을 옮기기 직전(`scrollHeight`, `scrollTo`, `scrollIntoView`)에 빈 상자 높이를 먼저 맞춥니다.
- 상단바 유리는 운영 사이트의 WebGL 엔진(`vendor/liquid-glass-webgl/engine.js`, fromm-viewer `8f601f2`, MIT)과 같은 값을 쓰고, 뒤 그림은 그 캔버스에서 바로 가져옵니다.
- 설정 > 유리 효과: `투명 유리 사용`을 끄면 원래 화면으로 돌아가고, 굴절·유리 두께·흐림·채도·색수차·유리 밝기·광택 막대가 상단바 유리에 바로 적용됩니다(운영 사이트가 패널에 쓰는 것과 같은 비율, 기본값이면 지금 모양 그대로, 밝기는 최대 0.95까지).
- 크롬은 CORS 허락이 없는 다른 서버 사진을 캔버스에 그리지 않습니다. 그래서 켜져 있는 동안 목록 안 사진·영상(대화 사진, 이모티콘, 투표 사진 포함)을 `crossorigin`으로 불러옵니다(확장 프로그램이 허락을 붙임). 허락이 끝내 안 되는 사진은 원래 방식으로 다시 불러오고(캔버스에는 안 보임) `FrommPreviewHic.report().plainPictures`로 셉니다.
- 끄기: 콘솔에서 `localStorage.setItem('fromm.previewHic','off')` 후 새로고침. 켜기: `localStorage.removeItem('fromm.previewHic')`. 스크롤 숫자: `FrommPreviewHic.report()`(지금 탭 `tab` 포함).
- 확인(이 환경, Chromium 158): 같은 데이터·같은 스크롤에서 켜고 끈 화면의 미디어 카드와 대화 메시지 위치가 1px까지 같음, 메시지로 이동, 맨 위로 버튼, 설정 막대·스위치.
- 파일: `overrides/preview-hic.js`, `test/preview-hic.browser.cjs`, `scripts/build-pr123-preview.py`(복사·연결), 작업 흐름 검사.
- 2026-12-16 수정(사용자 Mac 보고):
  - 상단바 아래 양쪽 모서리에 페이지 색 조각이 붙어 있던 문제: 불투명 상단바 아래 사진의 윗모서리를 둥글게 보이게 하던 덮개(`.pc-media-row::after`, 영상 목록 `.topbar::after`)입니다. 유리 아래에서는 목록이 움직여도 그 자리에 남아 '고정된 모서리'로 보여서, 캔버스가 켜져 있을 때만 숨깁니다(운영 사이트의 유리 상단바와 같음).
  - 색수차를 올려도 상단바만 그대로이던 문제: 상단바 유리는 흐림(서리) 그림이 색 나뉨을 완전히 덮었습니다. 실험용 엔진 사본에서 흐림을 만드는 각 점이 빨강·파랑을 조금씩 다른 곳에서 읽게 바꿔, 가장자리 굴절 띠 전체에 색수차가 보입니다(설정 미리보기 렌즈와 같은 방식, 0이면 예전과 같음).

---

# 2026-11-24 · 광학 엔진 비교

실험용 웹의 **설정 → 유리 효과 → 광학 엔진**에서 Meapri Liquid Glass와 ybouane LiquidGlass를 즉시 전환할 수 있습니다. Meapri가 처음 선택되며, ybouane은 별도의 굴절·가장자리 폭·반사광·흐림·색수차 설정을 사용합니다. 설정은 실험용 저장 키에 보관됩니다.

ybouane은 공식 npm 1.0.3의 WebGL 렌더러를 사용합니다. 중앙은 실제 배경을 그대로 비추고 가장자리에서만 굴절합니다. 설정 미리보기, Channel 모핑 메뉴, 공통 저장 결과 패널 및 기존 광학 컨트롤에서 비교할 수 있습니다. 브라우저에서 읽을 수 없는 미디어, 재생 중인 영상, 연속 스크롤 및 WebGL 미지원 환경에서는 기존 Meapri 또는 CSS 표시를 사용합니다. 스크롤이 멈추면 ybouane을 복원합니다. [버전·MIT 라이선스](vendor/ybouane/README.md)

---

## 2026-11-20: Artist 공식 피드 주소 연결 실험

- 최신 Android APK `base.apk` 정적 분석에서 `GET /channels/arti`와 `channelFeedUrl`을 확인함.
- **프리뷰 전용** `preview-artist-feed.js`에서 아티스트 ID가 확인된 선택 채팅방에 한해, 기존 인증된 API 클라이언트로 공식 피드 주소 조회를 시도함.
- 주소는 `https://*.frommyarti.com`에서만 열 수 있도록 제한. 토큰·응답 원문을 기록하거나 지속 저장하지 않음.
- `Artist` 선택 시 확인된 공식 피드를 여는 링크와 상태를 안내함. 기존 채널 사진/영상과 Artist 업로더 정보 분류는 유지.
- **아직 해결되지 않은 부분:** `channelFeedUrl` 웹페이지의 Artist 게시물 목록 조회 API와 작성자 식별 필드는 확인되지 않았음. 따라서 프리뷰 웹의 자체 앨범/플레이어에 **공식 Artist 피드 사진·영상이 직접 표시되는 단계는 아님**.
- 읽기 전용 원본 저장소 `fffdsaw/fromm-viewer`의 코드는 수정하지 않음.

---

# Fromm Viewer · Artist 실험용 (2026-11-19)

- 운영 웹 저장소 `fffdsaw/fromm-viewer`의 커밋 `a21ced8d34bab7b4d3d7662babb106cbd144cad3`를 **읽기 전용으로 복사하여** 실험용 사이트를 빌드합니다. 운영 저장소에 코드를 쓰거나 병합하지 않습니다.
- 실험 주소: https://fffdsaw.github.io/fromm-viewer-preview/
- 보호용 이전 실험 웹 백업 브랜치: `backup/preview-before-main-copy-artist-20261119`
- 실험에 추가한 파일: `overrides/preview-artist.js`, `overrides/preview-artist.css`, `overrides/preview-artist-banner.js`, `test/artist-preview.browser.cjs`.
- 채널 `전체·영상·사진` 모핑 메뉴에 `Artist`를 추가하고, `Artist` 선택 시 오른쪽에 `전체 멤버` 필터를 조건부 표시합니다.
- **데이터 한계:** 공식 Artist 전용 목록 API는 확인되지 않았습니다. 현재 실험 기능은 기존 채널 **사진·영상 게시물 중 응답에 명시적인 `artistId/memberId/artist` 필드가 있는 항목만** Artist로 분류하며, 출처가 불분명한 사진이나 영상을 임의 분류하지 않습니다. 공식 Artist 전용 목록과 완전한 멤버별 목록은 **미구현·실계정 미검증**입니다.
- 기존 실험용 IndexedDB(`fromm-preview-conversations-v1`), 접두사(`fromm.preview.v1::`), PWA/Service Worker 범위를 유지합니다. 개인 계정 정보·토큰은 GitHub에 기록하지 않습니다.
- 새 소스의 갤러리·재생·다운로드 기능은 운영 웹과 동일하게 복사하고, 더 이상 PR #123 갤러리 조작 오버라이드를 적용하지 않습니다.

---

## 이전 PR #123 실험 기록 (보관)

# Fromm Viewer · 실험용 웹 (PR #123 통합 개선)

운영 웹 **https://fffdsaw.github.io/fromm-viewer/** 과 독립된 GitHub Pages 실험용 사이트입니다.

- **실험 사이트:** https://fffdsaw.github.io/fromm-viewer-preview/
- **실험용 저장소:** `fffdsaw/fromm-viewer-preview`
- **검증 대상 소스:** 운영 저장소 `fffdsaw/fromm-viewer` 의 PR #123, 고정 커밋 `1c7bb5019180d37549abb6b12cfc09c729de1dc5`
- **갤러리 플레이어:** 영상은 기존 브라우저 기본 컨트롤을 유지합니다. 음성은 영상 카드와 같은 화면 비율(1.45:1) 및 하단 플레이어 배치로 통일하며, 별도 음성 컨트롤(재생·시간·탐색·음량·속도)을 제공합니다. Replay·Channel·LIVE 전문 재생 기능은 그대로 유지합니다.
- **설치 확인:** 사이트의 `/pr123-build.json`에서 `sourceCommit` 및 `previewWorkflowCommit`을 검증합니다.
- **배포:** 실험용 저장소 `main`에 푸시하면 `.github/workflows/pages-preview.yml`이 합성 데이터 기반 테스트 후 GitHub Pages에 게시합니다.
- **복구용 체크포인트:** `backup/pr121-preview-before-pr123-20261115` 브랜치. 운영 저장소의 `main`과는 무관합니다.
- **별도 광학 실험 PR #124/#125:** 배포 소스에 포함하지 않습니다.

## 브라우저 데이터 격리

운영 사이트와 실험용 사이트는 같은 `fffdsaw.github.io` Origin(출처)을 공유하므로 서로 다른 경로만으로는 저장소가 격리되지 않습니다. 실험용은 운영 계정 저장 기록 보호를 위해 아래 이름을 별도로 사용합니다.

- IndexedDB: `fromm-preview-conversations-v1` (기존 실험용 데이터 재사용, 강제 삭제 금지)
- localStorage: `fromm.preview.v1::` 접두사
- Service Worker: `/fromm-viewer-preview/sw.js` 및 해당 경로로 한정된 scope
- Cache Storage: `fromm-viewer-preview-public-art-` 접두사
- PWA manifest: `/fromm-viewer-preview/` 전용
- 화면에는 `실험용 · PR #123` 구분 표시

이것은 저장 키 충돌 방지이지, 서로 다른 Origin과 같은 보안 경계는 아닙니다. 민감한 계정 검증에는 운영 사이트와 다른 Chrome 브라우저 프로필을 권장합니다.

## 자동 배포 및 검증

[Deploy Fromm Viewer Preview](https://github.com/fffdsaw/fromm-viewer-preview/actions/workflows/pages-preview.yml)

워크플로는 소스의 고정 커밋에서 HTML/JS/CSS/이미지/벤더 자산을 복사해 구성합니다. 기존 PR #121 시절 `preview-chat.js` 및 시각적 오버라이드는 PR #123의 원래 기능을 가리지 않도록 빌드에서 제외합니다. 기존 파일과 Git 기록은 삭제하지 않습니다.

실험용 격리·데이터베이스 이전·서비스 워커·테마/설정창/플레이어 자산 검증, 소스 회귀 검사를 통과해야만 배포를 실행합니다. 이후 `pr123-build.json`으로 실제 사이트 게시 버전을 확인합니다.

실제 Fromm 인증 API, 개인 계정 데이터, 실기기 Android/iOS 및 Safari는 GitHub Actions가 검증하지 않습니다. 토큰이나 실제 메시지는 저장소 이슈·로그·커밋에 올리지 마세요.

**이 저장소에 병합하거나 배포해도 운영 `fffdsaw/fromm-viewer` 의 `main`과 운영 페이지는 변경되지 않습니다.**

## 다시 시작하기

인수인계: [CODEX_HANDOFF.md](CODEX_HANDOFF.md). 예전 PR #121 실험은 `backup/pr121-preview-before-pr123-20261115`에서 확인합니다. 단순히 예전 브랜치를 배포하기 전에 새로운 격리·테스트 구성이 맞는지 확인해야 합니다.
