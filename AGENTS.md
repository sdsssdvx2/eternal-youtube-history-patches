# AGENTS.md — eternal-youtube-history-patches

이 문서는 2026-12-12 기준 코드·워크플로·설정을 읽고 적었다. 확인하지 못한 것은 '확인 못 함'으로 표시했다. (12-12 밤 J 세션이 `main` d7d02e6의 sync→release 변경에 맞춰 2·3·4·5·6·7절을 고치고 8절을 보탬.)

## 1. 이 저장소가 하는 일

Morphe 패치 도구용 YouTube 애드온 패치 "Eternal YouTube History"의 소스와, 같은 기능의 PC용 Chrome 확장을 담은 공개 저장소다. Android 쪽은 YouTube 시청·진행률을 사용자의 Eternal Worker/D1 원장에 직접 기록하고, 로컬 캐시로 시청한 피드 카드를 숨기거나 꾸민다(README.md, `patches/src/main/kotlin/app/eternal/patches/youtube/history/EternalHistoryPatch.kt`, `extensions/extension/src/main/java/app/morphe/extension/youtube/patches/eternalhistory/`). 릴리스 산출물은 `patches-<버전>.mpp`이고(`.releaserc`), 비공개 저장소 `sdsssdvx2/eternal-android-builds`의 `build-android.yml`이 이 저장소의 최신 릴리스를 가져다 폰용 APK를 만든다. PC 확장(`pc-extension/src/`)은 `pc-v<버전>` 릴리스 ZIP으로 나가고, Windows 자동 업데이트 스크립트(`pc-extension/windows-updater/*.ps1`)가 함께 있다.

## 2. 운영 브랜치와 배포 방식

- 기본 브랜치이자 릴리스 브랜치: `main` (저장소 설정 `default_branch`, 최신 릴리스 v1.11.1이 `main` 커밋 `0de592c`에서 나옴).
- `dev` 브랜치는 `main`과 공통 조상이 없는 별개 기록이고 마지막 커밋이 2026-10-11 "Initialize dev"다(GitHub compare API, `git log origin/dev`). `.releaserc`와 `release.yml`은 `dev`를 사전 릴리스 브랜치로 적어 두었지만 실제 운영 릴리스는 `main`에서만 나왔다(릴리스 목록 API). Dependabot은 `dev`를 대상으로 PR을 연다(`.github/dependabot.yml` `target-branch: dev`).

| 무엇을 하면 | 워크플로 | 결과 |
|---|---|---|
| `main`(또는 `dev`)에 `patches/**`, `extensions/**`, Gradle 파일, `package*.json`, `.releaserc*`, `set_gradle_version.py`, `release.yml` push, 수동 실행 | `.github/workflows/release.yml` | Morphe 패치 `v2.5.0`·patcher `v2.8.2`·library `v2.3.3`을 받아 컴파일 → `npx semantic-release`가 커밋 메시지로 버전을 정해 `gradle.properties`·`README.md`·`CHANGELOG.md`·`patches-bundle.json`·`patches-list.json`을 커밋(`[skip ci]`)하고 태그 `v<버전>`·GitHub Release(`.mpp` 첨부)를 만듦. `main`이면 태그만 있고 Release가 없을 때 복구 단계가 Release를 만듦 |
| `main`에 `pc-extension/src/**`, `pc-extension/windows-updater/**`, `pc-extension/README.md`, `release-pc-extension.yml` push, 수동 실행 | `.github/workflows/release-pc-extension.yml` | 시험 후 ZIP을 만들고 `main`일 때만 `pc-v<manifest 버전>` Release를 게시(이미 있으면 같은지만 확인). `main` 대상 PR에서는 게시 없이 시험만 |
| 6시간마다 `12 */6 * * *`, 수동 실행 | `.github/workflows/sync-morphe-compat.yml` | 최신 안정 Morphe의 YouTube 대상 버전을 `EternalHistoryPatch.kt`의 `MORPHE_COMPAT` 구간에 맞추고, 바뀌면 `fix: sync YouTube compatibility ...` 커밋을 `main`에 push. **2026-12-12(d7d02e6)부터**: 마지막 `v*` 태그 뒤에 그런 sync 커밋이 남아 있으면 `gh workflow run release.yml --ref main`으로 릴리스를 시작(같은 `main` 커밋에는 한 번만 — 실패한 릴리스를 6시간마다 되풀이하지 않음). `actions: write` 권한 사용. 끄개: 저장소 변수 `MORPHE_COMPAT_SYNC=off` |
| 6시간마다 `55 */6 * * *`, 수동 실행 | `.github/workflows/monitor-android-updates.yml` | 새 Android 대상 후보를 출력만 함(읽기 전용, `permissions: contents: read`) |
| `dev` push | `.github/workflows/open_pull_request.yml` | `dev` → `main` PR 열기 |

- 다운스트림: `main`에서 새 `v*` Release가 나오면 `eternal-android-builds`의 예약 빌드(6시간마다)가 그것을 가져가 폰용 APK를 빌드·게시할 수 있다(`eternal-android-builds/.github/workflows/build-android.yml`이 `releases/latest`를 읽음).
- 이 문서(AGENTS.md)만 `main`에 병합하면 `release.yml`·`release-pc-extension.yml`의 경로 조건에 걸리지 않아 릴리스는 돌지 않는다.

## 3. 로컬에서 시험 돌리는 명령

워크플로에서 확인한 명령:

```bash
# PC 확장 시험(release-pc-extension.yml, validate-maintenance.yml에서 CI가 돌리는 세 개)
cd pc-extension/src
node tests/watch-later-selftest.mjs
node tests/static-integration-selftest.mjs
node tests/page-profile-regression-selftest.mjs
# 같은 폴더에 CI가 돌리지 않는 시험도 있음:
#   tests/page-profile-behavior-selftest.mjs, tests/blocklist-comment-selftest.mjs,
#   tests/watch-later-recovery-selftest.mjs, tests/watch-later-recovery-static-selftest.mjs,
#   tests/watch-later-safe-transaction-selftest.mjs
# 선택: JSDOM_DIR=/path/with/jsdom node pc-extension/dev-tests/content-dom-selftest.mjs  (pc-extension/README.md)

# 릴리스 설정 검사(validate-release-config.yml)
python3 -m json.tool .releaserc >/dev/null
python3 .github/scripts/set_gradle_version.py 9.8.7   # gradle.properties를 고침 — 시험 뒤 되돌릴 것

# 패치 컴파일(release.yml). 같은 상위 폴더에 MorpheApp/morphe-patches(v2.5.0),
# morphe-patcher(v2.8.2), morphe-patches-library(v2.3.3)를 나란히 두어야 settings.gradle.kts가 포함함
./gradlew :extensions:extension:compileReleaseJavaWithJavac :patches:compileKotlin --no-daemon
./gradlew :patches:generatePatchesList --no-daemon
```

- Gradle은 GitHub Packages(`maven.pkg.github.com/MorpheApp/registry`)에서 받으므로 `gpr.user`/`gpr.key` Gradle 속성이나 `GITHUB_ACTOR`/`GITHUB_TOKEN` 환경 변수가 필요하다(`settings.gradle.kts`).
- `npx semantic-release`는 로컬 시험용이 아니다. 태그·릴리스를 만든다.
- Android 기기 시험: 이 저장소에는 없다. 실제 폰에서 도는지는 다운스트림 `eternal-android-builds`가 게시 전 에뮬레이터에서 앱을 띄워 60초 살아 있는지 보는 단계로 막는다(8절).

## 4. 건드리면 안 되는 것

- `main`에 `patches/**`·`extensions/**` 등을 넣으면 곧바로 새 버전 태그·Release가 생기고(커밋 타입 `fix`/`feat`/`perf`/`bump` 등, `.releaserc` `releaseRules`), 이어서 비공개 빌드 저장소가 폰용 APK를 만들 수 있다(2절). 2026-12-04 Morphe 패치와 맞지 않는 조합이 폰에서 실행 즉시 죽은 기록이 있다(`eternal-android-builds/.github/workflows/build-android.yml` 주석, `git log` 9a3494a "call the Litho filter with the parameter type Morphe really uses").
- `sync-morphe-compat.yml`의 릴리스 시작 단계도 같은 길로 태그를 낸다(사람 없이). 잘못된 호환 목록을 막는 것은 이 저장소가 아니라 다운스트림의 게시 전 실행 확인이다(8절).
- `android-update-status.json`: 폰에 깔린 앱의 업데이트 알림이 `main`의 이 파일을 raw 주소로 12시간마다 읽는다(`EternalUpdateChecker.java` `STATUS_URL`, `CHECK_INTERVAL_MS`). `main`에서 바꾸면 사용자에게 바로 보인다.
- `release.yml`의 Morphe 입력 고정 태그(`v2.5.0`, `v2.8.2`, `v2.3.3`)는 "함께, 의도적으로 올릴 것"이라고 적혀 있다(`release.yml` 주석).
- 태그·Release 삭제 금지: 다운스트림 빌드가 `releases/latest`와 태그 경로를 직접 읽는다. 복구 단계는 태그와 `gradle.properties` 버전이 다르면 거부한다(`release.yml` "Recover ..." 단계).
- PC 확장의 Watch Later 정리 기능은 YouTube "나중에 볼 동영상" 항목을 실제로 지운다(`ACTION_REMOVE_VIDEO`, `pc-extension/README.md`). 기본값(자동 정리 끔, 진행률 모르면 안 지움)을 바꾸는 변경은 사용자 데이터 삭제로 이어진다.
- 비밀값: 앱·확장은 사용자가 입력한 Eternal API 토큰을 Bearer로 보낸다(`EternalHistoryClient.java` `API_TOKEN`). 저장소는 공개이므로 토큰·Worker 주소·기록을 커밋하지 말 것(README.md "Keep it public; the repository contains no Eternal token or private history").
- 과금: 코드에서 확인된 유료 호출 없음. Actions 실행 시간과 사용자 Cloudflare D1 쓰기량(진행률은 5% 단위로 묶어 씀, README.md)이 있다.

## 5. 되돌리는 방법

- 릴리스: semantic-release는 앞으로만 버전을 올린다. 잘못된 릴리스는 `git revert` 커밋을 `fix:` 타입으로 `main`에 넣어 새 패치 버전을 내는 것이 코드상 가능한 길이다(`.releaserc`). 이전 버전을 다시 "최신"으로 만드는 절차는 확인 못 함.
- PC 확장: Release는 불변으로 다루며(이미 있으면 내용 동일 여부만 확인), `pc-extension/src/manifest.json`의 `version`을 올려야 새로 나간다(`release-pc-extension.yml` "Publish new stable PC release or verify existing release immutability"). 추정: 브랜치 이름(`fix-pc-v01018-safe-rollback` 등)으로 보아 PC 쪽 롤백도 새 버전으로 내 왔다. 문서화된 절차는 확인 못 함.
- 호환 버전 자동 동기화 커밋이 잘못됐으면 revert해도 6시간 뒤 `sync-morphe-compat.yml`이 다시 같은 값을 쓴다(이제 릴리스까지 시작한다). 먼저 저장소 변수 `MORPHE_COMPAT_SYNC=off`로 끈 뒤 revert하거나 스크립트(`.github/scripts/sync_morphe_compat.py`)를 고친다.
- sync→release 자동 시작만 되돌리기: d7d02e6 커밋을 revert(그러면 12-12 이전처럼 sync 커밋이 다음 사람 push 때까지 태그 없이 남음).

## 6. 환경 변수·시크릿 이름

| 이름 | 어디서 쓰는지 |
|---|---|
| `GITHUB_TOKEN` (기본 Actions 토큰, `secrets.GITHUB_TOKEN`) | `release.yml`(Gradle 패키지 받기·semantic-release·Release 복구), `sync-morphe-compat.yml`(push·`gh workflow run`), `open_pull_request.yml`, 그 밖의 워크플로 — 저장소가 따로 등록한 시크릿은 워크플로에서 쓰지 않음 |
| `GITHUB_ACTOR` | `release.yml`, `settings.gradle.kts`(GitHub Packages 사용자 이름) |
| `gpr.user`, `gpr.key` (Gradle 속성) | `settings.gradle.kts` — 로컬에서 `GITHUB_ACTOR`/`GITHUB_TOKEN` 대신 |
| `GH_TOKEN` | `release.yml` 복구 단계, `release-pc-extension.yml`, `sync-morphe-compat.yml` 릴리스 시작 단계 등 `gh` CLI |
| `MORPHE_COMPAT_SYNC` (저장소 변수, 시크릿 아님) | `sync-morphe-compat.yml` — `off`면 동기화·릴리스 시작 전체를 건너뜀 |
| `JSDOM_DIR` | `pc-extension/dev-tests/content-dom-selftest.mjs` |
| `API_TOKEN` (앱 설정, 환경 변수 아님) | `EternalHistorySettings.API_TOKEN` — 사용자가 앱에 넣는 Eternal 토큰 |

## 7. 지금 실패 중인 워크플로·눈에 띄는 문제

- `main`에서 실패 중인 워크플로: 없음. `release.yml`(2026-12-05, 12-12 workflow_dispatch 시험 실행도 성공·새 태그 없음), `sync-morphe-compat.yml`(2026-12-12), `monitor-android-updates.yml`(2026-12-11) 최근 실행 성공(Actions API).
- 마지막 실행이 실패인 워크플로는 모두 `main` 밖 브랜치 것이다: `analyze-litho-alpha`, `analyze-litho-style`, `analyze-youtube-views`, `test-server-patch`, `validate-android-targets`(모두 `fix/pc-v0.11.1`, 2026-11-15), `open_pull_request`(`dev`, 2026-10-10), `apply-*`·`align-*`(2026-10-28).
- `android-update-status.json`이 오래됐다: `eternal_patches` v1.10.6, YouTube 21.20.405, Morphe v1.48.0으로 적혀 있는데 최신 릴리스는 v1.11.1이고 지원 버전은 21.35.448까지다(`android-update-status.json`, `EternalHistoryPatch.kt` `MORPHE_COMPAT`, 릴리스 API). 이 파일을 읽는 앱 업데이트 알림이 최신 빌드를 알리지 못할 수 있다. 이 파일을 저절로 갱신하는 워크플로는 없다(사람 손, 8절).
- (고쳐짐) 12-12 전에는 `sync-morphe-compat.yml`이 기본 `GITHUB_TOKEN`으로 push해 `release.yml`이 돌지 않았고, 호환 변경(예: 2026-12-04 `2ec98ee`)이 다음 사람 push(12-05 PR #65 → v1.11.1)까지 릴리스에 안 들어갔다. d7d02e6부터 sync 워크플로가 릴리스를 직접 시작한다(PR #67의 'PR을 여는 방식'은 사람이 병합해야 해서 닫음). 실제 Morphe 목록 변경 → 새 태그까지 저절로 가는 것은 다음 Morphe 정식 목록 변경 때 처음 증명된다(지금은 시작 경로만 시험됨).
- `dev`는 `main`과 기록이 이어지지 않아 Dependabot PR(#55, #56, #62, #63, #64, 모두 `dev` 대상)이 `main`에 닿지 않는다(GitHub API).
- 열린 PR 17개가 2026-10-27~12-01부터 남아 있다(GitHub API).
- README 상단 "v0.2.0 source overlay", "Not implemented yet: Dimming", "Intended publishing flow" 절은 현재 상태(v1.11.1, PC 확장의 흐림 모드 있음)와 맞지 않는다(README.md, `pc-extension/README.md`).

## 8. 사람 손이 남는 곳·안전장치(운영자가 아는 것)

- **새 YouTube 판 호환**: 사람 손 없음 — Morphe 정식 목록이 바뀌면 sync가 목록을 쓰고 릴리스를 시작한다(2절). 다운스트림 `eternal-android-builds`는 자기 기준으로 Morphe 판을 고르고(새 Morphe 판은 바로 쓰지 않고 늦게 채택), **게시 전 에뮬레이터에서 앱을 띄워 60초 살아 있어야** APK를 내며, 폰의 Eternal 업데이터는 설치 뒤 실행 확인에 실패하면 이전 판으로 되돌린다. 그래서 잘못된 호환 판이 목록에 들어가도 폰 앱이 죽은 채 남지 않게 되어 있다(그 저장소의 `build-android.yml`·업데이터 소스).
- **남는 사람 손**: ① `release.yml`의 Morphe 입력 고정 태그 3개를 함께 올리기(Morphe 큰 판이 바뀔 때) ② `android-update-status.json` 갱신 ③ `dev`/Dependabot 정리. 셋 다 지금 무인으로 돌지 않으며, ①을 안 하면 새 Morphe API에 맞지 않는 패치가 컴파일 단계에서 실패한다(릴리스 안 나옴 → 폰은 옛 판 유지).
