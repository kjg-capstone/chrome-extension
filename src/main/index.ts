/**
 * MAIN world, document_start 에 주입되는 본체.
 * media-pipeline(선행 버퍼) → GridAssembler(0.5초 격자) → FeatureExtractor → Detector → ProtectionPlan → Scheduler
 * 영상·소리 데이터는 이 world 밖으로 나가지 않는다. 밖(bridge)과는 설정·명령·상태 JSON 문자열만 주고받는다.
 */
import { createMediaPipeline, type AnalysisWindow, type PipelineStatus } from '@kjg-capstone/media-pipeline';
import { SAMPLE_RATE } from '../shared/constants.js';
import { DEFAULT_SETTINGS, EVENTS, type Command, type ProtectionState, type Settings, type StatusReport } from '../shared/protocol.js';
import { GridAssembler } from '../stream/assembler.js';
import { FeatureExtractor, type FeatureTick } from '../features/extractor.js';
import { loadDetector } from '../detector/load.js';
import type { Detector } from '../detector/types.js';
import { ProtectionPlan } from '../protect/plan.js';
import { Protector } from '../protect/actions.js';
import { Scheduler } from '../protect/scheduler.js';
import { DebugOverlay } from '../debug/overlay.js';
import { FeatureLog } from '../debug/csv.js';

declare global {
  interface Window {
    __snapguard?: { status(): StatusReport; plan(): unknown; settings(): Settings };
    /** 검증 스크립트(scripts/verify-alignment.mjs)만 설정한다. 같은 페이지 메모리 안에서만 쓰이고 저장되지 않는다. */
    __snapguardVerify?: (w: AnalysisWindow) => void;
  }
}

if (!window.__snapguard) boot();

function boot(): void {
  let settings: Settings = { ...DEFAULT_SETTINGS };
  const extractor = new FeatureExtractor();
  let { detector } = loadDetector(null, extractor.index);
  let modelError: string | null = null;
  const assembler = new GridAssembler();
  const plan = new ProtectionPlan();
  const protector = new Protector();
  const overlay = new DebugOverlay();
  const log = new FeatureLog(extractor.names);
  let history: FeatureTick[] = [];
  let pipelineStatus: PipelineStatus | null = null;
  let lastLead = 0;
  let ticks = 0;
  let lastScore: number | null = null;
  let delivered = false;
  let stopped = false;
  const tickMs: number[] = [];

  const getVideo = (): HTMLVideoElement | null =>
    document.querySelector<HTMLVideoElement>('video.html5-main-video') ?? document.querySelector('video');

  const getVideoId = (): string | null => {
    if (location.hostname.endsWith('youtube.com')) {
      const u = new URL(location.href);
      return u.searchParams.get('v') ?? u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]+)/)?.[1] ?? null;
    }
    return document.documentElement.dataset.mediaId ?? 'local-fixture'; // 로컬 테스트 페이지
  };

  const threshold = () => settings.threshold ?? detector.defaultThreshold;

  const scheduler = new Scheduler(plan, protector, getVideo, () => settings.action);

  function onTicks(newTicks: FeatureTick[], videoId: string): void {
    for (const tick of newTicks) {
      history.push(tick);
      const keep = Math.max(detector.historyTicks, 1) + 4;
      if (history.length > keep) history.splice(0, history.length - keep);
      if (history.length <= detector.lookaheadTicks) continue;
      const target = history[history.length - 1 - detector.lookaheadTicks];
      const score = detector.score(history);
      lastScore = score;
      ticks++;
      log.add(target, score);
      overlay.pushScore(target.t, score);
      if (score >= threshold()) plan.add(target.t, score, settings.preSeconds, settings.postSeconds);
    }
    plan.setVideo(videoId);
  }

  async function onWindow(w: AnalysisWindow, signal: AbortSignal): Promise<void> {
    if (signal.aborted || stopped) return;
    try {
      window.__snapguardVerify?.(w);
    } catch {
      /* 검증 훅 오류는 본 흐름에 영향 없음 */
    }
    plan.setVideo(w.videoId);
    log.setVideo(w.videoId);
    lastLead = w.leadSeconds;
    delivered = true;
    const { ticks: grid, restarted } = assembler.push(w);
    if (restarted) {
      extractor.reset();
      history = [];
    }
    const out: FeatureTick[] = [];
    for (const g of grid) {
      const t0 = performance.now();
      out.push(extractor.push({ t: g.t, audio: g.audio, gray: g.gray }));
      tickMs.push(performance.now() - t0);
      if (tickMs.length > 200) tickMs.shift();
    }
    const t1 = performance.now();
    onTicks(out, w.videoId);
    const per = out.length ? (performance.now() - t1) / out.length : 0;
    for (let i = tickMs.length - out.length; i < tickMs.length; i++) if (i >= 0) tickMs[i] += per;
    report();
  }

  const pipeline = createMediaPipeline({
    getPlayback() {
      const video = getVideo();
      const videoId = getVideoId();
      if (!video || !videoId) return null;
      return { videoId, time: video.currentTime, seeking: video.seeking, drm: !!video.mediaKeys };
    },
    // 2초 구간을 1.9초 간격으로 받아 0.1초씩 겹치게 한다 → 오디오가 끊김 없이 이어진다
    windowSeconds: 2,
    intervalSeconds: 1.9,
    minLeadSeconds: 2.5,
    maxWidth: 160,
    maxHeight: 90,
    sampleRate: SAMPLE_RATE,
    onWindow,
    onStatus(s) {
      pipelineStatus = s;
      if (s.code === 'seek-reset' || s.code.startsWith('video-changed') || s.code === 'media-source-changed') {
        assembler.reset();
        extractor.reset();
        history = [];
        overlay.clearScores();
      }
      report();
    },
  });

  function state(): ProtectionState {
    if (stopped) return 'off';
    const s = pipelineStatus;
    if (s?.state === 'unsupported') return 'unsupported';
    if (s?.state === 'error') return 'error';
    if (s?.code === 'window-became-too-late' || (delivered && lastLead < settings.preSeconds)) return 'late';
    return delivered ? 'protecting' : 'starting';
  }

  function status(): StatusReport {
    const sorted = [...tickMs].sort((a, b) => a - b);
    const video = getVideo();
    return {
      state: state(),
      code: modelError ? `model-error:${modelError}` : (pipelineStatus?.code ?? 'not-started'),
      videoId: getVideoId(),
      detector: detector.name,
      leadSeconds: video && delivered ? Math.max(0, lastLead) : (pipelineStatus?.leadSeconds ?? 0),
      ticks,
      lastScore,
      scheduled: plan.size,
      active: protector.active,
      tickMsP50: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
      tickMsMax: sorted.length ? sorted[sorted.length - 1] : null,
    };
  }

  let lastSent = 0;
  let pending: ReturnType<typeof setTimeout> | undefined;
  function report(): void {
    const now = performance.now();
    if (now - lastSent < 500) {
      pending ??= setTimeout(() => {
        pending = undefined;
        report();
      }, 500);
      return;
    }
    lastSent = now;
    const s = status();
    window.dispatchEvent(new CustomEvent(EVENTS.status, { detail: JSON.stringify(s) }));
    if (settings.debugOverlay) overlay.render(s, threshold(), getVideo()?.currentTime ?? null);
    else overlay.hide();
  }
  setInterval(() => settings.debugOverlay && report(), 500);

  function setDetector(next: Detector): void {
    detector = next;
    history = [];
  }

  function stopAll(): void {
    if (stopped) return;
    stopped = true;
    pipeline.stop();
    scheduler.stop();
    overlay.hide();
    report();
  }

  function exportCsv(): void {
    const blob = new Blob([log.toCSV()], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `snapguard_features_${log.video ?? 'unknown'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  // ── bridge(ISOLATED)에서 오는 설정·모델·명령 (모두 JSON 문자열) ──
  window.addEventListener(EVENTS.settings, (e) => {
    try {
      const next = { ...DEFAULT_SETTINGS, ...JSON.parse((e as CustomEvent<string>).detail) } as Settings;
      settings = next;
      if (!next.enabled) stopAll();
      report();
    } catch {
      /* 잘못된 설정은 무시 */
    }
  });
  window.addEventListener(EVENTS.model, (e) => {
    const r = loadDetector((e as CustomEvent<string>).detail || null, extractor.index);
    modelError = r.error;
    setDetector(r.detector);
    report();
  });
  window.addEventListener(EVENTS.command, (e) => {
    const cmd = (e as CustomEvent<string>).detail as Command;
    if (cmd === 'export-csv') exportCsv();
    else if (cmd === 'clear-schedule') plan.clear();
  });

  // 초기 init 세그먼트를 놓치지 않도록 설정을 기다리지 않고 바로 시작한다 (꺼져 있으면 설정 도착 즉시 중지)
  try {
    pipeline.start();
    scheduler.start();
  } catch {
    pipelineStatus = { state: 'error', code: 'pipeline-start-failed', epoch: 0, leadSeconds: 0, retainedBytes: 0 };
  }
  window.addEventListener('pagehide', stopAll, { once: true });

  window.__snapguard = { status, plan: () => plan.list(), settings: () => settings };
}
