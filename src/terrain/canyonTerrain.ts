/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * TASK 42 (M2): the canyon terrain modifier (opt-in through park.terrain.canyon).
 *
 * WHERE IT RUNS (see docs/grand-canyon/M2_FINDINGS.md for the measurements behind this):
 *   rolling hills (+ real elevation relief, blended in the browser) + micro-topography
 *     -> mountain cone / spawn clearing / coast
 *     -> THE CANYON (this file): the plateau is cut down to the canyon surface, then pinned trails are levelled into the walls
 *     -> roads (they read the finished base ground)
 *     -> river channel (bed, banks) and sampled bridge pads
 * Real elevation relief is a small, detrended roughness (see realRelief.ts), so it only roughens the plateau and the rim; it can never
 * add or remove canyon depth. The canyon surface below the rim is defined by this file alone.
 *
 * THE SHAPE: the canyon follows the river's centre line. Across the canyon (distance d from the centre line, measured exactly like the river does)
 * the surface S(d) is: a flat floor, then the rock layers of that side (flat ledges and cliffs), rising to the rim height; beyond the rim it keeps
 * rising so it never cuts the plateau. The finished ground is a soft minimum of the plateau and S, so the plateau keeps its own hills and the
 * rim edge follows them. The floor is exactly `water + floorAboveWater`, so the river carve (which levels its valley to water + 0.95) sees no seam.
 *
 * Parks without terrain.canyon never call into this file's height code: their ground is unchanged.
 */

import { fbm, sstep, clamp } from '../utils/noise.ts';
import { getActivePark, type CanyonConfig, type CanyonLayer } from '../data/parks.ts';
import { getRiverCenterX, getRiverWaterY } from './riverTerrain.ts';

export const CANYON_DEFAULTS = {
  depth: 130,
  floorAboveWater: 0.95,
  rimRound: 4,
  rimBlend: 5,
  outerSlope: 1,
  widthVariation: 0.25,
  widthWavelength: 120,
  ruggedness: 0.5,
  strataStrength: 0.9,
} as const;

/** The active park's canyon settings, or null. */
export function getCanyon(): CanyonConfig | null {
  return getActivePark().terrain.canyon ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Compiled profile (one per side)
// ---------------------------------------------------------------------------------------------------------------------

interface Compiled {
  /** Cumulative distance from the centre line at the start of each point (starts [0, floorHalf, ...]). */
  d: number[];
  /** Height above the floor at each point (m). */
  y: number[];
  /** Index of the layer that ENDS at point i + 1 (points 0 and 1 are the floor). */
  layers: CanyonLayer[];
  dFloor: number;
  dRim: number;
  depth: number;
}

const compiledCache = new WeakMap<CanyonConfig, { west: Compiled; east: Compiled }>();

function compileSide(cfg: CanyonConfig, layers: CanyonLayer[]): Compiled {
  const depth = cfg.depth ?? CANYON_DEFAULTS.depth;
  const total = layers.reduce((a, l) => a + l.rise, 0) || 1; // normalised, so a small rounding error in the data never leaves a step at the rim
  const d = [0, cfg.floorHalfWidth];
  const y = [0, 0];
  let dd = cfg.floorHalfWidth;
  let yy = 0;
  for (const l of layers) {
    dd += l.run;
    yy += (l.rise / total) * depth;
    d.push(dd);
    y.push(yy);
  }
  return { d, y, layers, dFloor: cfg.floorHalfWidth, dRim: dd, depth };
}

function getCompiled(cfg: CanyonConfig): { west: Compiled; east: Compiled } {
  let c = compiledCache.get(cfg);
  if (!c) {
    c = { west: compileSide(cfg, cfg.west), east: compileSide(cfg, cfg.east) };
    compiledCache.set(cfg, c);
  }
  return c;
}

/** The raw (sharp-cornered) profile height above the floor at distance d. */
function linear(c: Compiled, d: number, outer: number): number {
  if (d <= c.dFloor) return 0;
  if (d >= c.dRim) return c.depth + (d - c.dRim) * outer;
  // layers are few (at most about ten): a plain scan is fastest
  for (let i = 1; i < c.d.length - 1; i++) {
    if (d <= c.d[i + 1]) {
      const t = (d - c.d[i]) / (c.d[i + 1] - c.d[i] || 1);
      return c.y[i] + (c.y[i + 1] - c.y[i]) * t;
    }
  }
  return c.depth;
}

/** The profile with every corner rounded (a small weighted average around d). */
function profile(c: Compiled, d: number, round: number, outer: number): number {
  if (round <= 0) return linear(c, d, outer);
  const h = round / 2;
  return (linear(c, d - round, outer) + 2 * linear(c, d - h, outer) + 3 * linear(c, d, outer) + 2 * linear(c, d + h, outer) + linear(c, d + round, outer)) / 9;
}

function ridgeness(x: number, z: number, f: number, oct: number, seed: number): number {
  const n = fbm(x * f + seed, z * f - seed * 0.7, oct);
  return clamp(1 - Math.abs(n) * 3.2, 0, 1); // 1 along a ridge line, 0 in a gully
}

// ---------------------------------------------------------------------------------------------------------------------
// Canyon geometry at a point
// ---------------------------------------------------------------------------------------------------------------------

export interface CanyonPoint {
  /** Which side of the river this point is on. */
  side: 'west' | 'east';
  /** Distance from the river's centre line (m), as measured by the river itself. */
  d: number;
  /** The same distance after the walls' in-and-out swing (the distance the profile is read at). */
  dEff: number;
  /** Canyon surface height (world y) at this point, with erosion detail. */
  surfaceY: number;
  /** Profile slope (rise over run) where the surface is read. */
  slope: number;
  /** Floor height (world y) at this z. */
  floorY: number;
}

export function canyonRimY(cfg: CanyonConfig): number {
  return cfg.rimY ?? getActivePark().spawn.y;
}

export function canyonFloorY(cfg: CanyonConfig, z: number): number {
  return getRiverWaterY(z) + (cfg.floorAboveWater ?? CANYON_DEFAULTS.floorAboveWater);
}

export function canyonPointAt(cfg: CanyonConfig, x: number, z: number): CanyonPoint {
  const comp = getCompiled(cfg);
  const s = x - getRiverCenterX(z);
  const side: 'west' | 'east' = s < 0 ? 'west' : 'east';
  const c = side === 'west' ? comp.west : comp.east;
  const d = Math.abs(s);
  const round = cfg.rimRound ?? CANYON_DEFAULTS.rimRound;
  const outer = cfg.outerSlope ?? CANYON_DEFAULTS.outerSlope;

  // walls swing in and out along the river (the floor does not move)
  let dEff = d;
  const wv = cfg.widthVariation ?? CANYON_DEFAULTS.widthVariation;
  if (wv > 0 && d > c.dFloor) {
    const f = 1 / (cfg.widthWavelength ?? CANYON_DEFAULTS.widthWavelength);
    const seed = side === 'west' ? 17.3 : 71.9;
    const swing = clamp(1 + wv * fbm(z * f + seed, 3.3, 2) * 1.6, 0.55, 1.6);
    dEff = c.dFloor + (d - c.dFloor) / swing;
  }

  const floorY = canyonFloorY(cfg, z);
  let rise = profile(c, dEff, round, outer);
  const slope = (profile(c, dEff + 1, round, outer) - profile(c, dEff - 1, round, outer)) / 2;

  // erosion: only on steep wall faces (floors and flat ledges stay smooth so trails, pads and the river keep level ground)
  const rug = cfg.ruggedness ?? CANYON_DEFAULTS.ruggedness;
  const wallMask = sstep(0.3, 0.85, Math.abs(slope));
  if (rug > 0 && wallMask > 0 && d < c.dRim + 40) {
    const scale = c.depth / 130;
    const spiky = 0.55 + 0.9 * sstep(-0.3, 0.35, fbm(x * 0.011 + 9, z * 0.011 - 4, 2));
    const a = ridgeness(x, z, 0.034, 3, 7) - 0.45;
    const b = ridgeness(x, z, 0.078, 2, 29) - 0.45;
    rise += rug * wallMask * scale * spiky * (3.2 * a + 1.1 * b);
  }
  // a whisper of roughness on the ledges, none on the floor
  const ledgeMask = (1 - wallMask) * sstep(c.dFloor + 2, c.dFloor + 10, d);
  if (ledgeMask > 0 && d < c.dRim + 40) rise += 0.22 * ledgeMask * fbm(x * 0.12 + 5, z * 0.12 - 3, 2);
  if (rise < 0) rise = 0;

  return { side, d, dEff, surfaceY: floorY + rise, slope, floorY };
}

/**
 * Smooth minimum: like Math.min but with a rounded crease of radius k where the two surfaces meet.
 * Follow-up fix: k of 0 (or a negative or non-finite k) means no rounding at all, i.e. a plain Math.min. The old formula divided by k, so k = 0 gave
 * 0 / 0 = NaN and a hole in the terrain.
 */
export function smin(a: number, b: number, k: number): number {
  if (!(k > 0) || !Number.isFinite(k)) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/**
 * The finished base height of a canyon park at (x, z): the plateau `base` cut down to the canyon surface.
 * Called from proceduralBaseHeight (so roads, the river carve and sampled bridge pads all see the canyon).
 */
export function applyCanyon(cfg: CanyonConfig, x: number, z: number, base: number): number {
  const pt = canyonPointAt(cfg, x, z);
  return smin(base, pt.surfaceY, cfg.rimBlend ?? CANYON_DEFAULTS.rimBlend);
}

// ---------------------------------------------------------------------------------------------------------------------
// Colours and vegetation
// ---------------------------------------------------------------------------------------------------------------------

/** The layer (and how far into the canyon) a point lies in; null on the floor and out on the plateau. */
export function canyonLayerAt(x: number, z: number): { layer: CanyonLayer; index: number; side: 'west' | 'east'; d: number } | null {
  const cfg = getCanyon();
  if (!cfg) return null;
  const comp = getCompiled(cfg);
  const pt = canyonPointAt(cfg, x, z);
  const c = pt.side === 'west' ? comp.west : comp.east;
  if (pt.dEff <= c.dFloor || pt.dEff >= c.dRim + 6) return null;
  // crisp, slightly wandering layer boundaries
  const warp = fbm(x * 0.05 + 3, z * 0.05 - 9, 2) * 2.4;
  const dd = pt.dEff + warp;
  for (let i = 0; i < c.layers.length; i++) {
    if (dd <= c.d[i + 2] || i === c.layers.length - 1) return { layer: c.layers[i], index: i, side: pt.side, d: pt.d };
  }
  return null;
}

/** Rock colour (hex) for a canyon point, or -1 where the canyon does not paint (floor, plateau). */
export function canyonStrataColor(x: number, z: number): number {
  const hit = canyonLayerAt(x, z);
  return hit ? hit.layer.color : -1;
}

/** 0 on the floor and plateau, 1 on the walls (used to blend the layer colours in). */
export function canyonBelt(x: number, z: number): number {
  const cfg = getCanyon();
  if (!cfg) return 0;
  const comp = getCompiled(cfg);
  const pt = canyonPointAt(cfg, x, z);
  const c = pt.side === 'west' ? comp.west : comp.east;
  return sstep(c.dFloor - 1, c.dFloor + 3, pt.dEff) * (1 - sstep(c.dRim, c.dRim + 6, pt.dEff));
}

/** True on bare canyon rock: trees, logs and grass keep off it. A layer is bare when it is steeper than about 20 degrees (or flagged). */
export function isBareCanyon(x: number, z: number): boolean {
  const cfg = getCanyon();
  if (!cfg || cfg.bare === false) return false;
  const hit = canyonLayerAt(x, z);
  if (!hit) return false;
  if (hit.layer.bare !== undefined) return hit.layer.bare;
  return (hit.layer.rise * cfg.depth) / Math.max(1, hit.layer.run) > 0.36;
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbers for checks and the diagnostic report
// ---------------------------------------------------------------------------------------------------------------------

/** Horizontal width from the centre line to the rim on each side (m), before the in-and-out swing. */
export function canyonRimDistances(cfg: CanyonConfig): { west: number; east: number } {
  const c = getCompiled(cfg);
  return { west: c.west.dRim, east: c.east.dRim };
}

/** The distance at which a point is "in the canyon" is where the surface is cut: the canyon surface is below `level`. */
export function canyonCutAt(cfg: CanyonConfig, x: number, z: number, plateauY: number): number {
  return Math.max(0, plateauY - canyonPointAt(cfg, x, z).surfaceY);
}

export function canyonWaterSurfaceExpected(cfg: CanyonConfig, rimY: number): number {
  return rimY - (cfg.depth ?? CANYON_DEFAULTS.depth) - (cfg.floorAboveWater ?? CANYON_DEFAULTS.floorAboveWater);
}
