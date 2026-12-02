import type { GhostFrame } from '../contracts/types.ts';
import {
  GATE_THICKNESS,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  ORB_RADIUS,
  ORB_Y,
  RAIL_LEFT,
  RAIL_RIGHT,
  WALL_LEFT,
  WALL_RIGHT,
} from './constants.ts';
import type { SimulationSnapshot } from './simulation.ts';

interface SkinPalette {
  core: string;
  halo: string;
  haloFade: string;
  trail: string;
  ring?: string;
}

const SKIN_PALETTES: Record<string, SkinPalette> = {
  'pulse-cyan': {
    core: '#00f5d4',
    halo: 'rgba(0, 245, 212, 0.65)',
    haloFade: 'rgba(0, 245, 212, 0)',
    trail: '#00f5d4',
  },
  'pro-ghost': {
    core: '#c084fc',
    halo: 'rgba(192, 132, 252, 0.68)',
    haloFade: 'rgba(168, 85, 247, 0)',
    trail: '#a855f7',
    ring: '#00f5d4',
  },
  'neon-prism': {
    core: '#ff2e93',
    halo: 'rgba(255, 46, 147, 0.68)',
    haloFade: 'rgba(255, 190, 11, 0)',
    trail: '#ff2e93',
    ring: '#ffbe0b',
  },
};

export class PulseRenderer {
  private dpr = 1;
  private cssWidth = LOGICAL_WIDTH;
  private cssHeight = LOGICAL_HEIGHT;
  private activeSkin = 'pulse-cyan';

  public setSkin(skinId: string): void {
    this.activeSkin = Object.hasOwn(SKIN_PALETTES, skinId) ? skinId : 'pulse-cyan';
  }

  public getSkin(): string {
    return this.activeSkin;
  }

  public resize(canvas: HTMLCanvasElement, width: number, height: number): void {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cssWidth = safeW;
    this.cssHeight = safeH;

    const targetW = Math.round(safeW * this.dpr);
    const targetH = Math.round(safeH * this.dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
  }

  public render(
    ctx: CanvasRenderingContext2D,
    snapshot: SimulationSnapshot,
    alpha: number,
    ghostFrame: GhostFrame | null
  ): void {
    const scaleX = this.cssWidth / LOGICAL_WIDTH;
    const scaleY = this.cssHeight / LOGICAL_HEIGHT;

    ctx.save();
    ctx.setTransform(this.dpr * scaleX, 0, 0, this.dpr * scaleY, 0, 0);

    // 1. Deep neon backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
    bgGrad.addColorStop(0, '#070913');
    bgGrad.addColorStop(0.55, '#0b1228');
    bgGrad.addColorStop(1, '#070913');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // 2. Subtle scrolling horizontal speed grid
    const gridSpacing = 64;
    const offset = snapshot.distanceTravelled % gridSpacing;
    ctx.strokeStyle = 'rgba(0, 245, 212, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = offset; y < LOGICAL_HEIGHT; y += gridSpacing) {
      ctx.moveTo(WALL_LEFT, y);
      ctx.lineTo(WALL_RIGHT, y);
    }
    ctx.stroke();

    // 3. Laser Edges (Walls)
    this.drawLaserWalls(ctx, snapshot.elapsedSec);

    // 4. Primary Snap-Dash Rails
    this.drawRails(ctx, snapshot.targetRail);

    // 5. Phase Gates + Target Alignment Beacon
    const nextGate = snapshot.gates.find((g) => !g.graded && g.y <= ORB_Y + 12);
    for (const gate of snapshot.gates) {
      this.drawGate(ctx, gate, gate === nextGate, snapshot.orbX, snapshot.elapsedSec);
    }

    // 6. Optional M3 Rival Ghost Orb
    if (ghostFrame && ghostFrame.active) {
      this.drawGhostOrb(ctx, ghostFrame, snapshot.distanceTravelled);
    }

    // 7. Shockwaves
    for (const sw of snapshot.shockwaves) {
      ctx.save();
      ctx.globalAlpha = sw.alpha;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 8. Snap-Dash Afterimage Ribbon
    const skin = SKIN_PALETTES[this.activeSkin] ?? SKIN_PALETTES['pulse-cyan']!;
    for (let i = snapshot.trail.length - 1; i >= 0; i -= 1) {
      const pt = snapshot.trail[i]!;
      const ratio = 1 - i / Math.max(1, snapshot.trail.length);
      ctx.save();
      ctx.globalAlpha = pt.alpha * 0.45;
      ctx.fillStyle = snapshot.surgeTimer > 0 ? '#ffbe0b' : skin.trail;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, ORB_RADIUS * (0.35 + ratio * 0.45), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 9. Player Pulse Orb (interpolated X)
    const interpOrbX =
      snapshot.prevOrbX + (snapshot.orbX - snapshot.prevOrbX) * Math.max(0, Math.min(1, alpha));
    if (snapshot.shatterTimer <= 0) {
      this.drawPlayerOrb(
        ctx,
        interpOrbX,
        snapshot.orbY,
        snapshot.invulnerableTimer > 0,
        snapshot.surgeTimer > 0,
        snapshot.elapsedSec
      );
    }

    // 10. Sparks & Floating Grade Callouts
    for (const sp of snapshot.sparks) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, sp.life / sp.maxLife);
      ctx.fillStyle = sp.color;
      ctx.fillRect(sp.x - sp.size / 2, sp.y - sp.size / 2, sp.size, sp.size);
      ctx.restore();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 13px system-ui, -apple-system, sans-serif';
    for (const c of snapshot.callouts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, (c.life / c.maxLife) * 1.4));
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y);
      ctx.restore();
    }

    // 11. Subtle thumb zone prompt at bottom
    if (snapshot.state === 'MENU') {
      ctx.save();
      ctx.fillStyle = 'rgba(0, 245, 212, 0.14)';
      ctx.fillRect(WALL_LEFT, ORB_Y + 70, WALL_RIGHT - WALL_LEFT, 2);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawLaserWalls(ctx: CanvasRenderingContext2D, elapsedSec: number): void {
    const pulse = 0.65 + 0.25 * Math.sin(elapsedSec * 5);

    ctx.save();
    ctx.fillStyle = 'rgba(255, 46, 147, 0.12)';
    ctx.fillRect(0, 0, WALL_LEFT, LOGICAL_HEIGHT);
    ctx.fillRect(WALL_RIGHT, 0, LOGICAL_WIDTH - WALL_RIGHT, LOGICAL_HEIGHT);

    ctx.strokeStyle = `rgba(255, 46, 147, ${pulse.toFixed(2)})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(WALL_LEFT, 0);
    ctx.lineTo(WALL_LEFT, LOGICAL_HEIGHT);
    ctx.moveTo(WALL_RIGHT, 0);
    ctx.lineTo(WALL_RIGHT, LOGICAL_HEIGHT);
    ctx.stroke();
    ctx.restore();
  }

  private drawRails(ctx: CanvasRenderingContext2D, targetRail: 'left' | 'right'): void {
    ctx.save();
    ctx.setLineDash([8, 12]);

    ctx.strokeStyle =
      targetRail === 'left' ? 'rgba(0, 245, 212, 0.35)' : 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = targetRail === 'left' ? 2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(RAIL_LEFT, 0);
    ctx.lineTo(RAIL_LEFT, LOGICAL_HEIGHT);
    ctx.stroke();

    ctx.strokeStyle =
      targetRail === 'right' ? 'rgba(0, 245, 212, 0.35)' : 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = targetRail === 'right' ? 2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(RAIL_RIGHT, 0);
    ctx.lineTo(RAIL_RIGHT, LOGICAL_HEIGHT);
    ctx.stroke();

    ctx.restore();
  }

  private drawGate(
    ctx: CanvasRenderingContext2D,
    gate: SimulationSnapshot['gates'][number],
    isNextTarget: boolean,
    orbX: number,
    elapsedSec: number
  ): void {
    const gapLeft = gate.gapCenterX - gate.gapWidth / 2;
    const gapRight = gate.gapCenterX + gate.gapWidth / 2;
    const halfH = GATE_THICKNESS / 2;
    const top = gate.y - halfH;

    // Left & right laser bars
    ctx.save();
    ctx.fillStyle = 'rgba(255, 46, 147, 0.25)';
    ctx.fillRect(WALL_LEFT, top - 3, Math.max(0, gapLeft - WALL_LEFT), GATE_THICKNESS + 6);
    ctx.fillRect(gapRight, top - 3, Math.max(0, WALL_RIGHT - gapRight), GATE_THICKNESS + 6);

    ctx.fillStyle = '#ff2e93';
    ctx.fillRect(WALL_LEFT, top, Math.max(0, gapLeft - WALL_LEFT), GATE_THICKNESS);
    ctx.fillRect(gapRight, top, Math.max(0, WALL_RIGHT - gapRight), GATE_THICKNESS);

    // Bright edge caps at gap boundary
    ctx.fillStyle = '#ffd1e8';
    ctx.fillRect(gapLeft - 3, top - 1, 3, GATE_THICKNESS + 2);
    ctx.fillRect(gapRight, top - 1, 3, GATE_THICKNESS + 2);

    // Target alignment ring/beacon inside the upcoming gate
    if (isNextTarget) {
      const aligned = Math.abs(orbX - gate.gapCenterX) <= 20;
      const ringPulse = 1 + 0.15 * Math.sin(elapsedSec * 9);
      ctx.strokeStyle = aligned ? '#00f5d4' : 'rgba(0, 245, 212, 0.55)';
      ctx.lineWidth = aligned ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(gate.gapCenterX, gate.y, 11 * ringPulse, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = aligned ? '#ffffff' : 'rgba(0, 245, 212, 0.7)';
      ctx.beginPath();
      ctx.arc(gate.gapCenterX, gate.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawPlayerOrb(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    invulnerable: boolean,
    surge: boolean,
    elapsedSec: number
  ): void {
    ctx.save();
    if (invulnerable && Math.floor(elapsedSec * 16) % 2 === 0) {
      ctx.globalAlpha = 0.55;
    }

    const skin = SKIN_PALETTES[this.activeSkin] ?? SKIN_PALETTES['pulse-cyan']!;
    const coreColor = surge ? '#ffbe0b' : skin.core;

    // Outer halo (no expensive shadowBlur)
    const halo = ctx.createRadialGradient(x, y, 2, x, y, ORB_RADIUS * 2.1);
    halo.addColorStop(0, surge ? 'rgba(255, 190, 11, 0.65)' : skin.halo);
    halo.addColorStop(1, skin.haloFade);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, ORB_RADIUS * 2.1, 0, Math.PI * 2);
    ctx.fill();

    // Orb body
    ctx.fillStyle = coreColor;
    ctx.beginPath();
    ctx.arc(x, y, ORB_RADIUS, 0, Math.PI * 2);
    ctx.fill();

    if (skin.ring && !surge) {
      ctx.strokeStyle = skin.ring;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, ORB_RADIUS + 2, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Inner bright core
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, ORB_RADIUS * 0.48, 0, Math.PI * 2);
    ctx.fill();

    if (invulnerable) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, ORB_RADIUS + 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawGhostOrb(
    ctx: CanvasRenderingContext2D,
    ghost: GhostFrame,
    playerDistance: number
  ): void {
    if (!Number.isFinite(ghost.x) || !Number.isFinite(ghost.progressY)) {
      return;
    }

    const relativeY = ORB_Y - (ghost.progressY - playerDistance);
    if (relativeY < -30 || relativeY > LOGICAL_HEIGHT + 30) {
      return;
    }

    ctx.save();
    if (ghost.finished) {
      ctx.globalAlpha = 0.25;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(ghost.x, relativeY, ORB_RADIUS + 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      ctx.globalAlpha = 0.45;
    }

    ctx.strokeStyle = '#a855f7';
    ctx.fillStyle = ghost.finished
      ? 'rgba(168, 85, 247, 0.2)'
      : 'rgba(168, 85, 247, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ghost.x, relativeY, ORB_RADIUS - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.globalAlpha = ghost.finished ? 0.5 : 0.75;
    ctx.fillStyle = '#e9d5ff';
    ctx.font = '700 10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(ghost.rivalName, ghost.x, relativeY - ORB_RADIUS - 8);
    ctx.restore();
  }
}
