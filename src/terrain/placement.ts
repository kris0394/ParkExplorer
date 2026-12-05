/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * TASK 42, MILESTONE 1: terrain-aware structure placement.
 *
 * Pure arithmetic (no Three.js). Every ground height comes from heightAt, the DRAWN terrain surface, so whatever the terrain
 * modifiers build (hills, badlands relief, roads, river, and later the canyon) is already included.
 *
 * Why it exists: a structure placed at the right height at its CENTRE is not necessarily grounded across its whole footprint.
 * On a slope one side floats and the other side is buried (the Task 36 rock-window bug, the Task 24c fire tower legs).
 * This module samples the whole footprint, picks a placement mode, works out the footing under every support point,
 * and can detect floating, buried or unsupported structures.
 *
 * It is OPT-IN. Nothing that already exists calls it except bridges that set `placement: 'sampled'`.
 * Existing hard-coded grounding fixes stay exactly as they are until a replacement has been validated (see docs/grand-canyon).
 */

import { heightAt, getRiverWaterY } from './riverTerrain.ts';
import type { TrailBridge } from '../data/parkStructure.ts';

/** A ground height function. Defaults to the drawn terrain; tests may pass their own. */
export type GroundFn = (x: number, z: number) => number;

export type FootprintShape =
  | { kind: 'rect'; x: number; z: number; /** THREE rotation.y */ yaw: number; halfW: number; halfD: number }
  | { kind: 'circle'; x: number; z: number; radius: number };

export interface GroundPoint { x: number; z: number; y: number }

export interface FootprintStats {
  points: GroundPoint[];
  centre: GroundPoint;
  min: number;
  max: number;
  mean: number;
  /** max minus min across the whole footprint */
  spread: number;
}

/** Local (lx, lz) of a rotated rectangle to world, in THREE's rotation.y convention (the one every builder uses). */
export function rectToWorld(cx: number, cz: number, yaw: number, lx: number, lz: number): [number, number] {
  return [cx + lx * Math.cos(yaw) + lz * Math.sin(yaw), cz - lx * Math.sin(yaw) + lz * Math.cos(yaw)];
}

/** Samples the drawn ground over a whole footprint (a grid of n+1 by n+1 points for a rectangle, rings for a circle). */
export function sampleFootprint(shape: FootprintShape, n = 5, ground: GroundFn = heightAt): FootprintStats {
  const points: GroundPoint[] = [];
  if (shape.kind === 'rect') {
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const lx = -shape.halfW + (2 * shape.halfW * i) / n;
      const lz = -shape.halfD + (2 * shape.halfD * j) / n;
      const [x, z] = rectToWorld(shape.x, shape.z, shape.yaw, lx, lz);
      points.push({ x, z, y: ground(x, z) });
    }
  } else {
    points.push({ x: shape.x, z: shape.z, y: ground(shape.x, shape.z) });
    const rings = Math.max(1, Math.floor(n / 2));
    for (let r = 1; r <= rings; r++) {
      const rr = (shape.radius * r) / rings;
      const count = 8 * r;
      for (let a = 0; a < count; a++) {
        const t = (a / count) * Math.PI * 2;
        const x = shape.x + Math.cos(t) * rr, z = shape.z + Math.sin(t) * rr;
        points.push({ x, z, y: ground(x, z) });
      }
    }
  }
  const ys = points.map(p => p.y);
  const min = Math.min(...ys), max = Math.max(...ys);
  const centre = { x: shape.x, z: shape.z, y: ground(shape.x, shape.z) };
  return { points, centre, min, max, mean: ys.reduce((a, b) => a + b, 0) / ys.length, spread: max - min };
}

/** The points a structure stands on: the corners (pulled in 5 percent) and centre of a rectangle, or the rim and centre of a circle. */
export function supportPoints(shape: FootprintShape): { x: number; z: number }[] {
  if (shape.kind === 'rect') {
    const w = shape.halfW * 0.95, d = shape.halfD * 0.95;
    const pts = [[-w, -d], [w, -d], [w, d], [-w, d], [0, 0]].map(([lx, lz]) => {
      const [x, z] = rectToWorld(shape.x, shape.z, shape.yaw, lx, lz);
      return { x, z };
    });
    return pts;
  }
  const pts = [{ x: shape.x, z: shape.z }];
  for (let a = 0; a < 8; a++) pts.push({ x: shape.x + Math.cos((a * Math.PI) / 4) * shape.radius * 0.95, z: shape.z + Math.sin((a * Math.PI) / 4) * shape.radius * 0.95 });
  return pts;
}

// ---------------------------------------------------------------------------------------------------------------------
// Placement modes
// ---------------------------------------------------------------------------------------------------------------------

/**
 * ground-relative  one height from the ground at the centre (the old behaviour; fine on flat ground, floats/buries on slopes)
 * absolute         a height the author gives (a deck at a fixed level)
 * level-lowest     a level platform at the LOWEST ground under the footprint (nothing floats; uphill parts are cut into the slope)
 * level-highest    a level platform at the HIGHEST ground (nothing is buried; downhill parts stand on footings)
 * level-mean       a level platform at the average ground (a balance of the two)
 * conform          a tilted plane fitted to the ground (the structure follows the slope; no footings needed apart from small residuals)
 */
export type PlacementMode = 'ground-relative' | 'absolute' | 'level-lowest' | 'level-highest' | 'level-mean' | 'conform';

export interface PlacementOptions {
  /** Required for mode 'absolute'. */
  absoluteY?: number;
  /** Lift of the underside above the chosen base (default 0). */
  offset?: number;
  /** How far a footing is sunk below the ground (default 0.3 m). */
  embed?: number;
  /** A footing taller than this is reported as a warning (default 12 m). */
  maxColumn?: number;
  /** Gap above the ground that still counts as touching (default 0.25 m). */
  floatTol?: number;
  /** Depth under the ground that still counts as acceptable (default 0.3 m). */
  buryTol?: number;
  /** A support buried deeper than this is reported as a warning (default 1.5 m). */
  maxBuried?: number;
  /** Samples per side for the footprint grid (default 5). */
  samples?: number;
  ground?: GroundFn;
}

export interface SupportPlan {
  x: number;
  z: number;
  groundY: number;
  /** Where the structure's underside is at this support. */
  targetY: number;
  /** targetY minus groundY: above 0 floats, below 0 is buried. */
  gap: number;
  /** Footing height needed from (groundY - embed) up to targetY; 0 when none is needed. */
  columnHeight: number;
  /** Metres of the structure under the ground at this support (0 if none). */
  buried: number;
}

export interface PlacementPlan {
  mode: PlacementMode;
  /** Underside height at the footprint centre. */
  baseY: number;
  /** Slopes (metres of height per metre) of the fitted plane, only for 'conform'. */
  tilt: { slopeX: number; slopeZ: number } | null;
  stats: FootprintStats;
  supports: SupportPlan[];
  warnings: string[];
}

/** Least-squares plane y = a + bx*(x - cx) + bz*(z - cz) through the sampled points. */
function fitPlane(stats: FootprintStats): { a: number; bx: number; bz: number } {
  const cx = stats.centre.x, cz = stats.centre.z;
  let sxx = 0, szz = 0, sxz = 0, sxy = 0, szy = 0, sy = 0;
  const n = stats.points.length;
  for (const p of stats.points) {
    const dx = p.x - cx, dz = p.z - cz;
    sxx += dx * dx; szz += dz * dz; sxz += dx * dz; sxy += dx * p.y; szy += dz * p.y; sy += p.y;
  }
  const det = sxx * szz - sxz * sxz;
  const a = sy / n; // points are centred on (cx, cz) for a symmetric footprint, so the mean is the plane height at the centre
  if (Math.abs(det) < 1e-9) return { a, bx: 0, bz: 0 };
  const bx = (sxy * szz - szy * sxz) / det;
  const bz = (szy * sxx - sxy * sxz) / det;
  return { a, bx, bz };
}

/** Works out where a structure's underside goes and what footing each support point needs. */
export function planPlacement(shape: FootprintShape, mode: PlacementMode, opts: PlacementOptions = {}): PlacementPlan {
  const ground = opts.ground ?? heightAt;
  const embed = opts.embed ?? 0.3;
  const floatTol = opts.floatTol ?? 0.25;
  const buryTol = opts.buryTol ?? 0.3;
  const stats = sampleFootprint(shape, opts.samples ?? 5, ground);
  const offset = opts.offset ?? 0;
  const warnings: string[] = [];
  let baseY: number;
  let tilt: PlacementPlan['tilt'] = null;
  let plane: { a: number; bx: number; bz: number } | null = null;
  switch (mode) {
    case 'absolute':
      if (typeof opts.absoluteY !== 'number' || !Number.isFinite(opts.absoluteY)) { warnings.push("mode 'absolute' needs a finite absoluteY"); baseY = stats.centre.y; }
      else baseY = opts.absoluteY;
      break;
    case 'level-lowest': baseY = stats.min; break;
    case 'level-highest': baseY = stats.max; break;
    case 'level-mean': baseY = stats.mean; break;
    case 'conform':
      plane = fitPlane(stats);
      baseY = plane.a;
      tilt = { slopeX: plane.bx, slopeZ: plane.bz };
      break;
    default: baseY = stats.centre.y;
  }
  baseY += offset;
  const supports: SupportPlan[] = supportPoints(shape).map(sp => {
    const g = ground(sp.x, sp.z);
    const t = plane ? plane.a + offset + plane.bx * (sp.x - shape.x) + plane.bz * (sp.z - shape.z) : baseY;
    const gap = t - g;
    return { x: sp.x, z: sp.z, groundY: g, targetY: t, gap, columnHeight: gap > floatTol ? gap + embed : 0, buried: gap < -buryTol ? -gap : 0 };
  });
  const maxColumn = opts.maxColumn ?? 12, maxBuried = opts.maxBuried ?? 1.5;
  const tall = Math.max(...supports.map(s => s.columnHeight));
  const deep = Math.max(...supports.map(s => s.buried));
  if (tall > maxColumn) warnings.push(`a footing ${tall.toFixed(1)} m tall is needed; try 'level-lowest' or 'conform', or flatten the ground locally`);
  if (deep > maxBuried) warnings.push(`part of the structure is buried ${deep.toFixed(1)} m; try 'level-highest' or 'conform'`);
  if (!Number.isFinite(baseY)) warnings.push('placement height is not finite');
  return { mode, baseY, tilt, stats, supports, warnings };
}

/** A box-shaped footing for a support point (centre and size), from below the ground up to the underside. */
export interface FootingBox { x: number; z: number; cy: number; height: number; bottomY: number; topY: number }

/** Footings for every support that needs one. Width is up to the builder. */
export function footingBoxes(plan: PlacementPlan, embed = 0.3): FootingBox[] {
  return plan.supports.filter(s => s.columnHeight > 0).map(s => {
    const bottomY = s.groundY - embed;
    return { x: s.x, z: s.z, cy: (bottomY + s.targetY) / 2, height: s.targetY - bottomY, bottomY, topY: s.targetY };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Detection of floating, buried and unsupported structures
// ---------------------------------------------------------------------------------------------------------------------

export type GroundingIssueKind = 'floating' | 'unsupported' | 'buried';

export interface GroundingItem {
  id: string;
  x: number;
  z: number;
  /** Lowest built point at this support (the structure itself, or its footing if it has one). */
  bottomY: number;
  /** Highest built point at this support (used to detect a structure that is entirely under the ground). */
  topY?: number;
  /** True if a footing was built under this support. */
  hasFooting?: boolean;
}

export interface GroundingIssue { id: string; kind: GroundingIssueKind; gap: number; message: string }

/**
 * floating     the lowest part is above the ground and a footing exists but stops short
 * unsupported  the lowest part is above the ground and there is no footing at all
 * buried       the whole structure at this support is under the ground
 */
export function detectGrounding(items: GroundingItem[], opts: { floatTol?: number; ground?: GroundFn } = {}): GroundingIssue[] {
  const ground = opts.ground ?? heightAt;
  const tol = opts.floatTol ?? 0.25;
  const out: GroundingIssue[] = [];
  for (const it of items) {
    const g = ground(it.x, it.z);
    if (!Number.isFinite(g) || !Number.isFinite(it.bottomY)) { out.push({ id: it.id, kind: 'unsupported', gap: NaN, message: 'non-finite height' }); continue; }
    const gap = it.bottomY - g;
    if (gap > tol) out.push({ id: it.id, kind: it.hasFooting ? 'floating' : 'unsupported', gap, message: `${gap.toFixed(2)} m above the ground` });
    if (it.topY !== undefined && it.topY < g - 0.05) out.push({ id: it.id, kind: 'buried', gap: it.topY - g, message: `top is ${(g - it.topY).toFixed(2)} m under the ground` });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Bridges: deck, abutments and piers worked out independently from the real ground
// ---------------------------------------------------------------------------------------------------------------------

/** Heights the old bridge code hard-codes (kept for bridges that do not opt in). */
export const LEGACY_RAMP_Y = { west: 0.95, east: 1.05 } as const;
const PLANK_THICKNESS = 0.09; // same as bridge.ts

export function isSampledBridge(b: TrailBridge): boolean {
  return b.placement === 'sampled';
}

/** Deck-end height for a bridge: legacy constants, or (sampled) the author's westY/eastY, else just above the water at the bridge. */
export function bridgeEndY(b: TrailBridge, side: 'west' | 'east', waterY: number): number {
  if (!isSampledBridge(b)) return LEGACY_RAMP_Y[side];
  const given = side === 'west' ? b.westY : b.eastY;
  return typeof given === 'number' ? given : waterY + (side === 'west' ? 1.8 : 1.85);
}

export interface AbutmentPlan {
  side: 'west' | 'east';
  x: number;
  z: number;
  width: number; // across the bridge
  depth: number; // along the bridge
  topY: number;
  bottomY: number;
  height: number;
  groundMin: number;
  groundMax: number;
}

export interface PierPlan {
  x: number;
  z: number;
  bedY: number;
  bottomY: number;
  topY: number;
  height: number;
  /** Why this column is not built (the ground already carries the deck here), or undefined. */
  skipped?: string;
}

export interface BridgePlan {
  deckY: number;
  waterY: number;
  ends: { west: { x: number; groundY: number; rampY: number }; east: { x: number; groundY: number; rampY: number } };
  abutments: AbutmentPlan[];
  piers: PierPlan[];
  warnings: string[];
}

/**
 * Plans a bridge from the real ground: ramp heights at both ends, an abutment under each end that reaches the lowest ground under its
 * footprint, and pier columns whose heights come from the bed under each column. Used by bridges with `placement: 'sampled'`.
 */
export function planBridge(b: TrailBridge, ground: GroundFn = heightAt, waterYOverride?: number): BridgePlan {
  const warnings: string[] = [];
  const waterY = waterYOverride ?? getRiverWaterY(b.centerZ);
  const westRamp = bridgeEndY(b, 'west', waterY);
  const eastRamp = bridgeEndY(b, 'east', waterY);
  const length = b.eastX - b.westX;
  const abutments: AbutmentPlan[] = (['west', 'east'] as const).map(side => {
    const x = side === 'west' ? b.westX - 0.6 : b.eastX + 0.6;
    const topY = side === 'west' ? westRamp : eastRamp;
    const width = b.width + 0.9, depth = 2.0;
    const st = sampleFootprint({ kind: 'rect', x, z: b.centerZ, yaw: 0, halfW: depth / 2, halfD: width / 2 }, 4, ground);
    const bottomY = Math.min(topY - 1.2, st.min - 0.4); // never thinner than the old 1.2 m block; reaches the lowest ground under it
    if (st.max > topY + 0.3) warnings.push(`${side} abutment: ground rises ${(st.max - topY).toFixed(1)} m above the ramp end (the ground pokes through the ramp)`);
    return { side, x, z: b.centerZ, width, depth, topY, bottomY, height: topY - bottomY, groundMin: st.min, groundMax: st.max };
  });
  // piers: spaced at most 5 m apart between the abutments, two columns each, one at each edge of the deck
  const count = Math.max(1, Math.ceil(length / 5) - 1);
  const halfW = b.width / 2;
  const piers: PierPlan[] = [];
  for (let k = 0; k < count; k++) {
    const x = b.westX + (length * (k + 1)) / (count + 1);
    for (const sz of [-halfW + 0.3, halfW - 0.3]) {
      const z = b.centerZ + sz;
      const bedY = ground(x, z);
      const bottomY = bedY - 0.6;
      const topY = b.deckY - PLANK_THICKNESS + 0.9; // same pile top as the old code
      let skipped: string | undefined;
      if (bedY > b.deckY - PLANK_THICKNESS - 0.3) skipped = bedY > b.deckY + 0.2 ? 'ground is above the deck here' : 'ground carries the deck here';
      piers.push({ x, z, bedY, bottomY, topY, height: topY - bottomY, skipped });
      if (skipped === 'ground is above the deck here') warnings.push(`pier at x ${x.toFixed(1)}: ground is ${(bedY - b.deckY).toFixed(1)} m above the deck`);
    }
  }
  if (b.deckY < waterY + 0.3) warnings.push(`deck (${b.deckY.toFixed(2)}) is under or at the water (${waterY.toFixed(2)})`);
  for (const [side, r] of [['west', westRamp], ['east', eastRamp]] as const) if (Math.abs(b.deckY - r) > 4) warnings.push(`${side} ramp end (${r.toFixed(2)}) is more than 4 m from the deck (${b.deckY.toFixed(2)}): the ramp would be too steep`);
  return {
    deckY: b.deckY,
    waterY,
    ends: {
      west: { x: b.westX, groundY: ground(b.westX - 0.5, b.centerZ), rampY: westRamp },
      east: { x: b.eastX, groundY: ground(b.eastX + 0.5, b.centerZ), rampY: eastRamp },
    },
    abutments,
    piers,
    warnings,
  };
}
