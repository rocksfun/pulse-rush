export interface DuelPayload {
  v: number;
  seed: string;
  rivalName: string;
  rivalScore: number;
  checkpoints: number[];
}

export function buildDuelParam(overrides: Record<string, unknown> = {}): string {
  const payload: Record<string, unknown> = {
    v: 1,
    seed: 'e2e-duel-seed-001',
    rivalName: 'Maya',
    rivalScore: 1200,
    checkpoints: [100, 220, 360, 520, 740, 980, 1200],
    ...overrides,
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeDuelParam(param: string): DuelPayload {
  const json = Buffer.from(param, 'base64url').toString('utf8');
  return JSON.parse(json) as DuelPayload;
}

export function extractDuelParamFromText(text: string): string | null {
  const match = text.match(/[?&]duel=([A-Za-z0-9_-]+)/);
  return match ? match[1] : null;
}

export function extractDuelUrlFromText(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s"'<>]*[?&]duel=[A-Za-z0-9_-]+/);
  return match ? match[0] : null;
}

export function buildOversizedDuelParam(checkpointCount = 1500): string {
  const checkpoints = Array.from({ length: checkpointCount }, (_, i) => (i + 1) * 15);
  return buildDuelParam({
    seed: 'oversized-seed-' + 'x'.repeat(256),
    rivalName: 'GiantRival_' + 'R'.repeat(128),
    rivalScore: 999999,
    checkpoints,
  });
}

export const MALFORMED_DUEL_PARAMS = {
  invalidBase64: '!!!not-valid-base64url!!!',
  truncatedBase64: buildDuelParam().slice(0, 12),
  nonJsonBase64: Buffer.from('plain-text-not-json', 'utf8').toString('base64url'),
  wrongVersion: buildDuelParam({ v: 99 }),
  missingSeed: (() => {
    const p: Record<string, unknown> = { v: 1, rivalName: 'NoSeed', rivalScore: 500, checkpoints: [100] };
    return Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
  })(),
  negativeScore: buildDuelParam({ rivalScore: -250 }),
  stringScore: buildDuelParam({ rivalScore: 'NaN' }),
  nonArrayCheckpoints: buildDuelParam({ checkpoints: 'not-an-array' }),
  xssImgOnerror: buildDuelParam({ rivalName: '<img src=x onerror="window.__xssInjected=1">' }),
  xssScriptTag: buildDuelParam({ rivalName: '<script>window.__xssInjected=2</script>' }),
} as const;
