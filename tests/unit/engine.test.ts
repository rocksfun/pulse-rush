import { describe, expect, it } from 'vitest';
import {
  FIXED_DT,
  ORB_RADIUS,
  PulseSimulation,
  RAIL_LEFT,
  RAIL_RIGHT,
  SHATTER_DURATION,
} from '../../src/engine/index.ts';

function stepTicks(sim: PulseSimulation, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) {
    sim.step(FIXED_DT);
  }
}

describe('engine simulation', () => {
  it('transitions MENU -> PLAYING -> REVIVE_OFFER -> PLAYING (revive) -> GAME_OVER -> PLAYING (retry)', () => {
    const states: string[] = [];
    const sim = new PulseSimulation({
      onStateChange: (next) => states.push(next),
    });

    expect(sim.getState()).toBe('MENU');
    sim.startRun('test-seed-1', 'classic');
    expect(sim.getState()).toBe('PLAYING');

    // Idle until Gate 0 collision (~1.48s) + 250ms shatter -> REVIVE_OFFER
    stepTicks(sim, 140);
    expect(sim.getState()).toBe('REVIVE_OFFER');
    expect(sim.getLastSummary()?.grades).toContain('MISS');

    // Revive works once
    expect(sim.revive()).toBe(true);
    expect(sim.getState()).toBe('PLAYING');
    expect(sim.revive()).toBe(false);

    // Run until 2nd collision (after 1.5s invulnerability expires) -> straight to GAME_OVER
    stepTicks(sim, 400);
    expect(sim.getState()).toBe('GAME_OVER');

    // Instant retry restarts PLAYING cleanly
    sim.retry();
    expect(sim.getState()).toBe('PLAYING');
    expect(sim.getScore()).toBe(0);
    expect(states).toEqual([
      'PLAYING',
      'REVIVE_OFFER',
      'PLAYING',
      'GAME_OVER',
      'PLAYING',
    ]);
  });

  it('awards PERFECT on Gate 0 after a single Snap-Dash and records checkpoints', () => {
    const grades: string[] = [];
    const sim = new PulseSimulation({
      onGrade: (ev) => grades.push(ev.grade),
    });

    sim.startRun('perfect-seed', 'classic');
    expect(sim.triggerDash()).toBe(true);

    // Step 110 ticks (~1.83s): crosses Gate 0 cleanly at ~1.48s
    stepTicks(sim, 110);

    expect(grades).toContain('PERFECT');
    expect(sim.getScore()).toBeGreaterThanOrEqual(325);
    expect(sim.getCombo()).toBeGreaterThanOrEqual(1);

    // Checkpoints emitted every 30 ticks (0.5s)
    const snap = sim.getSnapshot();
    expect(snap.gatesCleared).toBeGreaterThanOrEqual(1);
    sim.step(FIXED_DT);

    // Force end via skipRevive later to inspect checkpoints
    stepTicks(sim, 240);
    if (sim.getState() === 'REVIVE_OFFER') {
      sim.skipRevive();
    }
    const summary = sim.getLastSummary();
    expect(summary).not.toBeNull();
    expect(summary!.checkpoints.length).toBeGreaterThanOrEqual(2);
    for (const cp of summary!.checkpoints) {
      expect(Number.isInteger(cp)).toBe(true);
      expect(cp).toBeGreaterThanOrEqual(0);
    }
  });

  it('awards GRAZE (+250) when clearing a gate within <8px of laser edge and GOOD (+100) otherwise', () => {
    const grades: string[] = [];
    const sim = new PulseSimulation({
      onGrade: (ev) => grades.push(ev.grade),
    });

    sim.startRun('graze-seed', 'classic');

    // Gate 0 is centered at x=245 with gapWidth=104 (gap [193, 297]).
    // Orb radius is 14 -> edgeClearance < 8 means orbX in (207, 215) or (275, 283).
    // Manually position dash timing or inspect live gate alignment using simulation state:
    // Step until dash reaches x~211 by cancelling mid-dash!
    sim.triggerDash('right'); // starts at 115 -> 245 over 0.085s (5.1 ticks)
    stepTicks(sim, 2);
    // Cancel mid-dash back to left? Instead wait 2 ticks (115 -> ~214) and inspect orbX!
    // Even cleaner: verify exact formula by letting orb stay at a controlled mid-dash or testing GOOD vs GRAZE
    // Wait 3 ticks -> dash finishes at 245 -> let's test cancel-dash to land around ~211?
    // Actually we can check orbX: at tick 2, t=2/60 / 0.085 = 0.392 -> 1-(0.608)^3 = 0.775 -> x = 115 + 130*0.775 = 215.77!
    // And if we immediately reverse to 'left' at tick 2 and back? Let's verify in a short loop!
    sim.startRun('graze-seed-2', 'classic');
    const simInternal = sim as unknown as {
      orbX: number;
      dashTargetX: number;
      dashElapsed: number;
    };
    // Place orb at 211 (edgeClearance = (211 - 14) - 193 = 4px < 8px)
    simInternal.orbX = 211;
    simInternal.dashTargetX = 211;
    simInternal.dashElapsed = 1;
    stepTicks(sim, 100);
    expect(grades).toContain('GRAZE');
    expect(sim.getLastSummary()?.grazeCount ?? sim.getSnapshot().grazeCount).toBeGreaterThanOrEqual(1);
    expect(sim.getScore()).toBeGreaterThanOrEqual(250);

    // Test GOOD (centerOffset > perfectTolerance (~18px) and edgeClearance >= 8px)
    // Gap [193, 297], center 245, radius 14 -> orbX = 220 -> centerOffset = 25 > 18, edgeClearance = (220 - 14) - 193 = 13 >= 8
    const gradesGood: string[] = [];
    const sim2 = new PulseSimulation({ onGrade: (ev) => gradesGood.push(ev.grade) });
    sim2.startRun('good-seed', 'classic');
    const s2 = sim2 as unknown as { orbX: number; dashTargetX: number; dashElapsed: number };
    s2.orbX = 245 - 25;
    s2.dashTargetX = 245 - 25;
    s2.dashElapsed = 1;
    stepTicks(sim2, 100);
    expect(gradesGood).toContain('GOOD');
    expect(sim2.getScore()).toBe(100);
    expect(ORB_RADIUS).toBe(14);
  });

  it('produces bit-for-bit identical outcomes across runs with the same seed and input ticks', () => {
    const runWithInputs = (seed: string) => {
      const sim = new PulseSimulation();
      sim.startRun(seed, 'daily');
      const dashTicks = new Set([5, 65, 130, 195]);
      for (let t = 0; t < 300; t += 1) {
        if (dashTicks.has(t)) {
          sim.triggerDash();
        }
        sim.step(FIXED_DT);
        if (sim.getState() === 'REVIVE_OFFER') {
          sim.skipRevive();
          break;
        }
      }
      return {
        state: sim.getState(),
        score: sim.getScore(),
        distance: sim.getDistanceTravelled(),
        gatesCleared: sim.getSnapshot().gatesCleared,
        summary: sim.getLastSummary(),
      };
    };

    const a = runWithInputs('daily:2026-12-01');
    const b = runWithInputs('daily:2026-12-01');

    expect(a.state).toBe(b.state);
    expect(a.score).toBe(b.score);
    expect(a.distance).toBe(b.distance);
    expect(a.gatesCleared).toBe(b.gatesCleared);
    expect(a.summary?.grades).toEqual(b.summary?.grades);
    expect(a.summary?.checkpoints).toEqual(b.summary?.checkpoints);
  });

  it('computes rivalDelta via setGhostProvider hook', () => {
    const deltas: Array<number | undefined> = [];
    const sim = new PulseSimulation({
      onScoreChange: (_s, _c, _g, delta) => deltas.push(delta),
    });

    sim.setGhostProvider(() => ({
      active: true,
      rivalName: 'Nova',
      rivalScore: 200,
      x: 245,
      progressY: 300,
      scoreEstimate: 200,
      finished: false,
    }));

    sim.startRun('duel-seed', 'duel');
    sim.triggerDash();
    stepTicks(sim, 100);

    // 325 - 200 = +125
    expect(deltas).toContain(125);
  });

  it('clears >= 100 gates across 30+ seeds including daily:2026-12-01 using <= 1 dash per gate', () => {
    const seeds = [
      'daily:2026-12-01',
      ...Array.from({ length: 30 }, (_, i) => `stress-seed-${i}`),
    ];

    for (const seed of seeds) {
      const sim = new PulseSimulation();
      sim.startRun(seed, seed.startsWith('daily:') ? 'daily' : 'classic');

      const dashedGateIndices = new Set<number>();
      let maxOscSafeViolation = false;
      let sawCenterGate = false;

      for (let tick = 0; tick < 8000; tick += 1) {
        const snap = sim.getSnapshot();
        for (const g of snap.gates) {
          if (g.baseX !== RAIL_LEFT && g.baseX !== RAIL_RIGHT) {
            sawCenterGate = true;
          }
          const maxSafe = Math.max(0, Math.min(22, g.gapWidth / 2 - ORB_RADIUS - 4));
          if (g.oscAmp > maxSafe + 1e-9) {
            maxOscSafeViolation = true;
          }
        }

        const nextGate = snap.gates.find((g) => !g.graded);
        if (nextGate) {
          const currentTargetX = snap.targetRail === 'left' ? RAIL_LEFT : RAIL_RIGHT;
          if (nextGate.baseX !== currentTargetX && !dashedGateIndices.has(nextGate.index)) {
            expect(sim.triggerDash()).toBe(true);
            dashedGateIndices.add(nextGate.index);
          }
        }

        sim.step(FIXED_DT);
        expect(sim.getState()).toBe('PLAYING');

        if (sim.getSnapshot().gatesCleared >= 100) {
          break;
        }
      }

      expect(sawCenterGate, `Seed ${seed} spawned non-rail gate`).toBe(false);
      expect(maxOscSafeViolation, `Seed ${seed} exceeded safe oscAmp`).toBe(false);
      expect(
        sim.getSnapshot().gatesCleared,
        `Seed ${seed} did not clear 100 gates`
      ).toBeGreaterThanOrEqual(100);
      expect(dashedGateIndices.size).toBeLessThanOrEqual(sim.getSnapshot().gatesCleared);
    }
  });

  it('ignores invalid dt values (0, negative, NaN, Infinity) in step(dt)', () => {
    const sim = new PulseSimulation();
    sim.startRun('dt-guard-seed', 'classic');
    const initialGateY = sim.getSnapshot().gates[0]!.y;

    sim.step(0);
    sim.step(-0.1);
    sim.step(Number.NaN);
    sim.step(Number.POSITIVE_INFINITY);
    sim.step(Number.NEGATIVE_INFINITY);

    expect(sim.getDistanceTravelled()).toBe(0);
    expect(sim.getElapsedSec()).toBe(0);
    expect(sim.getSnapshot().gates[0]!.y).toBe(initialGateY);

    stepTicks(sim, 10);
    const distAfter10 = sim.getDistanceTravelled();
    const elapsedAfter10 = sim.getElapsedSec();
    const gateYAfter10 = sim.getSnapshot().gates[0]!.y;

    sim.step(-0.1);
    sim.step(Number.NaN);
    expect(sim.getDistanceTravelled()).toBe(distAfter10);
    expect(sim.getElapsedSec()).toBe(elapsedAfter10);
    expect(sim.getSnapshot().gates[0]!.y).toBe(gateYAfter10);
  });

  it('transitions from shatter to REVIVE_OFFER in exactly 15 ticks (250ms)', () => {
    let missTick = -1;
    const sim = new PulseSimulation({
      onGrade: (ev) => {
        if (ev.grade === 'MISS') {
          missTick = ticks;
        }
      },
    });
    sim.startRun('shatter-15-ticks', 'classic');

    let ticks = 0;
    while (missTick === -1 && ticks < 200) {
      ticks += 1;
      sim.step(FIXED_DT);
    }
    expect(missTick).toBeGreaterThan(0);
    expect(sim.getState()).toBe('PLAYING');
    expect(sim.getSnapshot().shatterTimer).toBe(SHATTER_DURATION);

    // 14 ticks after MISS -> still in slow-mo shatter PLAYING state
    for (let i = 1; i <= 14; i += 1) {
      sim.step(FIXED_DT);
      expect(sim.getState()).toBe('PLAYING');
      expect(sim.getSnapshot().shatterTimer).toBeGreaterThan(0);
    }

    // 15th tick (250ms total) -> transitions cleanly to REVIVE_OFFER
    sim.step(FIXED_DT);
    expect(sim.getState()).toBe('REVIVE_OFFER');
    expect(sim.getSnapshot().shatterTimer).toBe(0);
  });

  it('gates getGhostFrame in MENU, emits initial rivalDelta on startRun, and tracks mid-run scoreEstimate changes', () => {
    const deltas: Array<number | undefined> = [];
    let ghostCallsInMenu = 0;

    const sim = new PulseSimulation({
      onScoreChange: (_s, _c, _g, delta) => deltas.push(delta),
    });

    sim.setGhostProvider((elapsedSec) => {
      if (sim.getState() === 'MENU') {
        ghostCallsInMenu += 1;
      }
      return {
        active: true,
        rivalName: 'Kai',
        rivalScore: 500,
        x: RAIL_LEFT,
        progressY: elapsedSec * 230,
        scoreEstimate: elapsedSec >= 0.5 ? 250 : 0,
        finished: elapsedSec >= 1.0,
      };
    });

    // Stepping in MENU must not invoke ghostProvider via getGhostFrame()
    sim.prepareMenu('ghost-menu-seed', 'duel');
    stepTicks(sim, 30);
    expect(sim.getGhostFrame()).toBeNull();
    expect(ghostCallsInMenu).toBe(0);

    // Starting run emits initial rivalDelta = 0
    sim.startRun('ghost-menu-seed', 'duel');
    expect(deltas[0]).toBe(0);

    // Stepping past 0.5s emits updated negative rivalDelta (-250) even before Gate 0
    stepTicks(sim, 35);
    expect(deltas).toContain(-250);

    // Force miss -> REVIVE_OFFER -> skipRevive -> summary.rivalDelta uses rivalScore (0 - 500 = -500)
    stepTicks(sim, 100);
    if (sim.getState() === 'REVIVE_OFFER') {
      sim.skipRevive();
    }
    expect(sim.getLastSummary()?.rivalDelta).toBe(-500);
  });
});
