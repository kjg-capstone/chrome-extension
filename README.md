# SnapGuard 크롬 확장

YouTube가 재생보다 앞서 받아 둔 **선행 버퍼**를 분석해, 점프스케어가 화면에 나오기 전에 소리를 끄거나 화면을 가린다.
선행 버퍼 추출은 [`packages/media-pipeline`](packages/media-pipeline)이 맡는다.
(원래 별도 저장소 kjg-capstone/media-pipeline이었고, 2026-11-25에 커밋 기록째 이 저장소로 합쳤다.)

> 상태 (2026-11-30): **민재 M4_Ensemble 모델을 로컬 서버로 붙여 실제 YouTube 에서 판정·차단까지 동작한다.**
> 실제 Chrome 에서 직접 판정을 확인했다. 영상 코덱은 AV1·VP9·H.264, 소리는 Opus·AAC 를 처리한다.
> 서버 없이 쓰는 내장 판정기는 아직 임시 규칙(`rule-v0`)이다. 모델·피처 계약은 [docs/model-contract.md](docs/model-contract.md).

## 팀원 로컬 실행 (M4 모델로 판정)

코드는 이 저장소, 모델 파일은 **드라이브의 `snapguard-m4-bundle.zip`** (약 34MB, 팀 공유 폴더 [링크는 팀 채팅 참고]).
번들에는 민재 모델 가중치·학습 코드 함수·전처리 값(`derived/`)이 들어 있다. 영상·소리 파일은 없다.
**팀 밖으로 공유하지 않는다** (공개 링크 금지). 저장소에도 올리지 않는다 (`.gitignore` 의 `server/bundle/`).

준비물: Chrome, Node.js (24에서 확인), Python 3.13 (3.13.2에서 확인)

### 1. 확장 빌드·설치 (공통)

```sh
git clone https://github.com/kjg-capstone/chrome-extension.git
cd chrome-extension
npm install && npm run build                       # dist/ 생성
```

Chrome → `chrome://extensions` → 개발자 모드 켜기 → "압축해제된 확장 프로그램 로드" → `dist/` 폴더

### 2. 서버 설치·실행

드라이브에서 받은 `snapguard-m4-bundle.zip` 을 `server/` 안에 푼다 → `server/bundle/checkpoints/` … 가 생기면 맞다.

macOS (Apple Silicon에서 확인):

```sh
cd server
unzip ~/Downloads/snapguard-m4-bundle.zip           # server/bundle/ 생성
sh setup_m4.sh                                     # .venv + 패키지 + lightgbm/torch 충돌 해결. 마지막에 "M4 환경 OK"
.venv/bin/python -m snapguard_server --engine snapguard_m4:create
```

Windows (PowerShell, **아직 직접 확인 못 함**. `setup_m4.sh` 의 충돌 해결은 macOS 전용이라 Windows 에서는 건너뛴다):

```powershell
cd server
Expand-Archive $HOME\Downloads\snapguard-m4-bundle.zip -DestinationPath .
py -3.13 -m venv .venv
.venv\Scripts\pip install -r requirements.txt -r requirements-m4.txt
.venv\Scripts\python -m snapguard_server --engine snapguard_m4:create
```

- 켜지는 데 20초쯤 걸린다 (모델 5 fold 로딩). `SnapGuard 로컬 서버: http://127.0.0.1:8765 engine=m4-ensemble-v1 (fold 0,1,2,3,4)` 가 보이면 준비 끝
- 확인: 브라우저에서 `http://127.0.0.1:8765/v1/health` → `"ok": true`
- 번들이 제대로 풀렸는지: `SNAPGUARD_M4_FOLDS=0 .venv/bin/python -m unittest tests.test_m4` (Windows 는 `.venv\Scripts\python`, 환경 변수는 `$env:SNAPGUARD_M4_FOLDS="0"`)

### 3. 써 보기

1. 확장 팝업에서 **판정 → 로컬 서버**, 기준은 비워 둠 (모델 기준 0.275). 탭이 새로고침된다
2. YouTube 플레이어 설정(톱니바퀴)에서 **안정적인 볼륨 끄기** (켜져 있으면 점수가 낮게 나온다. 아래 원인 2 참고)
3. 영상을 **처음부터** 재생. 상태 줄에 `로컬 서버 m4-ensemble-v1 …` 이 보이면 연결된 것
   - 예: `-712lIK9DE8` 235초·439초, `ajlumNR36_c` 59초 에서 음소거 + 블러
   - 시작·건너뛰기 직후 몇 초는 선행 데이터가 없어 보호되지 않는다. 화질을 직접 바꾸면 처음부터 다시 쌓는다

문제가 생기면: 상태 줄이 `server-unreachable` → 서버가 꺼져 있음. 점수가 안 쌓임 → 서버 창의 오류 확인.
진단 로그가 필요하면 서버를 `SNAPGUARD_LOG_SCORES=1` 로 켠다 (점수·입력 요약 숫자만 찍힘).

### 번들을 처음부터 만들 때 (보통은 필요 없음)

민재 핸드오프 번들 → `server/bundle/`, 그다음 민재 전체 압축본(Data_analyze_jump_scare.zip)에서 M4_Final 전처리 값을 뽑는다.

```sh
cd server
.venv/bin/python -m snapguard_m4.refit <압축 푼 곳>/Data_analyze_jump_scare/new_version   # → bundle/derived/
```

드라이브용 압축은 `server/` 에서 `zip -qr -X snapguard-m4-bundle.zip bundle -x '*/__pycache__/*' '*.pyc' '*/.DS_Store'`.

## M4 연결 결과 (2026-11-30)

| 확인 | 결과 |
|---|---|
| 민재 학습 피처를 그대로 넣었을 때 기준 점수와 | 상관 0.9992, 0.275 넘는 11틱 전부 일치 |
| 실제 YouTube 디코딩부터 (기준 영상 541초) | 상관 0.998, 평균 절대 차이 0.0012, 점프스케어 두 구간 일치 (1틱 추가) |
| 파생 피처 24개 vs 학습 CSV 250편 | 오차 0 |
| M4_Final 전처리 다시 맞춘 값 vs 민재 OOF 예측 | 최대 차이 5e-5 (5 fold) |
| 확장 e2e, 서버 판정 (VP9 영상 앞 30초) | 점수 53개, 요청당 약 400ms, 선행 36초, 잘못 막음 0 |
| 실제 Chrome 직접 테스트 | 판정·차단 정상 |

- 점수는 8.5초(17틱) 늦게 나오지만 확장이 재생보다 10초 이상 앞서 처리해 차단 시점은 맞다.
- 남은 과제는 **모델 일반화**: 민재 학습에 안 쓴 CC 영상 7편 중 기준 0.275 를 넘은 건 1편 (점프스케어 시점에 최고점이지만 0.1~0.26 인 영상이 있음).
- 자세한 내용은 [server/README.md](server/README.md).

### `ajlumNR36_c`(59초)를 실제 Chrome에서 못 막은 원인 (2026-11-30)

1. **화질 자동 전환 때 캡처가 리셋됨** → 고침. YouTube가 화질을 바꿀 때마다 새 초기화 세그먼트를 붙이는데,
   media-pipeline이 이를 "트랙이 바뀜"으로 보고 받아 둔 데이터를 모두 버렸다 (실제 로그: 19.5~33.5초 틱이 통째로 빠지고 세션 재시작).
   이제 같은 종류 트랙의 새 초기화는 이어 받고, 샘플마다 자기 설정을 들고 있어 구간 안에서 화질이 바뀌면 디코더를 다시 설정한다.
   YouTube가 앞쪽 버퍼를 다른 화질로 다시 붙이면 MSE 처럼 겹친 부분을 바꿔 끼운다 (`remove`·`abort` 도 리셋하지 않음).
2. **안정적인 볼륨(DRC) 소리** → 사용자 설정. YouTube의 '안정적인 볼륨'이 켜져 있으면 동적 범위를 압축한 별도 오디오 트랙(`251-drc` 등)이 온다.
   확장이 받은 소리는 DRC 트랙과 틱 RMS 평균 차이 0.0001로 일치, 일반 트랙과는 조용한 구간에서 2~6배 차이.
   모델은 일반 트랙으로 학습돼서 같은 영상의 59.5초 점수가 0.356(일반) → 0.279(DRC)로 떨어진다. 실제 Chrome 기록 0.273 (기준 0.275 바로 아래).
   화질은 영향이 거의 없다 (144p~1080p 모두 0.35~0.36).

## 구조

```
packages/media-pipeline/   선행 버퍼 추출 모듈 (MSE 훅·fMP4/WebM 파싱·WebCodecs 디코딩). 자체 README·테스트 있음
src/                       확장 본체 (아래)
static/                    manifest.json, popup.html, models/
server/                    로컬 판정 서버 (파이썬). snapguard_m4/ = 민재 M4_Ensemble 엔진. 팝업에서 "판정 → 로컬 서버". server/README.md
tools/                     export_model.py (모델 → model.json), reference_features.py (피처 파이썬 기준 구현)
```

```
[YouTube 페이지 · MAIN world, document_start]  src/main/index.ts
  media-pipeline            2초 구간을 1.9초마다 (0.1초 겹침), 최대 320x180, 22,050Hz. AV1·VP9·H.264 / Opus·AAC
   → stream/assembler.ts    학습 데이터와 같은 0.5초 격자 틱으로 정렬 (ffmpeg fps=2 프레임 선택 규칙 재현)
   → features/              피처 묶음(FeatureGroup)별 계산. 지금은 ETL v1 18개
   → detector/              Detector 인터페이스. rule-v0(임시) 또는 model.json(트리 앙상블)
   → protect/plan.ts        점수 ≥ 기준인 틱 t마다 [t−1초, t+1.5초] 차단 구간 예약
   → protect/scheduler.ts   재생 위치가 구간에 들어가면 소리 끄기·블러, 나가면 되돌림
   → debug/                 점수 그래프 오버레이, 피처 CSV 저장
[ISOLATED]   src/bridge.ts       설정·모델·상태 중계 (영상·소리 데이터는 다루지 않음)
[background] src/background.ts   모델 파일 읽기, 탭별 배지
[popup]      src/popup/          켜기·차단 방식·민감도·디버그·CSV 저장
```

내장 판정기 모드에서 영상 프레임과 PCM은 MAIN world 밖으로 나가지 않는다. 파일로 저장하지도 않는다 (피처 CSV 저장은 사용자가 누를 때만, 숫자만).

**로컬 서버 모드** (`server/`): 틱마다 0.5초 소리와 고른 프레임 1장을 MAIN → bridge(전용 이벤트) → background → `http://127.0.0.1:8765`로 보내고 점수만 받는다.
같은 컴퓨터 밖으로는 나가지 않고, 서버는 크롬 확장 origin의 요청만 받는다.
(`window.postMessage`는 YouTube 자체 리스너도 받기 때문에 쓰지 않는다.)

## 빌드와 설치

```sh
npm install
npm run build      # dist/ 생성 (packages/media-pipeline/src 를 직접 번들하므로 따로 빌드할 필요 없음)
```

media-pipeline 자체 테스트는 그 폴더에서 따로 돌린다: `cd packages/media-pipeline && npm ci && npm run check`

크롬 → 확장 프로그램 관리 → 개발자 모드 → "압축해제된 확장 프로그램을 로드합니다" → `dist/` 선택.
YouTube 영상을 **새로 열거나 새로고침**해야 동작한다 (초기 세그먼트를 처음부터 잡아야 함).

모델을 바꿀 때: `static/models/model.json` 교체 → `npm run build` → 확장 새로고침 → 영상 새로고침.

## 테스트

```sh
PYTHON=/path/to/python npm run check   # numpy, pandas, scikit-learn 이 있는 파이썬
node scripts/e2e-youtube.mjs           # 실제 YouTube에서 차단·해제 확인 (npx playwright install chromium 필요)
UNMUTED=1 node scripts/e2e-youtube.mjs # 소리 켠 채 재생해 음소거 동작까지 확인
ENGINE=server THRESHOLD=model UNMUTED=1 node scripts/e2e-youtube.mjs -712lIK9DE8 30   # 로컬 서버(M4) 판정, 모델 기준
# 옵션: START=초 (그 위치부터) · HEADED=1 (창 띄움) · TRACE=1 (1초마다 상태·점수 수 + 파이프라인 리셋 기록) · STABLE_VOLUME=off (안정적인 볼륨 끄기) · QUALITY="tiny@8,hd720@16" (그 초에 화질 강제 변경)
cd packages/media-pipeline && NO_EXPORT=1 FORCE_CODEC=h264 node scripts/youtube-check.mjs   # 실제 Chrome 에서 코덱 경로 (h264|vp9|av1)
```

자동화 브라우저에서는 YouTube 가 앞부분 약 60초까지만 재생한다 (확장 없이도 같음). 뒤쪽 점프스케어는 Chrome 에서 직접 확인한다.

2026-11-25 실행 결과 (공개 비DRM 영상 `Y-rmzh0PI3c`, 40초 재생, 임시 판정기·기준 0.05로 일부러 자주 차단):
선행 약 32초 확보, 틱 107개, 틱 처리 p50 2.1ms·최대 3.9ms, 차단 구간 안 235개 관찰 중 235개 차단(음소거+블러), 구간 밖 차단 0개, 재생 오류 없음.
첫 실행 1회는 YouTube 플레이어 오류("문제가 발생했습니다")로 재생이 멈췄고, 같은 조건 재실행·확장 없이 실행에서는 재현되지 않았다.

### 선행 버퍼 = 실제 재생 장면 검증 (`scripts/verify-alignment.mjs`)

확장이 미리 꺼낸 프레임·소리를, 재생이 그 시각에 왔을 때 `<video>`가 실제로 낸 프레임(`requestVideoFrameCallback`)·소리(`captureStream`)와 페이지 메모리 안에서 비교한다. 숫자만 출력하고 아무것도 저장하지 않는다.

```sh
node scripts/verify-alignment.mjs [videoId] [재생 초] [탐색 위치 초] [탐색 후 재생 초]
```

2026-11-26 결과:

| 영상 | 같은 타임스탬프 프레임 쌍 | 픽셀 상관 (최소) | 최적 시간 어긋남 | 보이기 전 확보 (최소 / 중앙) | 소리 어긋남 |
|---|---|---|---|---|---|
| `Y-rmzh0PI3c` (24fps, 2.39:1, 35초 재생 후 8초로 탐색 → 30초 재생) | 1,418 | 0.99974 | 0초 | 5.3초 / 16.4초 | +0.04초 |
| `Y-rmzh0PI3c` (60초 재생) | 901 | 0.99974 | 0초 | 4.4초 / 17.2초 | +0.03초 |
| `aqz-KE-bpKQ` (60fps, 16:9, 40초 재생) | 1,050 | 0.99975 | 0초 | 3.9초 / 17.2초 | +0.03초 |

- 미리 꺼낸 프레임의 타임스탬프가 실제 화면 프레임의 타임스탬프와 **정확히 같고(±2ms)**, 내용도 같다 (상관 0.9997 이상, 평균 밝기 차이 0.03/255).
- 모든 쌍이 화면에 나오기 **전에** 꺼내졌다 (실제 시각 기준 최소 3.9초 전). 최소값은 재생 시작 직후 구간이다.
- 소리는 10ms 크기 곡선 상호상관으로 +0.03~0.04초. 측정 방식(ScriptProcessor 1024샘플 버퍼, captureStream 지연)의 오차 범위이고, 0.5초 틱·1초 선행 차단보다 훨씬 작다.
- 반복 자동 실행 시 YouTube가 "문제가 발생했습니다"로 재생을 막는 경우가 있다. **확장 없이(`NOEXT=1`)도 똑같이 발생**하므로 확장 문제가 아니다 (로그인 없는 자동화 브라우저 제한으로 보임).

로컬 서버 모드 (2026-11-29, 가짜 모델 `dummy-loudness`, 기준 0.05, 소리 켜고 45초):
`Y-rmzh0PI3c`에서 서버 점수 105개 수신, 서버 처리 0.1ms, 차단 구간 안 323개 관찰 중 323개 차단, 구간 밖 차단 0개.
같은 날 반복 실행하자 약 40초 지점에서 YouTube "문제가 발생했습니다"가 났다. **내장 모드에서도 같은 시점에 똑같이 나서** 서버 모드 문제가 아니다.

| 테스트 | 확인하는 것 |
|---|---|
| `features-parity` | JS 피처 18개 == `tools/reference_features.py`(data_ETL.md 수식 파이썬 구현), 1e-9 이내 |
| `ffmpeg-frame-pick` | 학습 ETL의 ffmpeg `fps=2`가 고르는 프레임 == 확장의 선택 규칙 (24/29.97/25/60fps) |
| `assembler` | 겹치는 구간 → 끊김 없는 0.5초 틱, 탐색·끊김 시 리셋, 모노 평균·클리핑 |
| `model` | `tools/export_model.py` 결과의 JS 예측 == sklearn `predict_proba`, 파생 피처 문법, 차단 구간 합치기 |

## 알려진 한계

- 영상 코덱: AV1·VP9·H.264(AVC)·HEVC, 소리: Opus·AAC 지원 (2026-11-30). DRM·Worker MSE 영상은 보호 불가로 표시.
- 영상 시작·건너뛰기 직후 몇 초는 선행 데이터가 없어 보호 공백이 있다.
- 확장을 껐다 켜면 새로고침이 필요하다.
- **YouTube '안정적인 볼륨'이 켜져 있으면 점수가 낮아진다** (DRC 오디오, 위 원인 2). 지금은 사용자가 꺼야 한다.
  모델 쪽 해결책: DRC 트랙으로도 학습(증강)하거나 DRC 영향이 적은 피처로 바꾸기.
- 화질을 사람이 직접 바꾸면 YouTube가 플레이어를 새로 만들어(새 MediaSource) 선행 데이터를 다시 쌓는다. 자동 화질 전환은 끊기지 않는다.
- 학습(ffmpeg 480p→160x90)과 확장(브라우저 축소)의 영상 축소 방식이 달라 영상 피처 값이 조금 다를 수 있다.
  실제 영상으로 학습 CSV와 대조해야 한다 (팝업의 "피처 CSV 저장").
- 백그라운드 탭에서는 브라우저가 타이머를 늦춰 차단이 늦을 수 있다.
- 설정·명령 이벤트는 페이지 스크립트도 볼 수 있는 window 이벤트를 쓴다 (프로토타입 수준).
