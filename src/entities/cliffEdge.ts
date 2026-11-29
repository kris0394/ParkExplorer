/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * TASK 37: cliff-edge warning (opt-in through park.rules.cliffEdge).
 * Looks around the player in 16 directions. If the ground falls away by at least `minDrop` metres within `reach` metres,
 * it reports how close the nearest such drop is. Parks without the setting never call this, so nothing changes for them.
 */

import { heightAt } from '../terrain/riverTerrain.ts';
import type { CliffEdgeWarning } from '../data/parks.ts';

export interface CliffEdgeReading {
  /** Distance (m) to the nearest point where the ground has fallen by at least minDrop. */
  dist: number;
  /** How far the ground has fallen at that point (m). */
  drop: number;
}

const DIRECTIONS = 16;

export function measureCliffEdge(x: number, z: number, cfg: CliffEdgeWarning): CliffEdgeReading | null {
  const h0 = heightAt(x, z);
  const steps = Math.max(2, Math.ceil(cfg.reach / 1.5));
  let best: CliffEdgeReading | null = null;
  for (let d = 0; d < DIRECTIONS; d++) {
    const a = (d / DIRECTIONS) * Math.PI * 2;
    const cx = Math.cos(a);
    const cz = Math.sin(a);
    for (let k = 1; k <= steps; k++) {
      const r = (cfg.reach * k) / steps;
      if (best && r >= best.dist) break; // cannot beat the nearest drop found so far
      const drop = h0 - heightAt(x + cx * r, z + cz * r);
      if (drop >= cfg.minDrop) {
        best = { dist: r, drop };
        break;
      }
    }
  }
  return best;
}
