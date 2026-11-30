"""18D 기본 피처 → 학습 CSV(trainGPU_v2.csv)의 42D로 가는 파생 피처 24개.

!!! 일부만 검증됨 !!!  (각 줄의 [일치]/[추정] 표시)
민재 번들에 이 24개를 만드는 코드가 없다 (extract_features.py 는 18D까지만, preprocess.py 는 jcut_proxy 하나만).
아래 식은 이름과 학습 통계(contracts/feature_spec_fold0.json 의 중앙값·IQR)에 맞춰 추정한 것이다.
민재가 원래 스크립트를 주면 이 파일을 그것으로 바꾸고 parity.py 로 대조해야 한다.

추정 근거 (fold0 학습 통계, log1p 열은 log1p 뒤 값):
- pre_*_mean_3s: 직전 6틱 평균. 중앙값이 현재값보다 조금 큼 (오른쪽 꼬리 분포의 이동평균)
- contrast_*: 현재값 / 직전 3초 평균. log1p 중앙값 0.59~0.66 → 비율 약 0.8~0.95
- av_flash_scream: hf_scream × |darkness_deriv|. 중앙값 2e-5 = 0.0106 × 0.0026 과 맞음
- av_desync_*: 1틱 앞(t+1) 값을 쓴다 (reports/eval_track_a.md: t+8 의 av_desync 가 t+9 의 visual_shock/rms_surge 를 포함)
- time_since_last_shock_peak: log1p 중앙값 2.44 → 약 10초
"""
from __future__ import annotations

from typing import Optional

import numpy as np
import pandas as pd

GATE = 0.005  # extract_features.NOISE_GATE_RMS
SHOCK_PEAK = 0.10  # 추정: visual_shock 이 이 값 이상이면 "충격 피크"

DERIVED_COLS = [
    "silence_duration_sec", "centroid_riser_3s", "centroid_riser_5s", "sub_bass_sustained_3s",
    "pre_rms_mean_3s", "contrast_rms", "contrast_hf",
    "abs_darkness_deriv", "abs_flow_deriv", "pre_vshock_mean_3s", "pre_darkness_mean_3s", "contrast_vshock",
    "av_shock_prod", "av_ewma_prod", "av_flash_scream", "relative_progress", "log_video_duration",
    "is_intro_15s", "is_outro_20s", "time_since_last_shock_peak",
    "av_desync_aud_lead", "av_desync_vis_lead", "av_simultaneous_ratio", "av_corr_5s",
]


def _pre_mean(s: pd.Series, n: int) -> pd.Series:
    """직전 n틱 평균 (현재 틱 제외). 첫 틱은 0.  [샘플 CSV 와 일치]"""
    return s.shift(1).rolling(n, min_periods=1).mean().fillna(0.0)


def _contrast(x: pd.Series, pre: pd.Series) -> pd.Series:
    """[샘플 CSV 와 일치] x / (직전 3초 평균 + 1e-4), 0~50"""
    return (x / (pre + 1e-4)).clip(0.0, 50.0)


def add_derived(df: pd.DataFrame, duration: Optional[float]) -> pd.DataFrame:
    """df: 한 영상의 0.5초 틱들 (timestamp_sec + 18D). 같은 영상 처음부터의 기록이어야 한다.

    [일치] = samples/yt_-712lIK9DE8_513d.csv 의 값과 오차 0 으로 확인. [추정] = 아직 다름 (민재 원본 코드 필요)
    """
    out = df.copy()
    t = out["timestamp_sec"].to_numpy(dtype=np.float64)
    rms = out["rms"]
    L = np.log1p

    # [추정] 무음 길이: rms < 0.02 가 이어진 시간 (상관 0.94)
    silent = (rms < 0.02).to_numpy()
    sil = np.zeros(len(out))
    run = None
    for i, s in enumerate(silent):
        run = (0.5 if run is None else run + 0.5) if s else None
        sil[i] = 0.0 if run is None else run
    out["silence_duration_sec"] = sil
    out["centroid_riser_3s"] = out["centroid_slope"].rolling(6, min_periods=1).sum()  # [일치]
    out["centroid_riser_5s"] = out["centroid_slope"].rolling(10, min_periods=1).sum()  # [일치]
    out["sub_bass_sustained_3s"] = out["sub_bass_ratio"].rolling(6, min_periods=1).mean()  # [일치]
    out["pre_rms_mean_3s"] = _pre_mean(rms, 6)  # [일치]
    out["contrast_rms"] = _contrast(rms, out["pre_rms_mean_3s"])  # [일치]
    out["contrast_hf"] = _contrast(out["hf_scream"], _pre_mean(out["hf_scream"], 6))  # [일치]

    # 영상 [모두 일치]
    out["abs_darkness_deriv"] = out["darkness_deriv"].abs()
    out["abs_flow_deriv"] = out["flow_deriv"].abs()
    out["pre_vshock_mean_3s"] = _pre_mean(out["visual_shock"], 6)
    out["pre_darkness_mean_3s"] = _pre_mean(out["darkness"], 6)
    out["contrast_vshock"] = _contrast(out["visual_shock"], out["pre_vshock_mean_3s"])

    # 교차·메타
    out["av_shock_prod"] = L(out["rms_surge"]) * L(out["visual_shock"])  # [일치]
    out["av_ewma_prod"] = out["ewma_diff_rms"].clip(lower=0.0) * out["ewma_diff_flow"].clip(lower=0.0)  # [일치]
    out["av_flash_scream"] = out["hf_scream"] * out["abs_darkness_deriv"]  # [일치]
    dur = float(duration) if duration and duration > 0 else float(t[-1] + 0.5 if len(t) else 1.0)
    out["relative_progress"] = np.clip(t / dur, 0.0, 1.0)  # [일치] (영상 길이를 알 때)
    out["log_video_duration"] = np.log1p(dur)  # [일치]
    out["is_intro_15s"] = (t <= 15.0).astype(np.float64)  # [일치]
    out["is_outro_20s"] = (t >= dur - 20.0).astype(np.float64)  # [일치]

    # [추정] 마지막 충격 피크 이후 시간, 최대 60초
    vs = out["visual_shock"].to_numpy(dtype=np.float64)
    since = np.zeros(len(out))
    last = None
    for i in range(len(out)):
        if vs[i] >= SHOCK_PEAK:
            last = t[i]
        since[i] = min(60.0, t[i] - (last if last is not None else t[0]))
    out["time_since_last_shock_peak"] = since

    # [추정] 1틱 선행 곱 (상관 0.94~0.96)
    out["av_desync_aud_lead"] = L(out["rms_surge"]) * L(out["visual_shock"].shift(-1).fillna(0.0))
    out["av_desync_vis_lead"] = L(out["visual_shock"]) * L(out["rms_surge"].shift(-1).fillna(0.0))
    # [추정] 동시/비동시 비율, 5초 상관
    dsum = out["av_desync_aud_lead"] + out["av_desync_vis_lead"]
    out["av_simultaneous_ratio"] = (out["av_shock_prod"] / (dsum + 1e-3)).clip(0.0, 5.0)
    out["av_corr_5s"] = out["rms_surge"].rolling(10, min_periods=2).corr(out["visual_shock"]).replace([np.inf, -np.inf], 0.0).fillna(0.0)

    return out
