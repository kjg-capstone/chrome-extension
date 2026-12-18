# SnapGuard - 선행 버퍼 기반 점프스케어 사전 차단 시스템 (크롬 확장 프로그램)
----------
## 프로젝트 배경 및 소개

공포 단편에서 점프스케어 직전의 정적은 긴장감을 만들고, 그 뒤 갑자기 튀어나오는 얼굴과 큰 효과음은 시청자에게 강한 충격을 줍니다. <br/>
공포물의 이야기와 분위기를 즐기고 싶어도 갑작스러운 자극 때문에 시청을 망설이는 사람이 있습니다. 영상 전체의 음량을 낮추거나 화면을 가리면 다른 장면까지 놓칠 수 있고, 사람이 직접 작성한 점프스케어 목록은 새로 올라오는 영상에 바로 대응하기 어렵습니다.

SnapGuard는 이 문제를 **스트리밍 플레이어의 선행 버퍼**로 해결합니다. <br/>
YouTube 플레이어가 미리 받아 둔 영상과 소리를 분석해 점프스케어가 재생되기 전에 음소거와 화면 흐림 효과를 예약합니다. 차단 구간에도 영상은 계속 재생되며, 구간이 끝나면 원래 설정으로 돌아갑니다. <br/>
분석에 사용하는 영상과 소리는 사용자 컴퓨터의 메모리에서 처리하고 별도 파일로 저장하지 않습니다.

-----------
## 과제 내용

본 프로젝트는 **데이터 구축·라벨링 파이프라인**, **점프스케어 탐지 모델**, **크롬 확장 기반 실시간 재생 제어**로 나누어 진행했습니다. 서양 크리처 공포 단편 250편, 총 39.46시간 분량의 영상에서 0.5초 단위로 284,081개의 분석 구간을 구성했습니다.

팀의 후속 모델 연구에서는 짧은 음향 변화와 긴 시간 흐름을 각각 학습하는 LightGBM과 양방향 GRU를 결합한 비대칭 앙상블을 설계했습니다.

**이 저장소와 아래 데모에서는 M4 앙상블을 로컬 서버에 연결해 재생을 제어합니다.** 크롬 확장은 MSE를 통해 플레이어에 전달되는 미디어 조각을 복사하고 WebCodecs로 디코딩합니다. 0.5초 분량의 오디오와 프레임 한 장을 묶어 로컬 서버에 전달하면, 서버가 각 시점의 탐지 점수를 반환합니다.

점프스케어를 감지한 시점의 **1초 전부터 1.5초 후까지** 차단을 예약하고, 겹치는 구간은 하나로 합칩니다. 사용자는 음소거와 화면 가리기를 각각 또는 함께 선택할 수 있습니다.

-----------
## 개발 언어

<img src="https://img.shields.io/badge/Python-3776AB?style=flat-square&logo=Python&logoColor=white"/> <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white"/> <img src="https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white"/> <img src="https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css3&logoColor=white"/>
<br/>

## 개발 도구 / 프레임워크

<img src="https://img.shields.io/badge/PyTorch-EE4C2C?style=flat-square&logo=pytorch&logoColor=white"/> <img src="https://img.shields.io/badge/LightGBM-02569B?style=flat-square&logoColor=white"/> <img src="https://img.shields.io/badge/scikit--learn-F7931E?style=flat-square&logo=scikitlearn&logoColor=white"/> <img src="https://img.shields.io/badge/Chrome%20Extension-4285F4?style=flat-square&logo=googlechrome&logoColor=white"/> <img src="https://img.shields.io/badge/Visual%20Studio%20Code-007ACC?style=flat-square&logo=Visual%20Studio%20Code&logoColor=white"/>

## 외부 라이브러리 및 백본

- [LightGBM](https://github.com/microsoft/LightGBM) - 순간 음향·물리 급변 탐지 트리 모델
- [PyTorch](https://pytorch.org/) - 양방향 GRU 시공간 신경망 및 자기지도 놀람 오차 학습
- [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) - 비명·숨소리·심장박동 등 12종 음향 이벤트 추출
- [Silero VAD](https://github.com/snakers4/silero-vad) - 대사 구간 및 침묵 지속 시간 추적
- [MobileNetV3](https://pytorch.org/vision/main/models/mobilenetv3.html) - 프레임의 시각적 특징 추출
- [W3C Media Source Extensions](https://www.w3.org/TR/media-source-2/) & [WebCodecs](https://www.w3.org/TR/webcodecs/) - 브라우저 선행 버퍼 캡처 및 메모리 내 디코딩

------
## 아키텍처

```mermaid
flowchart LR
    A["YouTube 선행 버퍼"] --> B["크롬 확장<br/>오디오·프레임 추출"]
    B --> C["내장 규칙 기반 판정기"]
    B --> D["로컬 서버<br/>M4 앙상블"]
    C --> E["차단 구간 예약"]
    D --> E
    E --> F["음소거·화면 흐림<br/>구간 종료 후 복원"]
```

<details>
<summary>M4 모델의 점수 계산 과정</summary>

```mermaid
flowchart LR
    A["음향·영상 피처"] --> B["LightGBM"]
    A --> C["양방향 GRU"]
    B --> D["7개 출력 점수로<br/>메타 피처 97개 구성"]
    C --> D
    D --> E["로지스틱 회귀와<br/>LightGBM 결합"]
    E --> F["점수 평활화"]
```

</details>

------
## 데모 영상

김정곽팀의 1분 시연 영상입니다. **00:12**, **00:25**, **00:50** 부근에서 화면과 소리가 차단되고 다시 복원되는 모습을 확인할 수 있습니다.

https://github.com/user-attachments/assets/ab8020cd-b709-42ea-a808-50b9d5d8b314

<details>
<summary>크롬 확장 프로그램 설치 및 사용 방법</summary>

Chrome과 Node.js 24 환경에서 확인했습니다. 기본 모드는 **확장 내장 모델**로, 별도 서버 없이 음량과 화면의 급격한 변화를 규칙에 따라 감지합니다.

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

재생을 시작하거나 다른 구간으로 이동한 직후에는 선행 버퍼가 충분히 쌓이지 않아 차단이 늦어질 수 있습니다.

</details>

<details>
<summary>데모와 같은 M4 로컬 서버 실행 방법</summary>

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

------
## 결과 및 향후 개발 계획

### 결과

시연에 사용한 **M4 앙상블**을 영상 단위 5겹 교차검증으로 평가했습니다. 250편에서 AI가 표시한 점프스케어 229건 중 113건을 탐지했습니다. 시작 시각 1.5초 전부터 2초 후까지의 탐지 결과를 정답과 일대일로 대응시켰습니다.

| Event F1 | 정밀도 | 재현율 | 10분당 오탐 |
| ---: | ---: | ---: | ---: |
| **0.498** | 0.502 | 0.493 | 0.47회 |

학습에 쓰지 않은 외부 영상 7편 중 1편에서만 점프스케어 구간의 점수가 기본 차단 기준을 넘었습니다. 새로운 영상에서의 탐지 성능은 추가 검증이 필요합니다.

### 라벨링 신뢰도 및 장르 일반화 확장

- 평가자 간 판정 기준을 구체화하고 AI만 표시한 구간을 재검수할 계획입니다.
- 다양한 장르와 문화권의 공포 영상을 추가해 새로운 영상에서도 탐지 성능이 유지되는지 확인할 계획입니다.

### 제어 시점 정밀화 및 브라우저 단독 경량 실행

- 실제 점프스케어 시작 시각과 브라우저에서 차단을 시작한 시각의 차이를 측정하고, 차단 강도에 따른 시청자 만족도를 평가할 계획입니다.
- M4 모델을 경량화해 로컬 서버 없이 크롬 확장 프로그램에서 직접 실행하는 방식을 검토하고 있습니다.

------
## 저장소 구조

```text
chrome-extension/
├── packages/media-pipeline/   # 선행 버퍼 수집 및 WebCodecs 디코딩
├── src/                       # 확장 프로그램 본체
│   ├── main/                  # 분석과 재생 제어 연동
│   ├── detector/              # 브라우저 내장 판정기
│   ├── protect/               # 차단 구간 예약, 적용 및 복원
│   └── popup/                 # 사용자 설정과 상태 표시
├── static/                    # Chrome Manifest V3 및 팝업 화면
├── server/                    # 로컬 판정 서버 및 M4 연동 코드
├── docs/                      # 모델 입력과 출력 규격
├── scripts/                   # 빌드 및 검증 스크립트
└── tests/                     # 피처 계산, 틱 조립, 모델 및 차단 로직 테스트
```
