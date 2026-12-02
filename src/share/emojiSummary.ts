import type { RunSummary, TimingGrade } from '../contracts/types.ts';

export interface RivalShareContext {
  rivalName: string;
  rivalScore: number;
}

const MAX_EMOJI_GRADES = 24;
const EMOJI_ROW_WIDTH = 8;

function gradeToEmoji(grade: TimingGrade): string {
  switch (grade) {
    case 'PERFECT':
      return '🟩';
    case 'GRAZE':
      return '🟨';
    case 'GOOD':
      return '🟦';
    case 'MISS':
      return '💥';
  }
}

export function formatWrappedEmojiGrid(grades: readonly TimingGrade[]): string {
  if (grades.length === 0) return '⚡';
  const glyphs = grades.slice(0, MAX_EMOJI_GRADES).map(gradeToEmoji);
  const rows: string[] = [];
  for (let i = 0; i < glyphs.length; i += EMOJI_ROW_WIDTH) {
    rows.push(glyphs.slice(i, i + EMOJI_ROW_WIDTH).join(''));
  }
  if (grades.length > MAX_EMOJI_GRADES) {
    rows[rows.length - 1] = `${rows[rows.length - 1]} +${grades.length - MAX_EMOJI_GRADES}`;
  }
  return rows.join('\n');
}

export function buildWordleEmojiSummary(
  summary: RunSummary,
  dailyNumber?: number,
  rivalContext?: RivalShareContext,
  challengeUrl?: string
): string {
  let modeBadge = 'CLASSIC';
  if (summary.mode === 'daily') {
    modeBadge = dailyNumber ? `DAILY #${dailyNumber}` : 'DAILY';
  } else if (summary.mode === 'duel') {
    const delta =
      summary.rivalDelta ??
      (rivalContext ? Math.round(summary.score - rivalContext.rivalScore) : 0);
    const deltaLabel = delta >= 0 ? `+${delta}` : `${delta}`;
    modeBadge = rivalContext
      ? `VS ${rivalContext.rivalName} (${deltaLabel})`
      : `DUEL (${deltaLabel})`;
  }

  const header = `⚡ PULSE RUSH · ${modeBadge}`;
  const stats = `Score ${summary.score.toLocaleString('en-US')} · ${summary.gatesCleared} gates · x${Math.max(1, summary.maxCombo)} max`;
  const grid = formatWrappedEmojiGrid(summary.grades);

  const lines = [header, stats, grid];
  if (challengeUrl && challengeUrl.trim().length > 0) {
    lines.push(challengeUrl.trim());
  }
  return lines.join('\n');
}
