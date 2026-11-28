# SnapGuard 로컬 판정 서버

확장이 YouTube 선행 버퍼에서 꺼낸 0.5초 틱(소리 + 프레임 1장)을 받아, 파이썬 모델로 점수를 매겨 돌려준다.
모델 경량화·JS 이식 없이 학습 때 쓴 파이썬 코드를 그대로 쓰기 위한 데모·실험용 구조다 (배포용은 브라우저 단독으로 옮길 예정).

```
[크롬 확장]  선행 버퍼 캡처 → 0.5초 격자 틱 (학습 ETL ffmpeg fps=2와 같은 프레임 선택)
     │  MAIN → bridge → background → POST http://127.0.0.1:8765/v1/ticks
     ▼
[이 서버]   Engine.new_session() → Session.push(tick) → 점수
     │
[크롬 확장]  점수 ≥ 기준(또는 alert=True)인 틱마다 차단 구간 예약 → 재생이 오면 차단
```

## 실행

```sh
cd server
pip install -r requirements.txt          # numpy (모델 쪽 의존성은 모델이 추가)
python -m snapguard_server               # 연결 확인용 가짜 모델(dummy)
python -m snapguard_server --engine m4_engine:create   # 실제 모델: 모듈:함수 (함수가 Engine을 돌려줌)
```

확장 팝업에서 **판정 → 로컬 서버**를 고르면 탭이 새로고침되고 서버로 판정한다.
상태 줄에 `로컬 서버 <engine 이름> · <처리 ms>`가 보이면 연결된 것이다. 서버가 꺼져 있으면 `server-unreachable`.

## 모델 붙이기 (민재 작업 범위)

[`snapguard_server/engine.py`](snapguard_server/engine.py)의 `Engine`, `Session`만 구현하면 된다. 서버·확장 쪽은 건드릴 필요 없다.
예시는 [`dummy.py`](snapguard_server/dummy.py).

```python
from snapguard_server.engine import Engine, Session, SessionInfo, Score, Tick

class M4Session(Session):
    def __init__(self, models, info: SessionInfo): ...      # 영상 하나 동안 유지되는 상태 (링버퍼, GRU hidden, EMA 등)
    def push(self, tick: Tick) -> list[Score]:
        # tick.t            격자 시각 (0.0, 0.5, ...)
        # tick.audio        [t, t+0.5) 모노 float32, 22050Hz → 11025샘플
        # tick.frame        uint8 (H, W, 3) RGB, 최대 320x180 (가로세로비 유지)
        # 미래 8틱을 보는 모델이면 t+4.0 틱이 들어왔을 때 t의 점수를 돌려준다
        return [Score(t=..., score=..., alert=None)]

class M4Engine(Engine):
    name = "m4-ensemble-v1"
    lookahead_ticks = 8
    default_threshold = 0.275
    def __init__(self): ...                                  # 체크포인트·onnx 로딩 (한 번)
    def new_session(self, info: SessionInfo) -> Session:   # info.duration: 영상 전체 길이(초) 또는 None
        return M4Session(self.models, info)

def create() -> Engine:
    return M4Engine()
```

- 틱은 시간 순서대로, 빠짐없이 온다. 탐색·영상 전환·끊김이 생기면 서버가 새 Session을 만든다.
- `Score.alert`: 모델이 EMA + 피크 검출까지 해서 "여기가 점프스케어"를 직접 정하면 True/False로 준다. None이면 확장이 `score >= 기준`으로 판단한다.
- 점수가 늦게 나올수록 보호 여유가 줄어든다. 확장은 재생 위치보다 보통 15초 이상(최소 약 4초) 앞서 틱을 보내므로 미래 8틱(4초)까지는 괜찮다.
- 16kHz가 필요하면 Session 안에서 리샘플한다. 프레임 크기를 바꿔야 하면 `src/shared/constants.ts`의 `CAPTURE_MAX_WIDTH/HEIGHT`를 바꾼다.

## API

`GET /v1/health` → `{"ok": true, "api": 1, "engine": "...", "lookahead_ticks": 2, "default_threshold": 0.5}`

`POST /v1/ticks`

```json
{
  "session": "videoId:epoch:리셋번호:난수",
  "video_id": "Y-rmzh0PI3c",
  "duration": 634.5,
  "ticks": [
    { "t": 12.5, "sample_rate": 22050, "audio": "<base64 float32 little-endian 모노 11025개>",
      "frame": { "width": 320, "height": 134, "format": "rgba", "time": 12.708, "data": "<base64 RGBA>" } }
  ]
}
```

응답: `{"scores": [{"t": 11.5, "score": 0.03, "alert": null}], "restarted": false, "ms": 0.1, "engine": "...", "lookahead_ticks": 2, "default_threshold": 0.5}`

## 보안

- `127.0.0.1`에만 열린다.
- `Origin`이 `chrome-extension://`가 아니면 거절한다. 다른 웹사이트가 브라우저에서 이 서버를 부르는 것을 막는다.
- `Host`가 `127.0.0.1:포트`나 `localhost:포트`가 아니면 거절한다 (DNS 리바인딩 방지).
- `Origin`이 없는 요청(curl, 테스트)은 기본 허용이다. `--require-origin`으로 막을 수 있다.
- 요청 로그를 남기지 않는다. 받은 소리·프레임은 점수 계산에만 쓰고 저장하지 않는다.
- 남은 한계: 같은 컴퓨터의 다른 프로그램은 요청을 흉내낼 수 있다. 다만 점수를 받는 것 말고 할 수 있는 일은 없다.

## 테스트

```sh
python -m unittest discover -s tests -v            # 서버 단위 테스트 (가짜 모델)
python -m snapguard_server &                       # 서버를 켠 채로
cd .. && ENGINE=server UNMUTED=1 node scripts/e2e-youtube.mjs   # 실제 YouTube에서 서버 판정 → 차단 확인
```
