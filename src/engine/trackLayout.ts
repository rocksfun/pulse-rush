import { createPrng, type SeedPrng } from '../prng/mulberry32.ts';
import { ORB_RADIUS, ORB_Y, RAIL_LEFT, RAIL_RIGHT } from './constants.ts';

export interface GateDescriptor {
  index: number;
  y: number;
  distance: number;
  baseX: number;
  gapWidth: number;
  oscAmp: number;
  oscFreq: number;
  oscPhase: number;
}

export const INITIAL_GATE_Y = 120;

export function computeGateSpacing(gateIndex: number): number {
  return Math.max(178, 250 - gateIndex * 2.4);
}

/**
 * Generates a single deterministic PhaseGate descriptor, advancing `prng`
 * in the exact order required by PulseSimulation.
 */
export function createGateDescriptor(
  index: number,
  y: number,
  prng: SeedPrng
): GateDescriptor {
  const distance = ORB_Y - y;
  if (index === 0) {
    return {
      index: 0,
      y,
      distance,
      baseX: RAIL_RIGHT,
      gapWidth: 104,
      oscAmp: 0,
      oscFreq: 0,
      oscPhase: 0,
    };
  }

  const gapWidth = Math.max(76, 104 - index * 1.0);
  const baseX = prng.pick([RAIL_LEFT, RAIL_RIGHT]);
  const maxSafeAmp = Math.max(0, Math.min(22, gapWidth / 2 - ORB_RADIUS - 4));
  const minAmp = Math.min(12, maxSafeAmp);
  const upperAmp = Math.min(maxSafeAmp, 18 + index * 1.5);
  const oscAmp =
    index >= 2 && maxSafeAmp > 0
      ? prng.range(minAmp, Math.max(minAmp, upperAmp))
      : 0;
  const oscFreq = index >= 2 ? prng.range(1.4, 2.8) : 0;
  const oscPhase = index >= 2 ? prng.range(0, Math.PI * 2) : 0;

  return {
    index,
    y,
    distance,
    baseX,
    gapWidth,
    oscAmp,
    oscFreq,
    oscPhase,
  };
}

/**
 * Computes deterministic gate positions (travelled distance + base rail X)
 * for a given seed up to `maxDistance`.
 */
export function computeTrackGateLayout(
  seed: string,
  maxDistance: number
): GateDescriptor[] {
  const prng = createPrng(seed);
  const safeMaxDist = Number.isFinite(maxDistance) ? Math.max(0, maxDistance) : 0;
  const gates: GateDescriptor[] = [];

  let index = 0;
  let y = INITIAL_GATE_Y;
  const first = createGateDescriptor(index, y, prng);
  gates.push(first);

  while (gates[gates.length - 1]!.distance < safeMaxDist && gates.length < 5000) {
    index += 1;
    y -= computeGateSpacing(index);
    gates.push(createGateDescriptor(index, y, prng));
  }

  return gates;
}
