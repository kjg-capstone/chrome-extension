# SnapGuard · YouTube 점프스케어 차단 확장 프로그램

SnapGuard는 YouTube에서 점프스케어가 나오기 직전에 **소리를 끄거나 화면을 흐리게** 하는 Chrome 확장 프로그램입니다. 미리 불러온 영상에서 차단할 구간을 찾아두고, 해당 구간이 끝나면 소리와 화면을 원래 상태로 되돌립니다.

## 1분 데모

https://github.com/user-attachments/assets/ab8020cd-b709-42ea-a808-50b9d5d8b314

**00:12**와 **00:50**부터 화면이 흐려지고 소리가 꺼지는 과정을 볼 수 있습니다. 오른쪽 그래프의 흰색 세로선은 현재 재생 위치를 나타냅니다.

## 설치 및 사용

Chrome과 Node.js 24 환경에서 확인했습니다. 기본 모드는 별도 서버 없이 실행할 수 있습니다.

```sh
git clone https://github.com/kjg-capstone/chrome-extension.git
cd chrome-extension
npm ci
npm run build
```

1. Chrome 주소창에 `chrome://extensions`를 입력하고 **개발자 모드**를 켭니다.
2. **압축해제된 확장 프로그램을 로드합니다**를 눌러 빌드로 생성된 `dist/` 폴더를 선택합니다.
3. YouTube 영상 페이지를 열거나 새로고침합니다. 플레이어 설정에 **안정적인 볼륨**이 있다면 꺼 주세요. 음량 변화가 줄어들면 탐지 점수가 낮아질 수 있습니다.
4. SnapGuard 팝업의 **차단 방식**에서 음소거와 화면 가리기를 각각 또는 함께 선택합니다. 팝업에서 보호 상태와 예약된 구간 수를 확인할 수 있습니다.

## 동작 원리

1. [선행 버퍼 분석](packages/media-pipeline) — YouTube가 미리 받은 데이터를 WebCodecs로 디코딩해 0.5초마다 오디오와 영상 프레임 한 장을 추출합니다.
2. [점프스케어 탐지](src/main/index.ts) — 팝업에서 선택한 판정기가 각 시점의 점수를 계산합니다.
3. [차단 예약과 해제](src/protect) — 점수가 기준 이상인 시점의 1초 전부터 1.5초 후까지 차단합니다. 겹치는 구간은 합칩니다.

| 팝업의 판정 옵션 | 탐지 방법 | 실행 환경 |
| --- | --- | --- |
| **확장 내장 모델** (기본) | 갑작스러운 음량 증가와 화면 변화를 함께 감지하는 [규칙 기반 판정기](src/detector/rule.ts) | Chrome |
| **로컬 서버** (M4) | LightGBM과 BiGRU의 출력 점수를 결합한 [앙상블 모델](server/snapguard_m4/engine.py) | Python 서버와 별도 모델 파일 |

두 모드 모두 영상과 소리를 사용자 컴퓨터에서 처리하며 미디어 파일을 저장하지 않습니다. 재생을 시작하거나 구간을 건너뛴 직후에는 미리 받은 데이터가 부족해 차단이 늦어질 수 있습니다.

<details>
<summary>M4 로컬 서버 실행 방법</summary>

모델 가중치와 전처리 파일은 이 저장소에 포함되어 있지 않습니다. 별도 모델 번들이 있다면 `server/bundle/` 아래에 `checkpoints/`와 `derived/` 등이 오도록 압축을 풉니다.

**macOS** (Apple Silicon, Python 3.13)

```sh
cd server
sh setup_m4.sh
.venv/bin/python -m snapguard_server --engine snapguard_m4:create
```

**Windows** (PowerShell, 미검증)

```powershell
cd server
py -3.13 -m venv .venv
.venv\Scripts\pip install -r requirements.txt -r requirements-m4.txt
.venv\Scripts\python -m snapguard_server --engine snapguard_m4:create
```

서버를 실행한 상태에서 팝업의 **판정 → 로컬 서버**를 선택하고 **모델 기본 기준 사용**을 켭니다. 탭이 새로고침된 후 판정기에 `m4-ensemble-v1`이 표시되면 연결된 것입니다.

</details>

## M4 모델 평가

공포 영상 250편에서 AI가 표시한 점프스케어 229건 중 113건을 탐지했습니다. 영상 단위 5겹 교차검증을 사용했으며, 점프스케어 시작 1.5초 전부터 2초 후까지의 탐지 결과를 정답과 일대일로 연결했습니다.

| Event F1 | 정밀도 | 재현율 | 10분당 오탐 |
| ---: | ---: | ---: | ---: |
| **0.498** | 0.502 | 0.493 | 0.47회 |

학습에 쓰지 않은 외부 영상 7편 중 1편에서만 점프스케어 구간의 점수가 기본 차단 기준을 넘었습니다. 새로운 영상에서의 탐지 성능은 추가 검증이 필요합니다.
