import type { GhostFrame, RivalGhostPayload } from '../contracts/types.ts';
import {
  CHECKPOINT_INTERVAL_TICKS,
  FIXED_DT,
  RAIL_LEFT,
} from '../engine/constants.ts';
import { computeTrackGateLayout } from '../engine/trackLayout.ts';

export const CHECKPOINT_INTERVAL_SEC = CHECKPOINT_INTERVAL_TICKS * FIXED_DT;
const GHOST_DASH_LEAD_PX = 55;

export function createGhostProvider(
  payload: RivalGhostPayload
): (elapsedSec: number, distance: number) => GhostFrame {
  const safeRivalScore = Number.isFinite(payload.rivalScore)
    ? Math.max(0, Math.round(payload.rivalScore))
    : 0;

  const cumDistances: number[] = [0];
  let runningDist = 0;
  for (const cp of payload.checkpoints) {
    const safeDelta = Number.isFinite(cp) && cp > 0 ? Math.round(cp) : 0;
    runningDist += safeDelta;
    cumDistances.push(runningDist);
  }
  const totalDist = runningDist;

  const gates = computeTrackGateLayout(
    payload.seed,
    Math.max(totalDist + 400, 1000)
  );
  const totalGatesInRun = gates.filter((g) => g.distance <= totalDist).length;

  return (elapsedSec: number, _distance: number): GhostFrame => {
    const t = Number.isFinite(elapsedSec) && elapsedSec > 0 ? elapsedSec : 0;

    if (payload.checkpoints.length === 0) {
      return {
        active: true,
        rivalName: payload.rivalName,
        rivalScore: safeRivalScore,
        x: RAIL_LEFT,
        progressY: 0,
        scoreEstimate: 0,
        finished: true,
      };
    }

    const rawIdx = t / CHECKPOINT_INTERVAL_SEC;
    const finished = rawIdx >= payload.checkpoints.length;

    let progressY: number;
    if (finished) {
      progressY = totalDist;
    } else {
      const lo = Math.max(0, Math.min(cumDistances.length - 2, Math.floor(rawIdx)));
      const hi = lo + 1;
      const frac = Math.max(0, Math.min(1, rawIdx - lo));
      const dLo = cumDistances[lo] ?? 0;
      const dHi = cumDistances[hi] ?? dLo;
      progressY = dLo + (dHi - dLo) * frac;
    }

    // Count gates cleared at progressY and resolve deterministic lateral X
    let gatesPassed = 0;
    let prevX = RAIL_LEFT;
    let nextGateX = RAIL_LEFT;
    let nextGateDist = Number.POSITIVE_INFINITY;

    for (let i = 0; i < gates.length; i += 1) {
      const gate = gates[i]!;
      if (gate.distance <= progressY) {
        gatesPassed += 1;
        prevX = gate.baseX;
      } else {
        nextGateX = gate.baseX;
        nextGateDist = gate.distance;
        break;
      }
    }

    let x = prevX;
    if (Number.isFinite(nextGateDist) && nextGateX !== prevX) {
      const distToNext = nextGateDist - progressY;
      if (distToNext <= GHOST_DASH_LEAD_PX) {
        const u = Math.max(
          0,
          Math.min(1, (GHOST_DASH_LEAD_PX - distToNext) / GHOST_DASH_LEAD_PX)
        );
        const eased = 1 - Math.pow(1 - u, 3);
        x = prevX + (nextGateX - prevX) * eased;
      }
    }

    let scoreEstimate: number;
    if (finished) {
      scoreEstimate = safeRivalScore;
    } else if (totalGatesInRun > 0) {
      scoreEstimate = Math.round(
        safeRivalScore * Math.min(1, gatesPassed / totalGatesInRun)
      );
    } else if (totalDist > 0) {
      scoreEstimate = Math.round(
        safeRivalScore * Math.min(1, progressY / totalDist)
      );
    } else {
      scoreEstimate = 0;
    }

    const clampedScore = Number.isFinite(scoreEstimate)
      ? Math.max(0, Math.min(safeRivalScore, scoreEstimate))
      : 0;

    return {
      active: true,
      rivalName: payload.rivalName,
      rivalScore: safeRivalScore,
      x: Number.isFinite(x) ? x : RAIL_LEFT,
      progressY: Number.isFinite(progressY) ? progressY : 0,
      scoreEstimate: clampedScore,
      finished,
    };
  };
}
