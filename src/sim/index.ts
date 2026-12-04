import type { Sim, SimOptions } from '../types';
import { createEngine } from './engine';

export { LAYOUTS, DEFAULT_KEYFRAMES } from './layouts';
export { effectiveSigma, runDay } from './engine';

export function createSim(opts?: SimOptions): Sim {
  return createEngine(opts).sim;
}
