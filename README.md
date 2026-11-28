# SnapGuard 크롬 확장

YouTube가 재생보다 앞서 받아 둔 **선행 버퍼**를 분석해, 점프스케어가 화면에 나오기 전에 소리를 끄거나 화면을 가린다.
선행 버퍼 추출은 [`packages/media-pipeline`](packages/media-pipeline)이 맡는다.
(원래 별도 저장소 kjg-capstone/media-pipeline이었고, 2026-11-25에 커밋 기록째 이 저장소로 합쳤다.)

> 상태: 확장 전체 흐름은 동작한다. **판정 모델과 피처는 아직 확정 전**이라 임시 규칙 판정기(`rule-v0`)와
> 현재 학습 데이터(train_250)의 18개 피처로 돌아간다. 모델·피처를 바꾸는 방법은 [docs/model-contract.md](docs/model-contract.md).

## 구조

```
packages/media-pipeline/   선행 버퍼 추출 모듈 (MSE 훅·fMP4/WebM 파싱·WebCodecs 디코딩). 자체 README·테스트 있음
src/                       확장 본체 (아래)
static/                    manifest.json, popup.html, models/
server/                    로컬 판정 서버 (파이썬). 팝업에서 "판정 → 로컬 서버"를 고르면 사용. server/README.md
tools/                     export_model.py (모델 → model.json), reference_features.py (피처 파이썬 기준 구현)
```

```
[YouTube 페이지 · MAIN world, document_start]  src/main/index.ts
  media-pipeline            2초 구간을 1.9초마다 (0.1초 겹침), 최대 320x180, 22,050Hz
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
```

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

- media-pipeline이 AV1 + Opus만 지원 → YouTube가 VP9/AVC를 주면 보호 불가로 표시.
- 영상 시작·건너뛰기 직후 몇 초는 선행 데이터가 없어 보호 공백이 있다.
- 확장을 껐다 켜면 새로고침이 필요하다.
- 학습(ffmpeg 480p→160x90)과 확장(브라우저 축소)의 영상 축소 방식이 달라 영상 피처 값이 조금 다를 수 있다.
  실제 영상으로 학습 CSV와 대조해야 한다 (팝업의 "피처 CSV 저장").
- 백그라운드 탭에서는 브라우저가 타이머를 늦춰 차단이 늦을 수 있다.
- 설정·명령 이벤트는 페이지 스크립트도 볼 수 있는 window 이벤트를 쓴다 (프로토타입 수준).
