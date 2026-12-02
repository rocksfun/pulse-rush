import type { SoundEngine } from '../audio/soundEngine.ts';
import type {
  EngineCallbacks,
  GameMode,
  GameState,
  GhostFrame,
  RunSummary,
} from '../contracts/types.ts';
import { FIXED_DT, MAX_FRAME_DELTA } from './constants.ts';
import { PulseRenderer } from './renderer.ts';
import { PulseSimulation, type SimulationSnapshot } from './simulation.ts';

export class PulseEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly sim: PulseSimulation;
  private readonly renderer: PulseRenderer;
  private readonly sound: SoundEngine;

  private rafId: number | null = null;
  private lastTimestamp = 0;
  private accumulator = 0;
  private resizeObserver: ResizeObserver | null = null;
  private destroyed = false;
  private staticFrameRendered = false;

  private readonly onPointerDownBound: (ev: PointerEvent) => void;
  private readonly onKeyDownBound: (ev: KeyboardEvent) => void;
  private readonly onWindowResizeBound: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    sound: SoundEngine,
    callbacks: EngineCallbacks = {}
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sound = sound;
    this.renderer = new PulseRenderer();

    this.sim = new PulseSimulation({
      ...callbacks,
      onGrade: (ev) => {
        switch (ev.grade) {
          case 'PERFECT':
            this.sound.playPerfect(ev.combo);
            break;
          case 'GOOD':
            this.sound.playGood();
            break;
          case 'GRAZE':
            this.sound.playGraze();
            break;
          case 'MISS':
            this.sound.playMiss();
            break;
        }
        callbacks.onGrade?.(ev);
      },
      onDash: (targetX, fromX) => {
        this.sound.playDash();
        callbacks.onDash?.(targetX, fromX);
      },
    });

    this.onPointerDownBound = this.handlePointerDown.bind(this);
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onWindowResizeBound = this.handleResize.bind(this);

    this.bindEvents();
    this.handleResize();
    this.startLoop();
  }

  public prepareMenu(seed: string, mode: GameMode): void {
    this.staticFrameRendered = false;
    this.sim.prepareMenu(seed, mode);
    this.renderFrame(1);
  }

  public startRun(seed: string, mode: GameMode): void {
    this.sound.unlock();
    this.accumulator = 0;
    this.staticFrameRendered = false;
    this.sim.startRun(seed, mode);
    this.renderFrame(1);
  }

  public retry(): void {
    this.sound.unlock();
    this.accumulator = 0;
    this.staticFrameRendered = false;
    this.sim.retry();
    this.renderFrame(1);
  }

  public revive(): boolean {
    this.sound.unlock();
    const ok = this.sim.revive();
    if (ok) {
      this.sound.playRevive();
      this.accumulator = 0;
      this.staticFrameRendered = false;
      this.renderFrame(1);
    }
    return ok;
  }

  public skipRevive(): boolean {
    const ok = this.sim.skipRevive();
    if (ok) {
      this.staticFrameRendered = false;
    }
    return ok;
  }

  public getState(): GameState {
    return this.sim.getState();
  }

  public getSeed(): string {
    return this.sim.getSeed();
  }

  public getMode(): GameMode {
    return this.sim.getMode();
  }

  public getLastSummary(): RunSummary | null {
    return this.sim.getLastSummary();
  }

  public setGhostProvider(
    provider: ((elapsedSec: number, distance: number) => GhostFrame | null) | null
  ): void {
    this.sim.setGhostProvider(provider);
  }

  public setSkin(skinId: string): void {
    this.staticFrameRendered = false;
    this.renderer.setSkin(skinId);
  }

  public getSkin(): string {
    return this.renderer.getSkin();
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('resize', this.onWindowResizeBound);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private bindEvents(): void {
    // Unified pointerdown (never bind both touchstart + click to prevent double-firing)
    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('resize', this.onWindowResizeBound);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.handleResize();
      });
      this.resizeObserver.observe(this.canvas);
    }
  }

  private handlePointerDown(ev: PointerEvent): void {
    if (ev.pointerType === 'mouse' && ev.button !== 0) {
      return;
    }
    if (this.sim.getState() !== 'PLAYING') {
      return;
    }
    ev.preventDefault();
    this.sound.unlock();
    this.sim.triggerDash();
  }

  private handleKeyDown(ev: KeyboardEvent): void {
    if (this.sim.getState() !== 'PLAYING') {
      return;
    }
    if (ev.repeat) return;

    if (ev.code === 'Space' || ev.code === 'ArrowUp' || ev.code === 'Enter') {
      ev.preventDefault();
      this.sound.unlock();
      this.sim.triggerDash();
    } else if (ev.code === 'ArrowLeft' || ev.code === 'KeyA') {
      ev.preventDefault();
      this.sound.unlock();
      this.sim.triggerDash('left');
    } else if (ev.code === 'ArrowRight' || ev.code === 'KeyD') {
      ev.preventDefault();
      this.sound.unlock();
      this.sim.triggerDash('right');
    }
  }

  private handleResize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const width = rect.width || this.canvas.clientWidth || 360;
    const height = rect.height || this.canvas.clientHeight || 640;
    this.staticFrameRendered = false;
    this.renderer.resize(this.canvas, width, height);
  }

  private startLoop(): void {
    this.lastTimestamp = performance.now();
    const tick = (now: number) => {
      if (this.destroyed) return;

      const rawDelta = Math.max(0, (now - this.lastTimestamp) / 1000);
      this.lastTimestamp = now;
      const clampedDelta = Math.min(MAX_FRAME_DELTA, rawDelta);
      this.accumulator += clampedDelta;

      while (this.accumulator >= FIXED_DT) {
        this.sim.step(FIXED_DT);
        this.accumulator -= FIXED_DT;
      }

      const snap = this.sim.getSnapshot();
      const isStaticModalState =
        snap.state === 'GAME_OVER' || snap.state === 'REVIVE_OFFER';
      const hasActiveFx =
        snap.shockwaves.length > 0 ||
        snap.sparks.length > 0 ||
        snap.callouts.length > 0;

      if (isStaticModalState && !hasActiveFx) {
        if (!this.staticFrameRendered) {
          const alpha = this.accumulator / FIXED_DT;
          this.renderSnapshot(snap, alpha);
          this.staticFrameRendered = true;
        }
      } else {
        this.staticFrameRendered = false;
        const alpha = this.accumulator / FIXED_DT;
        this.renderSnapshot(snap, alpha);
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private renderFrame(alpha: number): void {
    if (!this.ctx) return;
    this.renderSnapshot(this.sim.getSnapshot(), alpha);
  }

  private renderSnapshot(snap: SimulationSnapshot, alpha: number): void {
    if (!this.ctx) return;
    const ghost = this.sim.getGhostFrame();
    this.renderer.render(this.ctx, snap, alpha, ghost);
  }
}
