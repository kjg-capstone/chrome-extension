// 실제 YouTube에서 확장 전체 흐름 확인: 선행 버퍼 → 0.5초 틱 피처 → 판정 → 차단(음소거·블러) → 해제
// 사용: npm run build && node scripts/e2e-youtube.mjs [videoId] [초]
// 임시 프로필(로그인·쿠키 없음)을 쓰고 끝나면 지운다. 영상·소리는 저장하지 않는다.
// 판정은 임시 규칙 판정기 + 낮은 기준(0.05)으로 일부러 자주 차단되게 해서 차단·해제 동작을 확인한다.
import { chromium } from 'playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const videoId = process.argv[2] ?? 'Y-rmzh0PI3c'; // Blender Foundation 공개 영상 (media-pipeline 검증과 같은 영상)
const seconds = Number(process.argv[3] ?? 45);
const shot = process.env.SHOT; // 스크린샷 저장 경로 (선택)
const extension = resolve('dist');
const profile = await mkdtemp(join(tmpdir(), 'snapguard-e2e-'));
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: 'chromium', // 확장 로드는 headless shell이 아니라 전체 Chromium이 필요
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--autoplay-policy=no-user-gesture-required'],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 15000 }));
  await worker.evaluate((e) => chrome.storage.local.set({ settings: { enabled: true, action: 'both', threshold: 0.05, preSeconds: 1, postSeconds: 1.5, debugOverlay: true, engine: e } }), process.env.ENGINE ?? 'builtin');
  const page = await context.newPage();
  await page.goto(`https://www.youtube.com/watch?v=${videoId}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const reject = page.getByRole('button', { name: /Reject all|모두 거부/i }).first();
  if (await reject.count()) await reject.click();
  await page.waitForSelector('video', { timeout: 20000 });
  // UNMUTED=1 이면 소리를 켠 채 재생 (음소거 동작까지 확인). 기본은 음소거 재생 (블러만 확인)
  const unmuted = process.env.UNMUTED === '1';
  await page.evaluate((u) => { const v = document.querySelector('video'); v.muted = !u; void v.play().catch(() => {}); }, unmuted);

  const samples = [];
  const t0 = Date.now();
  while (Date.now() - t0 < seconds * 1000) {
    samples.push(
      await page.evaluate(() => {
        const v = document.querySelector('video.html5-main-video') ?? document.querySelector('video');
        const s = window.__snapguard?.status();
        const plan = window.__snapguard?.plan() ?? [];
        const t = v?.currentTime ?? 0;
        const err = document.querySelector('.ytp-error')?.textContent?.trim().slice(0, 60) || null;
        return { t, muted: v?.muted, blur: (v?.style.filter ?? '').includes('blur'), inPlan: plan.some((iv) => t >= iv.start && t < iv.end), status: s, planSize: plan.length, err };
      }),
    );
    await page.waitForTimeout(100);
  }
  if (shot) await page.screenshot({ path: shot });

  const last = samples.at(-1).status;
  // 구간 경계 ±0.15초 샘플은 판정에서 뺀다 (100ms 간격 관찰이라 경계에서 엇갈릴 수 있음)
  const plan = await page.evaluate(() => window.__snapguard?.plan() ?? []);
  const nearEdge = (t) => plan.some((iv) => Math.abs(t - iv.start) < 0.15 || Math.abs(t - iv.end) < 0.15);
  const playing = samples.filter((s, i) => i > 0 && s.t > samples[i - 1].t && !nearEdge(s.t));
  const covered = playing.filter((s) => s.inPlan);
  const correct = covered.filter((s) => s.blur && (!unmuted || s.muted)).length;
  const leaks = playing.filter((s) => !s.inPlan && (s.blur || (unmuted && s.muted))).length;
  const states = [...new Set(samples.map((s) => s.status?.state))];
  const result = {
    videoId,
    unmuted,
    states,
    codes: [...new Set(samples.map((s) => s.status?.code))],
    maxScores: Math.max(0, ...samples.map((s) => s.status?.ticks ?? 0)),
    lastStatus: last,
    playbackStart: samples[0].t,
    playbackEnd: samples.at(-1).t,
    playerError: samples.find((s) => s.err)?.err ?? null,
    playerErrorAtSample: samples.findIndex((s) => s.err),
    maxPlayback: Math.max(...samples.map((s) => s.t)),
    samplesWhilePlaying: playing.length,
    insidePlan: covered.length,
    insidePlanProtected: correct,
    outsidePlanProtected: leaks,
    plan: plan.map((iv) => [+iv.start.toFixed(2), +iv.end.toFixed(2)]),
  };
  console.log(JSON.stringify(result, null, 1));
  const pass = last && !result.playerError && result.playbackEnd > seconds * 0.5 && last.ticks > 20 && covered.length > 0 && correct === covered.length && leaks === 0;
  console.log(pass ? 'E2E PASSED' : 'E2E FAILED');
  if (!pass) process.exitCode = 1;
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
