/** MAIN world ↔ ISOLATED bridge ↔ background ↔ popup 사이에서 주고받는 형식. */

export type ProtectAction = 'mute' | 'blur' | 'both';

export interface Settings {
  enabled: boolean;
  action: ProtectAction;
  /** 이 점수 이상인 틱을 점프스케어로 본다. 모델 파일에 threshold가 있으면 그 값이 기본값이 된다. */
  threshold: number | null;
  /** 점프스케어 시점보다 몇 초 먼저 가리기 시작할지 */
  preSeconds: number;
  /** 점프스케어 시점 이후 몇 초까지 가릴지 */
  postSeconds: number;
  debugOverlay: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  action: 'both',
  threshold: null,
  preSeconds: 1.0,
  postSeconds: 1.5,
  debugOverlay: false,
};

export type ProtectionState =
  | 'starting'      // 아직 첫 구간을 못 받음
  | 'protecting'    // 선행 구간을 받아 판정 중
  | 'late'          // 선행 시간이 부족 (영상 시작·건너뛰기 직후)
  | 'unsupported'   // 코덱·DRM 등으로 동작 불가
  | 'error'
  | 'off';

export interface StatusReport {
  state: ProtectionState;
  /** media-pipeline 상태 코드 그대로 (원시 오류·URL 없음) */
  code: string;
  videoId: string | null;
  detector: string;
  leadSeconds: number;
  ticks: number;
  lastScore: number | null;
  scheduled: number;
  active: boolean;
  /** 틱 1개의 피처 계산 + 판정 시간 (ms) */
  tickMsP50: number | null;
  tickMsMax: number | null;
}

/** MAIN world 이벤트 이름. detail은 항상 JSON 문자열 (world 간 객체 전달을 피함). */
export const EVENTS = {
  settings: 'snapguard:settings',
  model: 'snapguard:model',
  command: 'snapguard:command',
  status: 'snapguard:status',
} as const;

export type Command = 'export-csv' | 'clear-schedule';

/** chrome.runtime 메시지 */
export type RuntimeMessage =
  | { type: 'status'; status: StatusReport }
  | { type: 'get-model' }
  | { type: 'get-status' }
  | { type: 'command'; command: Command };
