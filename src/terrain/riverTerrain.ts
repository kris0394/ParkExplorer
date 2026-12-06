/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { fbm, sstep, clamp } from '../utils/noise.ts';
import { WORLD_SETTINGS } from '../types/nature.ts';
import { getActivePark } from '../data/parks.ts';
import { rollingHills, getReliefVersion } from './realRelief.ts';
import { applyRoads } from './roadTerrain.ts';
import { applyBadlands, applyPinnedTrails } from './badlandsRelief.ts';
import { applyCanyon } from './canyonTerrain.ts';
import { getBridges, getWaterMode, getWaterRefZ, type TrailBridge } from '../data/parkStructure.ts';

/**
 * Calculates the X coordinate of the river centerline for any Z.
 * Tuned so at the bridge center, X_river aligns with the bridge crossing.
 */
/** The original river shape. A park can override it with water.course (a narrow brook winds less than a river). */
const DEFAULT_COURSE = { baseX: 29.0, amp1: 14.5, freq1: 0.017, amp2: 7.2, freq2: 0.041, phase2: -0.2 };

function getCourse() {
  const c = getActivePark().water.course;
  return c ? { ...DEFAULT_COURSE, ...c } : DEFAULT_COURSE;
}

export function getRiverCenterX(z: number): number {
  const park = getActivePark();
  const c = getCourse();
  const dz = z - getWaterRefZ(park);
  return c.baseX + c.amp1 * Math.sin(dz * c.freq1) + c.amp2 * Math.sin(dz * c.freq2 + c.phase2);
}

/**
 * Tangent angle (in radians) of the river flow direction at Z.
 */
export function getRiverTangentAngle(z: number): number {
  const park = getActivePark();
  const c = getCourse();
  const dz = z - getWaterRefZ(park);
  const dx_dz = c.amp1 * c.freq1 * Math.cos(dz * c.freq1) + c.amp2 * c.freq2 * Math.cos(dz * c.freq2 + c.phase2);
  return Math.atan2(1.0, dx_dz);
}

/**
 * River water surface elevation at Z.
 */
export function getRiverWaterY(z: number): number {
  const park = getActivePark();
  return park.water.surfaceY - (z - getWaterRefZ(park)) * park.water.gradient;
}

/**
 * Signed distance from point (x, z) to river centerline.
 * Positive = East of river, Negative = West of river.
 */
export function getRiverSignedDistance(x: number, z: number): number {
  const rx = getRiverCenterX(z);
  return x - rx;
}

/**
 * Absolute distance from (x, z) to the river centerline.
 */
export function getRiverDistance(x: number, z: number): number {
  // Task 22: a park with no channel at all is infinitely far from "the river"
  if (getWaterMode(getActivePark()) === 'none') return Infinity;
  return Math.abs(getRiverSignedDistance(x, z));
}

/**
 * Comprehensive terrain elevation function.
 * Driven directly by the active ParkDefinition data block.
 */
/**
 * Natural ground height: rolling hills, the mountain and the spawn clearing, before roads and the river are carved in.
 * (Roads use this to work out how high to build themselves.)
 */
export function proceduralBaseHeight(x: number, z: number): number {
  const park = getActivePark();

  // 1. Base rolling hills and natural micro-topography from park definition
  let baseH = rollingHills(x, z, park) +
              fbm(x * 0.022, z * 0.022, 3) * 2.4 +
              fbm(x * 0.055 + 13, z * 0.055 - 71, 3) * 1.05 + // natural micro hummocks and knolls
              fbm(x * 0.12, z * 0.12, 2) * 0.32;

  // Task 25: badlands parks build their own wall, benches, basin and Notch butte (the ordinary mountain cone is not used).
  // The spawn clearing still levels the prairie around the parking area, then the relief is built on top of it.
  const badlands = park.terrain.badlands;
  if (badlands) {
    const dSp = Math.hypot(x - park.spawn.x, z - park.spawn.z);
    const wSp = 1.0 - sstep(26.0, 100.0, dSp); // a wide, flat prairie around the parking area
    return applyBadlands(badlands, x, z, baseH * (1.0 - wSp) + (badlands.spawnPrairieY ?? park.spawn.y) * wSp); // Task 34: a spawn down in a valley can set its own prairie level
  }

  // 2. Mountain Peak from park definition
  const mtn = park.terrain.mountain;
  const dxSummit = x - mtn.x;
  const dzSummit = z - mtn.z;
  const distSummit = Math.hypot(dxSummit, dzSummit);

  if (distSummit < mtn.radius) {
    const t = 1.0 - distSummit / mtn.radius;
    const hillRise = Math.pow(Math.max(0, t), 1.7) * (mtn.height - 1.0);
    if (distSummit < mtn.plateauRadius) {
      baseH = mtn.height;
    } else if (distSummit < mtn.plateauRadius + 4.5) {
      const blend = sstep(mtn.plateauRadius, mtn.plateauRadius + 4.5, distSummit);
      baseH = (mtn.height * (1.0 - blend)) + ((baseH + hillRise) * blend);
    } else {
      baseH += hillRise;
    }
  }

  // 3. Spawn clearing flattening from park definition
  const distSpawn = Math.hypot(x - park.spawn.x, z - park.spawn.z);
  if (distSpawn < 42.0) {
    const spawnWeight = 1.0 - sstep(12.0, 42.0, distSpawn);
    baseH = baseH * (1.0 - spawnWeight) + park.spawn.y * spawnWeight;
  }

  // Coast (Task 20): the land slopes down into the sea on the east side
  const coast = park.terrain.coast;
  if (coast) {
    const s = sstep(-35, 35, x - coastWiggleX(z));
    baseH = baseH * (1 - s) + coast.floorY * s;
  }

  // Task 42 (M2): a deep river canyon (opt-in). It runs AFTER the hills, real relief, spawn clearing and coast, and BEFORE roads and the river channel,
  // so the plateau keeps its own hills, roads read the finished ground, and the river carve sees a floor already at its own valley height.
  const canyon = park.terrain.canyon;
  if (canyon) {
    baseH = applyCanyon(canyon, x, z, baseH);
    baseH = applyPinnedTrails(baseH, x, z, canyon.bankSlope, canyon.bankReach); // trails with pinned heights are levelled into the walls
  }

  return baseH;
}

/** Shoreline position for a park with a coast, bent by a gentle wiggle so it is not a straight line. */
function coastWiggleX(z: number): number {
  const c = getActivePark().terrain.coast;
  if (!c) return Infinity;
  return c.x0 + c.wiggle * (Math.sin(z * 0.021) + 0.5 * Math.sin(z * 0.057 + 1.3));
}

/** The furthest east a walker may go (dry land only). Infinity for parks without a coast. */
export function getCoastLimitX(z: number): number {
  const c = getActivePark().terrain.coast;
  return c ? coastWiggleX(z) - 20 : Infinity;
}

/**
 * Task 38: the exact ground height formula (hills, relief, roads, river). This is what the terrain is BUILT from.
 * Use it only where the decision must not change (for example slopeAt); everything that stands on the ground uses heightAt.
 */
export function heightAtExact(x: number, z: number): number {
  return applySampledBridgePads(x, z, heightAtExactCore(x, z));
}

/**
 * Task 42 (M1): approach pads for bridges with placement 'sampled'. The pad is a level patch at the bridge's end height, blended into the
 * surrounding ground over 3 m, so it flattens only the ground the bridge needs and never fills the canyon or hides the river.
 * Parks without a sampled bridge return `h` untouched (every older park).
 */
function applySampledBridgePads(x: number, z: number, h: number): number {
  const park = getActivePark();
  const list = getBridges(park);
  let any = false;
  for (const b of list) if (b.placement === 'sampled') { any = true; break; }
  if (!any || getWaterMode(park) !== 'river') return h;
  for (const b of list) {
    if (b.placement !== 'sampled') continue;
    const waterY = getRiverWaterY(b.centerZ);
    for (const side of ['west', 'east'] as const) {
      const lo = side === 'west' ? b.westX - 5.0 : b.eastX - 4.5;
      const hi = side === 'west' ? b.westX + 4.5 : b.eastX + 5.0;
      const dx = Math.max(0, lo - x, x - hi);
      const dz = Math.max(0, Math.abs(z - b.centerZ) - 3.4);
      const dist = Math.hypot(dx, dz);
      if (dist >= 3.0) continue;
      const padY = side === 'west' ? (b.westY ?? waterY + 1.8) : (b.eastY ?? waterY + 1.85);
      const w = 1.0 - sstep(0, 3.0, dist);
      h = h * (1.0 - w) + padY * w;
    }
  }
  return h;
}

function heightAtExactCore(x: number, z: number): number {
  const park = getActivePark();
  // Steps 1 to 3: natural ground. Then roads (Task 19) level the ground under them.
  let baseH = applyRoads(x, z, proceduralBaseHeight(x, z));

  // 4. River valley (flowing water) or dry wash (shallow gravel channel), from the park definition
  const mode = getWaterMode(park);
  if (mode === 'river') {
    const waterY = getRiverWaterY(z);
    const riverHalfW = park.water.halfWidth;
    const bankEndW = park.water.halfWidth + park.water.bankWidth;
    const valleyEndW = park.water.valleyWidth;

    // Bridge approach causeways: ensure solid dry land connects seamlessly to each bridge
    for (const b of getBridges(park)) {
      if (b.placement === 'sampled') continue; // Task 42: handled by applySampledBridgePads (no hard-coded 0.92 / 1.05 floor)
      const isBridgeApproachWest = (x >= b.westX - 5.0 && x <= b.westX + 4.5) && Math.abs(z - b.centerZ) < 3.4;
      const isBridgeApproachEast = (x >= b.eastX - 4.5 && x <= b.eastX + 5.0) && Math.abs(z - b.centerZ) < 3.4;
      if (isBridgeApproachWest) return Math.max(0.92, waterY + 1.8);
      if (isBridgeApproachEast) return Math.max(1.05, waterY + 1.85);
    }

    const rDist = getRiverDistance(x, z);

    if (rDist < riverHalfW) {
      // Under river water: parabolic riverbed
      const normalizedD = rDist / riverHalfW;
      const bedDepth = 2.4 * (1.0 - normalizedD * normalizedD);
      const bedH = waterY - bedDepth;
      return bedH;
    } else if (rDist < bankEndW) {
      // River bank transition: smoothstep from water edge up to valley floor
      const bankT = sstep(riverHalfW, bankEndW, rDist);
      const bankTopH = waterY + 0.95;
      const naturalH = Math.min(baseH, waterY + 2.5);
      const bankH = (waterY - 0.1) * (1.0 - bankT) + Math.max(bankTopH, naturalH) * bankT;
      return bankH;
    } else if (rDist < valleyEndW) {
      // Valley floor
      const valleyT = sstep(bankEndW, valleyEndW, rDist);
      const valleyFloorH = waterY + 0.95;
      return valleyFloorH * (1.0 - valleyT) + baseH * valleyT;
    }
  } else if (mode === 'dry-wash') {
    // Task 22: a shallow channel cut into the land (follows the natural slope), flat bed, soft shoulders. No water.
    const rDist = getRiverDistance(x, z);
    const bankEndW = park.water.halfWidth + park.water.bankWidth;
    if (rDist < bankEndW) {
      const depth = park.water.washDepth ?? 0.55;
      const t = sstep(park.water.halfWidth * 0.5, bankEndW, rDist);
      baseH -= depth * (1.0 - t);
    }
  }

  return baseH;
}

// Task 38: the ground you see is a mesh with one point every 2.5 m (see NatureWorld: PlaneGeometry with terrainSegments).
// Between those points the exact formula can bend more than the mesh does (terraces, gullies, cliffs), so a plant, rock or foot placed at the
// exact height floated above, or sank into, the drawn ground. heightAt now returns the height of the drawn triangle surface itself.
const GRID_N = WORLD_SETTINGS.terrainSegments;
const GRID_SIZE = WORLD_SETTINGS.worldSize;
const GRID_STEP = GRID_SIZE / GRID_N;
const GRID_HALF = GRID_SIZE / 2;
let gridPark: unknown = null;
let gridRelief = -1; // Task 42 (M2): the real-relief version the cached points were made with
let grid: Float32Array = new Float32Array(0);

/** Forgets the cached ground points (needed only by test tools that change park data in place). */
export function resetHeightGrid(): void {
  gridPark = null;
}

function gridNode(ix: number, iz: number): number {
  const k = iz * (GRID_N + 1) + ix;
  let h = grid[k];
  if (h !== h) { // NaN = not worked out yet
    h = heightAtExact(-GRID_HALF + ix * GRID_STEP, -GRID_HALF + iz * GRID_STEP);
    grid[k] = h;
  }
  return h;
}

/**
 * Ground height as DRAWN: the same triangles the terrain mesh uses (each square is split along the line from its
 * (x0, z1) corner to its (x1, z0) corner, as THREE.PlaneGeometry does). Outside the mesh it falls back to the exact formula.
 */
export function heightAt(x: number, z: number): number {
  const park = getActivePark();
  // Task 42 (M2): also start again when real relief has been applied or cleared since the points were made (they would be out of date)
  if (park !== gridPark || getReliefVersion() !== gridRelief) {
    gridPark = park;
    gridRelief = getReliefVersion();
    grid = new Float32Array((GRID_N + 1) * (GRID_N + 1)).fill(NaN);
  }
  const fx = (x + GRID_HALF) / GRID_STEP;
  const fz = (z + GRID_HALF) / GRID_STEP;
  if (!(fx >= 0 && fz >= 0 && fx < GRID_N && fz < GRID_N)) return heightAtExact(x, z);
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;
  const ha = gridNode(ix, iz);
  const hb = gridNode(ix, iz + 1);
  const hc = gridNode(ix + 1, iz + 1);
  const hd = gridNode(ix + 1, iz);
  if (u + v <= 1) return ha + u * (hd - ha) + v * (hb - ha);
  return hc + (1 - u) * (hb - hc) + (1 - v) * (hd - hc);
}

/**
 * Calculates surface slope steepness at (x, z).
 * (Uses the exact formula so that tree, rock and plant placement decisions stay as they were; only heights changed in Task 38.)
 */
export function slopeAt(x: number, z: number): number {
  const d = 1.0;
  const hL = heightAtExact(x - d, z);
  const hR = heightAtExact(x + d, z);
  const hD = heightAtExact(x, z - d);
  const hU = heightAtExact(x, z + d);
  const gx = (hR - hL) / (2 * d);
  const gz = (hU - hD) / (2 * d);
  return Math.hypot(gx, gz);
}

/** The bridge whose deck or approach ramps cover this spot, or null (Task 22: a park can have none, one or several). */
export function getBridgeAt(x: number, z: number): TrailBridge | null {
  for (const b of getBridges(getActivePark())) {
    if (x >= b.westX - 0.5 && x <= b.eastX + 0.5 && Math.abs(z - b.centerZ) <= 2.2) return b;
  }
  return null;
}

/**
 * Check if player is on a wooden bridge deck or approach ramps.
 */
export function isPointOnBridge(x: number, z: number): boolean {
  return getBridgeAt(x, z) !== null;
}

/**
 * Check if player is in the river water (and NOT on the bridge).
 */
export function isPointInRiver(x: number, z: number): boolean {
  const park = getActivePark();
  if (getWaterMode(park) !== 'river') return false;
  if (isPointOnBridge(x, z)) return false;
  return getRiverDistance(x, z) < park.water.halfWidth;
}

/**
 * Get water depth at (x, z). Returns 0 if not in water.
 */
export function getWaterDepth(x: number, z: number): number {
  if (!isPointInRiver(x, z)) return 0;
  const waterY = getRiverWaterY(z);
  const groundY = heightAt(x, z);
  return Math.max(0, waterY - groundY);
}

/**
 * Checks if point is on the summit platform deck.
 */
export function isPointOnSummitDeck(x: number, z: number): boolean {
  const park = getActivePark();
  const mtn = park.terrain.mountain;
  return Math.hypot(x - mtn.x, z - mtn.z) <= (park.overlook.deckRadius + 0.3);
}

/**
 * Effective walkable surface elevation for player.
 * Perfectly connects the trail into the bridge approach ramps with zero height step.
 */
export function getWalkableHeight(x: number, z: number): number {
  const park = getActivePark();
  const b = getBridgeAt(x, z);

  if (b) {
    const rampLength = 4.5;
    // West approach ramp: ramps smoothly up from dry bank into deck
    if (x < b.westX + rampLength) {
      const t = clamp((x - b.westX) / rampLength, 0, 1);
      const groundH = heightAt(b.westX - 0.5, b.centerZ);
      return groundH * (1.0 - t) + b.deckY * t;
    }
    // East approach ramp: ramps smoothly down into dry hillside trail
    if (x > b.eastX - rampLength) {
      const t = clamp((b.eastX - x) / rampLength, 0, 1);
      const groundH = heightAt(b.eastX + 0.5, b.centerZ);
      return groundH * (1.0 - t) + b.deckY * t;
    }
    return b.deckY;
  }

  if (isPointOnSummitDeck(x, z)) {
    return park.terrain.mountain.height + 0.15;
  }

  return heightAt(x, z);
}
