import type { RunSummary, TimingGrade } from '../contracts/types.ts';
import type { RivalShareContext } from './emojiSummary.ts';
import { buildWordleEmojiSummary } from './emojiSummary.ts';

export const SHARE_CARD_WIDTH = 540;
export const SHARE_CARD_HEIGHT = 960;

export interface ShareCardOptions {
  dailyNumber?: number;
  rivalContext?: RivalShareContext;
  footerUrl?: string;
}

export interface ShareCardDeliveryOptions extends ShareCardOptions {
  text?: string;
  filename?: string;
}

export interface ShareCardDeliveryResult {
  shared: boolean;
  method: 'webshare' | 'download';
  filename: string;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function gradeColor(grade: TimingGrade): string {
  switch (grade) {
    case 'PERFECT':
      return '#00f5d4';
    case 'GRAZE':
      return '#ffbe0b';
    case 'GOOD':
      return '#60a5fa';
    case 'MISS':
      return '#ff2e93';
  }
}

export async function renderShareCardPng(
  summary: RunSummary,
  options: ShareCardOptions = {}
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const isDuel = summary.mode === 'duel';
  const accentColor = isDuel ? '#a855f7' : '#00f5d4';

  // 1. Background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, 0, SHARE_CARD_HEIGHT);
  bgGrad.addColorStop(0, '#070913');
  bgGrad.addColorStop(0.5, '#111c3d');
  bgGrad.addColorStop(1, '#070913');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);

  // 2. Subtle neon grid
  ctx.strokeStyle = 'rgba(0, 245, 212, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let y = 60; y < SHARE_CARD_HEIGHT; y += 48) {
    ctx.moveTo(32, y);
    ctx.lineTo(SHARE_CARD_WIDTH - 32, y);
  }
  for (let x = 60; x < SHARE_CARD_WIDTH; x += 60) {
    ctx.moveTo(x, 32);
    ctx.lineTo(x, SHARE_CARD_HEIGHT - 32);
  }
  ctx.stroke();

  // 3. Outer neon frame
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 4;
  drawRoundedRect(ctx, 24, 24, SHARE_CARD_WIDTH - 48, SHARE_CARD_HEIGHT - 48, 28);
  ctx.stroke();

  // 4. Header Branding + Mode Pill
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#eef8ff';
  ctx.font = '900 44px system-ui, -apple-system, sans-serif';
  ctx.fillText('PULSE RUSH', SHARE_CARD_WIDTH / 2, 108);

  const modeLabel =
    summary.mode === 'daily'
      ? options.dailyNumber
        ? `DAILY #${options.dailyNumber}`
        : 'DAILY CHALLENGE'
      : isDuel
        ? 'RIVAL DUEL'
        : 'CLASSIC RUSH';

  ctx.fillStyle = isDuel ? 'rgba(168, 85, 247, 0.25)' : 'rgba(0, 245, 212, 0.18)';
  drawRoundedRect(ctx, SHARE_CARD_WIDTH / 2 - 115, 148, 230, 40, 20);
  ctx.fill();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#eef8ff';
  ctx.font = '800 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(modeLabel, SHARE_CARD_WIDTH / 2, 168);

  // 5. Taunt / Victory Headline
  let headline = `CAN YOU BEAT ${summary.score.toLocaleString('en-US')}?`;
  let headlineColor = '#00f5d4';
  if (isDuel && options.rivalContext) {
    const delta =
      summary.rivalDelta ??
      Math.round(summary.score - options.rivalContext.rivalScore);
    if (delta > 0) {
      headline = `BEAT ${options.rivalContext.rivalName.toUpperCase()} BY +${delta}!`;
      headlineColor = '#00f5d4';
    } else if (delta < 0) {
      headline = `SO CLOSE! ${delta} VS ${options.rivalContext.rivalName.toUpperCase()}`;
      headlineColor = '#ff2e93';
    } else {
      headline = `TIED ${options.rivalContext.rivalName.toUpperCase()} AT ${summary.score}!`;
      headlineColor = '#ffbe0b';
    }
  }
  ctx.fillStyle = headlineColor;
  ctx.font = '800 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(headline, SHARE_CARD_WIDTH / 2, 238, SHARE_CARD_WIDTH - 80);

  // 6. Score Centerpiece Card
  ctx.fillStyle = 'rgba(7, 9, 19, 0.78)';
  drawRoundedRect(ctx, 48, 280, SHARE_CARD_WIDTH - 96, 220, 24);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#93a7c8';
  ctx.font = '700 16px system-ui, -apple-system, sans-serif';
  ctx.fillText('FINAL SCORE', SHARE_CARD_WIDTH / 2, 326);

  ctx.fillStyle = '#00f5d4';
  ctx.font = '900 76px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    summary.score.toLocaleString('en-US'),
    SHARE_CARD_WIDTH / 2,
    404,
    SHARE_CARD_WIDTH - 120
  );

  ctx.fillStyle = '#eef8ff';
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `${summary.gatesCleared} GATES  ·  x${Math.max(1, summary.maxCombo)} MAX COMBO  ·  ${summary.perfectCount} PERFECT`,
    SHARE_CARD_WIDTH / 2,
    468,
    SHARE_CARD_WIDTH - 120
  );

  // 7. Drawn Rounded Color Grade Tiles (reliable across headless/all platforms)
  ctx.fillStyle = '#93a7c8';
  ctx.font = '700 15px system-ui, -apple-system, sans-serif';
  ctx.fillText('RUN TIMING GRID', SHARE_CARD_WIDTH / 2, 544);

  const grades = summary.grades.slice(0, 24);
  const cols = 8;
  const tileSize = 42;
  const gap = 10;
  const gridWidth = cols * tileSize + (cols - 1) * gap;
  const startX = (SHARE_CARD_WIDTH - gridWidth) / 2;
  const startY = 576;

  if (grades.length === 0) {
    ctx.fillStyle = 'rgba(0, 245, 212, 0.25)';
    drawRoundedRect(ctx, SHARE_CARD_WIDTH / 2 - 28, startY, 56, 56, 12);
    ctx.fill();
    ctx.strokeStyle = '#00f5d4';
    ctx.lineWidth = 2;
    ctx.stroke();
  } else {
    for (let i = 0; i < grades.length; i += 1) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const tx = startX + col * (tileSize + gap);
      const ty = startY + row * (tileSize + gap);
      ctx.fillStyle = gradeColor(grades[i]!);
      drawRoundedRect(ctx, tx, ty, tileSize, tileSize, 9);
      ctx.fill();
    }
  }

  // Legend row
  const legendY = 768;
  const legendItems: Array<{ label: string; color: string }> = [
    { label: 'PERFECT', color: '#00f5d4' },
    { label: 'GRAZE', color: '#ffbe0b' },
    { label: 'GOOD', color: '#60a5fa' },
    { label: 'MISS', color: '#ff2e93' },
  ];
  const legendStartX = 76;
  const legendStep = 102;
  ctx.textAlign = 'left';
  ctx.font = '700 13px system-ui, -apple-system, sans-serif';
  for (let i = 0; i < legendItems.length; i += 1) {
    const item = legendItems[i]!;
    const lx = legendStartX + i * legendStep;
    ctx.fillStyle = item.color;
    drawRoundedRect(ctx, lx, legendY - 7, 14, 14, 4);
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(item.label, lx + 20, legendY);
  }

  // 8. Footer CTA & Subpath-safe URL preview
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ff2e93';
  ctx.font = '900 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('TAP LINK TO ACCEPT CHALLENGE', SHARE_CARD_WIDTH / 2, 842);

  const footerText = (options.footerUrl || 'PULSE RUSH · ONE-THUMB SNAP-DASH').slice(0, 56);
  ctx.fillStyle = '#93a7c8';
  ctx.font = '600 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(footerText, SHARE_CARD_WIDTH / 2, 886, SHARE_CARD_WIDTH - 80);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to encode PNG share card'));
      }
    }, 'image/png');
  });
}

export async function shareOrDownloadCard(
  blob: Blob,
  summary: RunSummary,
  options: ShareCardDeliveryOptions = {}
): Promise<ShareCardDeliveryResult> {
  const filename = options.filename ?? 'pulse-rush-card.png';
  const shareText =
    options.text ??
    buildWordleEmojiSummary(
      summary,
      options.dailyNumber,
      options.rivalContext,
      options.footerUrl
    );

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const file =
      typeof File === 'function'
        ? new File([blob], filename, { type: 'image/png' })
        : undefined;

    const canShareFiles =
      file !== undefined &&
      (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] }));

    if (canShareFiles && file) {
      try {
        await navigator.share({
          title: 'PULSE RUSH Challenge',
          text: shareText,
          files: [file],
        });
        return { shared: true, method: 'webshare', filename };
      } catch (err) {
        if (
          err &&
          typeof err === 'object' &&
          'name' in err &&
          (err as { name?: string }).name === 'AbortError'
        ) {
          return { shared: false, method: 'webshare', filename };
        }
        // Other share failures fall through to immediate download
      }
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1500);

  return { shared: true, method: 'download', filename };
}
