import type {
  EngineCallbacks,
  GameMode,
  GameState,
  GhostFrame,
  RunSummary,
  TimingGrade,
} from '../contracts/types.ts';
import { createPrng, type SeedPrng } from '../prng/mulberry32.ts';
import {
  BASE_SPEED,
  CHECKPOINT_INTERVAL_TICKS,
  DASH_DURATION,
  FIXED_DT,
  GRAZE_THRESHOLD_PX,
  INVULN_DURATION,
  LOGICAL_HEIGHT,
  MAX_SPEED,
  ORB_RADIUS,
  ORB_Y,
  RAIL_LEFT,
  RAIL_RIGHT,
  SHATTER_DURATION,
  SHATTER_TIMESCALE,
  SPEED_PER_GATE,
  SURGE_DURATION,
  SURGE_MULTIPLIER,
  TRAIL_LENGTH,
  WALL_LEFT,
  WALL_RIGHT,
} from './constants.ts';
import {
  computeGateSpacing,
  createGateDescriptor,
  INITIAL_GATE_Y,
} from './trackLayout.ts';

export type RailSide = 'left' | 'right';

export interface PhaseGate {
  index: number;
  y: number;
  baseX: number;
  gapWidth: number;
  oscAmp: number;
  oscFreq: number;
  oscPhase: number;
  gapCenterX: number;
  currentVx: number;
  graded: boolean;
}

export interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
}

export interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface FloatingCallout {
  text: string;
  x: number;
  y: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface TrailPoint {
  x: number;
  y: number;
  alpha: number;
}

export interface SimulationSnapshot {
  state: GameState;
  mode: GameMode;
  seed: string;
  score: number;
  gatesCleared: number;
  combo: number;
  maxCombo: number;
  perfectCount: number;
  grazeCount: number;
  orbX: number;
  prevOrbX: number;
  orbY: number;
  targetRail: RailSide;
  invulnerableTimer: number;
  shatterTimer: number;
  surgeTimer: number;
  reviveUsed: boolean;
  elapsedSec: number;
  distanceTravelled: number;
  scrollSpeed: number;
  gates: readonly PhaseGate[];
  trail: readonly TrailPoint[];
  shockwaves: readonly Shockwave[];
  sparks: readonly SparkParticle[];
  callouts: readonly FloatingCallout[];
  lastSummary: RunSummary | null;
}

export class PulseSimulation {
  private state: GameState = 'MENU';
  private mode: GameMode = 'classic';
  private seed = 'classic-1';

  private gameplayPrng: SeedPrng = createPrng(this.seed);
  private fxPrng: SeedPrng = createPrng(`${this.seed}:fx`);

  private callbacks: EngineCallbacks;
  private ghostProvider: ((elapsedSec: number, distance: number) => GhostFrame | null) | null =
    null;

  private tickCount = 0;
  private elapsedSec = 0;
  private distanceTravelled = 0;
  private lastCheckpointDistance = 0;

  private orbX = RAIL_LEFT;
  private prevOrbX = RAIL_LEFT;
  private dashFromX = RAIL_LEFT;
  private dashTargetX = RAIL_LEFT;
  private dashElapsed = DASH_DURATION;
  private targetRail: RailSide = 'left';

  private score = 0;
  private gatesCleared = 0;
  private combo = 0;
  private maxCombo = 0;
  private perfectCount = 0;
  private grazeCount = 0;
  private grades: TimingGrade[] = [];
  private checkpoints: number[] = [];

  private nextGateIndex = 0;
  private gates: PhaseGate[] = [];
  private reviveUsed = false;
  private shatterTimer = 0;
  private surgeTimer = 0;
  private invulnerableTimer = 0;

  private trail: TrailPoint[] = [];
  private shockwaves: Shockwave[] = [];
  private sparks: SparkParticle[] = [];
  private callouts: FloatingCallout[] = [];
  private lastSummary: RunSummary | null = null;
  private lastRivalDelta: number | undefined;

  constructor(callbacks: EngineCallbacks = {}) {
    this.callbacks = callbacks;
    this.setupPreviewTrack('classic-1');
  }

  public setCallbacks(callbacks: EngineCallbacks): void {
    this.callbacks = callbacks;
  }

  public setGhostProvider(
    provider: ((elapsedSec: number, distance: number) => GhostFrame | null) | null
  ): void {
    this.ghostProvider = provider;
  }

  public getState(): GameState {
    return this.state;
  }

  public getSeed(): string {
    return this.seed;
  }

  public getMode(): GameMode {
    return this.mode;
  }

  public getScore(): number {
    return this.score;
  }

  public getCombo(): number {
    return this.combo;
  }

  public getElapsedSec(): number {
    return this.elapsedSec;
  }

  public getDistanceTravelled(): number {
    return this.distanceTravelled;
  }

  public getLastSummary(): RunSummary | null {
    return this.lastSummary;
  }

  public getGhostFrame(): GhostFrame | null {
    if (!this.ghostProvider || this.state === 'MENU') return null;
    return this.ghostProvider(this.elapsedSec, this.distanceTravelled);
  }

  public getSnapshot(): SimulationSnapshot {
    return {
      state: this.state,
      mode: this.mode,
      seed: this.seed,
      score: this.score,
      gatesCleared: this.gatesCleared,
      combo: this.combo,
      maxCombo: this.maxCombo,
      perfectCount: this.perfectCount,
      grazeCount: this.grazeCount,
      orbX: this.orbX,
      prevOrbX: this.prevOrbX,
      orbY: ORB_Y,
      targetRail: this.targetRail,
      invulnerableTimer: this.invulnerableTimer,
      shatterTimer: this.shatterTimer,
      surgeTimer: this.surgeTimer,
      reviveUsed: this.reviveUsed,
      elapsedSec: this.elapsedSec,
      distanceTravelled: this.distanceTravelled,
      scrollSpeed: this.computeScrollSpeed(),
      gates: this.gates,
      trail: this.trail,
      shockwaves: this.shockwaves,
      sparks: this.sparks,
      callouts: this.callouts,
      lastSummary: this.lastSummary,
    };
  }

  public prepareMenu(seed: string, mode: GameMode): void {
    const prev = this.state;
    this.mode = mode;
    this.setupPreviewTrack(seed);
    this.state = 'MENU';
    if (prev !== 'MENU') {
      this.callbacks.onStateChange?.('MENU', prev);
    }
  }

  public startRun(seed: string, mode: GameMode): void {
    const prev = this.state;
    this.mode = mode;
    this.resetRunState(seed);
    this.state = 'PLAYING';
    this.callbacks.onStateChange?.('PLAYING', prev);
    this.callbacks.onRunStart?.(this.seed, this.mode);
    this.emitScoreChange();
  }

  public retry(): void {
    this.startRun(this.seed, this.mode);
  }

  public triggerDash(explicitRail?: RailSide): boolean {
    if (this.state !== 'PLAYING' || this.shatterTimer > 0) {
      return false;
    }

    const nextRail: RailSide =
      explicitRail ?? (this.targetRail === 'left' ? 'right' : 'left');
    const nextTargetX = nextRail === 'left' ? RAIL_LEFT : RAIL_RIGHT;

    if (explicitRail && this.targetRail === explicitRail && Math.abs(this.orbX - nextTargetX) < 1) {
      return false;
    }

    const fromX = this.orbX;
    this.targetRail = nextRail;
    this.dashFromX = fromX;
    this.dashTargetX = nextTargetX;
    this.dashElapsed = 0;

    this.callbacks.onDash?.(nextTargetX, fromX);
    return true;
  }

  public revive(): boolean {
    if (this.state !== 'REVIVE_OFFER' || this.reviveUsed) {
      return false;
    }

    this.reviveUsed = true;
    this.shatterTimer = 0;
    this.invulnerableTimer = INVULN_DURATION;

    for (const gate of this.gates) {
      if (Math.abs(gate.y - ORB_Y) <= 140) {
        gate.graded = true;
      }
    }

    this.shockwaves.push({
      x: this.orbX,
      y: ORB_Y,
      radius: ORB_RADIUS,
      maxRadius: 96,
      alpha: 1,
      color: '#00f5d4',
    });

    this.state = 'PLAYING';
    this.callbacks.onStateChange?.('PLAYING', 'REVIVE_OFFER');
    return true;
  }

  public skipRevive(): boolean {
    if (this.state !== 'REVIVE_OFFER') {
      return false;
    }
    this.finalizeGameOver('REVIVE_OFFER');
    return true;
  }

  public step(dt: number = FIXED_DT): void {
    if (!Number.isFinite(dt) || dt <= 0) {
      return;
    }

    this.updateFx(dt);

    if (this.state === 'MENU') {
      this.elapsedSec += dt;
      for (const gate of this.gates) {
        this.updateGateOscillation(gate, this.elapsedSec);
      }
      return;
    }

    if (this.state !== 'PLAYING') {
      return;
    }

    this.prevOrbX = this.orbX;

    if (this.shatterTimer > 0) {
      this.shatterTimer = Math.max(0, this.shatterTimer - dt);
      const slowDt = dt * SHATTER_TIMESCALE;
      this.advanceWorld(slowDt, false);

      if (this.shatterTimer <= 1e-9) {
        this.shatterTimer = 0;
        if (!this.reviveUsed) {
          const summary = this.buildSummary();
          this.lastSummary = summary;
          this.state = 'REVIVE_OFFER';
          this.callbacks.onStateChange?.('REVIVE_OFFER', 'PLAYING');
          this.callbacks.onReviveOffer?.(summary);
        } else {
          this.finalizeGameOver('PLAYING');
        }
      }
      return;
    }

    this.tickCount += 1;
    this.elapsedSec = this.tickCount * FIXED_DT;

    if (this.invulnerableTimer > 0) {
      this.invulnerableTimer = Math.max(0, this.invulnerableTimer - dt);
    }
    if (this.surgeTimer > 0) {
      this.surgeTimer = Math.max(0, this.surgeTimer - dt);
    }

    // Update lateral Snap-Dash easing
    if (this.dashElapsed < DASH_DURATION) {
      this.dashElapsed = Math.min(DASH_DURATION, this.dashElapsed + dt);
      const t = this.dashElapsed / DASH_DURATION;
      const eased = 1 - Math.pow(1 - t, 3);
      this.orbX = this.dashFromX + (this.dashTargetX - this.dashFromX) * eased;
    } else {
      this.orbX = this.dashTargetX;
    }

    this.trail.unshift({ x: this.orbX, y: ORB_Y, alpha: 0.75 });
    if (this.trail.length > TRAIL_LENGTH) {
      this.trail.length = TRAIL_LENGTH;
    }
    for (let i = 0; i < this.trail.length; i += 1) {
      const point = this.trail[i]!;
      point.y += 6.5;
      point.alpha *= 0.8;
    }

    this.advanceWorld(dt, true);

    if (this.tickCount % CHECKPOINT_INTERVAL_TICKS === 0) {
      const distInt = Math.round(this.distanceTravelled);
      const delta = Math.max(0, distInt - this.lastCheckpointDistance);
      this.lastCheckpointDistance = distInt;
      this.checkpoints.push(delta);
    }

    if (this.ghostProvider) {
      const ghost = this.getGhostFrame();
      const nextDelta =
        ghost && ghost.active ? Math.round(this.score - ghost.scoreEstimate) : undefined;
      if (nextDelta !== this.lastRivalDelta) {
        this.emitScoreChange();
      }
    }
  }

  private setupPreviewTrack(seed: string): void {
    this.resetRunState(seed);
  }

  private resetRunState(seed: string): void {
    this.seed = seed;
    this.gameplayPrng = createPrng(seed);
    this.fxPrng = createPrng(`${seed}:fx`);

    this.tickCount = 0;
    this.elapsedSec = 0;
    this.distanceTravelled = 0;
    this.lastCheckpointDistance = 0;

    this.targetRail = 'left';
    this.orbX = RAIL_LEFT;
    this.prevOrbX = RAIL_LEFT;
    this.dashFromX = RAIL_LEFT;
    this.dashTargetX = RAIL_LEFT;
    this.dashElapsed = DASH_DURATION;

    this.score = 0;
    this.gatesCleared = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.perfectCount = 0;
    this.grazeCount = 0;
    this.grades = [];
    this.checkpoints = [];

    this.nextGateIndex = 0;
    this.gates = [];
    this.reviveUsed = false;
    this.shatterTimer = 0;
    this.surgeTimer = 0;
    this.invulnerableTimer = 0;

    this.trail = [];
    this.shockwaves = [];
    this.sparks = [];
    this.callouts = [];
    this.lastSummary = null;
    this.lastRivalDelta = undefined;

    this.spawnInitialGates();
  }

  private computeScrollSpeed(): number {
    const base = Math.min(MAX_SPEED, BASE_SPEED + this.gatesCleared * SPEED_PER_GATE);
    return this.surgeTimer > 0 ? base * SURGE_MULTIPLIER : base;
  }

  private spawnInitialGates(): void {
    // Gate 0 starts at y=120 on opposite rail (RAIL_RIGHT) so idle misses cleanly at ~1.48s
    // and first tap hits PERFECT intuitively.
    const g0 = this.createGate(0, INITIAL_GATE_Y);
    this.gates.push(g0);
    this.nextGateIndex = 1;

    this.ensureGatesAhead();
  }

  private ensureGatesAhead(): void {
    while (this.gates.length === 0 || this.gates[this.gates.length - 1]!.y > -180) {
      const prevGate = this.gates[this.gates.length - 1]!;
      const spacing = computeGateSpacing(this.nextGateIndex);
      const nextY = prevGate.y - spacing;
      this.gates.push(this.createGate(this.nextGateIndex, nextY));
      this.nextGateIndex += 1;
    }
  }

  private createGate(index: number, y: number): PhaseGate {
    const desc = createGateDescriptor(index, y, this.gameplayPrng);
    const gate: PhaseGate = {
      index: desc.index,
      y: desc.y,
      baseX: desc.baseX,
      gapWidth: desc.gapWidth,
      oscAmp: desc.oscAmp,
      oscFreq: desc.oscFreq,
      oscPhase: desc.oscPhase,
      gapCenterX: desc.baseX,
      currentVx: 0,
      graded: false,
    };
    if (index > 0) {
      this.updateGateOscillation(gate, this.elapsedSec);
    }
    return gate;
  }

  private updateGateOscillation(gate: PhaseGate, elapsedSec: number): void {
    if (gate.oscAmp <= 0 || gate.oscFreq <= 0) {
      gate.gapCenterX = gate.baseX;
      gate.currentVx = 0;
      return;
    }
    const minX = WALL_LEFT + gate.gapWidth / 2 + 4;
    const maxX = WALL_RIGHT - gate.gapWidth / 2 - 4;
    const raw =
      gate.baseX + gate.oscAmp * Math.sin(gate.oscFreq * elapsedSec + gate.oscPhase);
    const clamped = Math.max(minX, Math.min(maxX, raw));
    gate.gapCenterX = clamped;

    if (clamped === minX || clamped === maxX) {
      gate.currentVx = 0;
    } else {
      gate.currentVx =
        gate.oscAmp * gate.oscFreq * Math.cos(gate.oscFreq * elapsedSec + gate.oscPhase);
    }
  }

  private advanceWorld(dt: number, allowGrading: boolean): void {
    const speed = this.computeScrollSpeed();
    const dy = speed * dt;
    this.distanceTravelled += dy;

    for (const gate of this.gates) {
      const prevY = gate.y;
      gate.y += dy;
      this.updateGateOscillation(gate, this.elapsedSec);

      if (!allowGrading || gate.graded) {
        continue;
      }

      const gapLeft = gate.gapCenterX - gate.gapWidth / 2;
      const gapRight = gate.gapCenterX + gate.gapWidth / 2;
      const inCollisionBand =
        Math.abs(gate.y - ORB_Y) <= 10 || (prevY < ORB_Y && gate.y >= ORB_Y);
      const outsideGap =
        this.orbX - ORB_RADIUS < gapLeft || this.orbX + ORB_RADIUS > gapRight;

      if (inCollisionBand && outsideGap) {
        if (this.invulnerableTimer > 0) {
          if (prevY < ORB_Y && gate.y >= ORB_Y) {
            gate.graded = true;
          }
          continue;
        }

        // MISS collision -> 250ms slow-mo shatter
        gate.graded = true;
        this.combo = 0;
        this.grades.push('MISS');
        this.shatterTimer = SHATTER_DURATION;
        this.spawnShatterSparks(this.orbX, ORB_Y);
        this.callouts.push({
          text: 'SHATTER',
          x: this.orbX,
          y: ORB_Y - 28,
          life: 0.55,
          maxLife: 0.55,
          color: '#ff2e93',
        });

        this.callbacks.onGrade?.({
          grade: 'MISS',
          gateIndex: gate.index,
          combo: 0,
          scoreDelta: 0,
          totalScore: this.score,
          x: this.orbX,
          y: ORB_Y,
        });
        this.emitScoreChange();
        return;
      }

      if (prevY < ORB_Y && gate.y >= ORB_Y) {
        gate.graded = true;
        this.gatesCleared += 1;

        const edgeClearance = Math.min(
          this.orbX - ORB_RADIUS - gapLeft,
          gapRight - (this.orbX + ORB_RADIUS)
        );
        const centerOffset = Math.abs(this.orbX - gate.gapCenterX);
        const perfectTolerance = 18 + Math.abs(gate.currentVx) * 0.04;

        let grade: TimingGrade;
        let scoreDelta: number;

        if (centerOffset <= perfectTolerance) {
          grade = 'PERFECT';
          this.combo += 1;
          this.maxCombo = Math.max(this.maxCombo, this.combo);
          this.perfectCount += 1;
          scoreDelta = 300 + Math.min(this.combo, 10) * 25;
          this.surgeTimer = SURGE_DURATION;
          this.shockwaves.push({
            x: this.orbX,
            y: ORB_Y,
            radius: ORB_RADIUS,
            maxRadius: 84,
            alpha: 0.95,
            color: '#00f5d4',
          });
          this.callouts.push({
            text: this.combo > 1 ? `PERFECT x${this.combo}` : 'PERFECT!',
            x: this.orbX,
            y: ORB_Y - 26,
            life: 0.65,
            maxLife: 0.65,
            color: '#00f5d4',
          });
        } else if (edgeClearance >= 0 && edgeClearance < GRAZE_THRESHOLD_PX) {
          grade = 'GRAZE';
          this.grazeCount += 1;
          this.combo = 0;
          scoreDelta = 250;
          const dir = this.orbX < gate.gapCenterX ? 1 : -1;
          this.spawnGrazeSparks(this.orbX, ORB_Y, dir);
          this.callouts.push({
            text: 'GRAZE +150',
            x: this.orbX,
            y: ORB_Y - 26,
            life: 0.65,
            maxLife: 0.65,
            color: '#ffbe0b',
          });
        } else {
          grade = 'GOOD';
          this.combo = 0;
          scoreDelta = 100;
          this.callouts.push({
            text: '+100',
            x: this.orbX,
            y: ORB_Y - 24,
            life: 0.45,
            maxLife: 0.45,
            color: '#93c5fd',
          });
        }

        this.score += scoreDelta;
        this.grades.push(grade);

        this.callbacks.onGrade?.({
          grade,
          gateIndex: gate.index,
          combo: this.combo,
          scoreDelta,
          totalScore: this.score,
          x: this.orbX,
          y: ORB_Y,
        });
        this.emitScoreChange();
      }
    }

    // Prune passed gates & spawn ahead
    while (this.gates.length > 0 && this.gates[0]!.y > LOGICAL_HEIGHT + 80) {
      this.gates.shift();
    }
    this.ensureGatesAhead();
  }

  private emitScoreChange(): void {
    const ghost = this.getGhostFrame();
    const rivalDelta =
      ghost && ghost.active ? Math.round(this.score - ghost.scoreEstimate) : undefined;
    this.lastRivalDelta = rivalDelta;
    this.callbacks.onScoreChange?.(
      this.score,
      this.combo,
      this.gatesCleared,
      rivalDelta
    );
  }

  private finalizeGameOver(prevState: GameState): void {
    const summary = this.buildSummary();
    this.lastSummary = summary;
    this.state = 'GAME_OVER';
    this.callbacks.onStateChange?.('GAME_OVER', prevState);
    this.callbacks.onRunEnd?.(summary);
  }

  private buildSummary(): RunSummary {
    const ghost = this.getGhostFrame();
    const rivalDelta =
      ghost && ghost.active
        ? Math.round(this.score - ghost.rivalScore)
        : this.lastRivalDelta;

    return {
      seed: this.seed,
      mode: this.mode,
      score: this.score,
      gatesCleared: this.gatesCleared,
      maxCombo: this.maxCombo,
      perfectCount: this.perfectCount,
      grazeCount: this.grazeCount,
      grades: [...this.grades],
      checkpoints: [...this.checkpoints],
      rivalDelta,
      timestamp: Date.now(),
    };
  }

  private spawnGrazeSparks(x: number, y: number, dir: number): void {
    for (let i = 0; i < 12; i += 1) {
      this.sparks.push({
        x,
        y,
        vx: dir * this.fxPrng.range(60, 180) + this.fxPrng.range(-30, 30),
        vy: this.fxPrng.range(-120, 120),
        life: 0.35,
        maxLife: 0.35,
        size: this.fxPrng.range(2, 4),
        color: i % 2 === 0 ? '#ffbe0b' : '#ffffff',
      });
    }
  }

  private spawnShatterSparks(x: number, y: number): void {
    for (let i = 0; i < 20; i += 1) {
      const angle = (i / 20) * Math.PI * 2 + this.fxPrng.range(-0.15, 0.15);
      const speed = this.fxPrng.range(90, 240);
      this.sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0.45,
        maxLife: 0.45,
        size: this.fxPrng.range(2.5, 5),
        color: i % 3 === 0 ? '#ff2e93' : i % 3 === 1 ? '#00f5d4' : '#ffffff',
      });
    }
  }

  private updateFx(dt: number): void {
    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      const sw = this.shockwaves[i]!;
      sw.radius += 260 * dt;
      sw.alpha = Math.max(0, 1 - sw.radius / sw.maxRadius);
      if (sw.radius >= sw.maxRadius) {
        this.shockwaves.splice(i, 1);
      }
    }

    for (let i = this.sparks.length - 1; i >= 0; i -= 1) {
      const sp = this.sparks[i]!;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.life -= dt;
      if (sp.life <= 0) {
        this.sparks.splice(i, 1);
      }
    }

    for (let i = this.callouts.length - 1; i >= 0; i -= 1) {
      const c = this.callouts[i]!;
      c.y -= 42 * dt;
      c.life -= dt;
      if (c.life <= 0) {
        this.callouts.splice(i, 1);
      }
    }
  }
}
