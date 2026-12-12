/**
 * Task 42, Milestone 2 checks: the canyon terrain modifier. READ-ONLY (a test canyon is built IN MEMORY on Whispering Valley and restored).
 * This is NOT Grand Canyon park data (M3) and nothing here is visual validation.
 *  A. ISOLATION: no park in the game defines terrain.canyon; every older park's terrain is unchanged (fingerprints from placement-baseline.json).
 *  B. GEOMETRY: floor level and flatness, river channel, rim-to-floor depth, layer heights, finite numbers, triangle count.
 *  C. SLOPES AND THE HEIGHTFIELD: slope percentiles and drawn-vs-exact error by slope band (is the existing 360 x 360 mesh adequate?).
 *  D. WATER IS INDEPENDENT OF DEPTH: depths 90 / 130 / 180 give the same channel, bed depth and floor-above-water.
 *  E. REAL RELIEF: a synthetic relief (3 times stronger than a real one) never changes the canyon below the rim; the drawn-ground cache follows it.
 *  F. MODIFIER ORDER: locality (plateau away from the rim unchanged), spawn clearing, a road, a pinned trail, a sampled bridge on the floor.
 *  G. VEGETATION AND COLOUR hooks; H. VALIDATOR; I. COST.
 * Run: npm run check:canyon
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ctxStub: any = new Proxy(function () {}, { get: (_t, k) => (k === 'canvas' ? {} : ctxStub), apply: () => ctxStub, set: () => true });
(globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub, style: {} }) };
const { AVAILABLE_PARKS, setActivePark } = await import('../src/data/parks.ts');
const T = await import('../src/terrain/riverTerrain.ts');
const C = await import('../src/terrain/canyonTerrain.ts');
const R = await import('../src/terrain/realRelief.ts');
const B = await import('../src/terrain/badlandsRelief.ts');
const RD = await import('../src/terrain/roadTerrain.ts');
const { validateParkData } = await import('../src/data/parkValidation.ts');
const { WORLD_SETTINGS } = await import('../src/types/nature.ts');
const { buildScenario } = await import('./canyon-scenario.ts');

const results: { ok: boolean; name: string; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = ''): void => { results.push({ ok, name, detail }); };
const info = (name: string, detail: string): void => { results.push({ ok: true, name: `info: ${name}`, detail }); };
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const deg = (t: number): number => (Math.atan(t) * 180) / Math.PI;
const pct = (arr: number[], q: number): number => { const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };
const f2 = (v: number): string => v.toFixed(2);
const maxOf = (a: number[]): number => a.reduce((m, v) => (v > m ? v : m), -Infinity);
const sha = (arr: number[]): string => { const f = new Float32Array(arr.map(v => Math.round(v * 1e4) / 1e4)); return crypto.createHash('sha1').update(Buffer.from(f.buffer)).digest('hex').slice(0, 16); };

// ---------------------------------------------------------------------------------------------------------------------
// A. Isolation
// ---------------------------------------------------------------------------------------------------------------------
{
  const withCanyon = (AVAILABLE_PARKS as any[]).filter(p => p.terrain.canyon);
  check('isolation: only the Grand Canyon (M3) defines terrain.canyon; every other park has none', withCanyon.length === 1 && withCanyon[0].id === 'grand-canyon', withCanyon.map(p => p.id).join(', '));
  const BASE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'placement-baseline.json');
  const base: Record<string, string> = JSON.parse(fs.readFileSync(BASE, 'utf8'));
  const bad: string[] = [];
  for (const p of (AVAILABLE_PARKS as any[]).filter(q => q.id !== 'grand-canyon')) { // the parks that existed before M2 (the Grand Canyon has its own checks)
    setActivePark(p.id); T.resetHeightGrid(); B.resetPinnedCache(); RD.resetRoadCache();
    const ex: number[] = [], dr: number[] = [];
    for (let x = -300; x <= 300; x += 4) for (let z = -300; z <= 300; z += 4) ex.push(T.heightAtExact(x, z));
    for (let x = -297; x <= 297; x += 9) for (let z = -297; z <= 297; z += 9) dr.push(T.heightAt(x, z));
    if (sha(ex) !== base[`terrain/${p.id}/exact`]) bad.push(`${p.id}/exact`);
    if (sha(dr) !== base[`terrain/${p.id}/drawn`]) bad.push(`${p.id}/drawn`);
    if (B.isBareBadlands(0, 0) && !p.terrain.badlands) bad.push(`${p.id}/bare`);
  }
  check(`isolation: terrain of all ${AVAILABLE_PARKS.length - 1} older parks (exact and drawn) matches the frozen pre-M1 fingerprints`, bad.length === 0, bad.join(', '));
}

// ---------------------------------------------------------------------------------------------------------------------
// B + C. Geometry, slopes, heightfield adequacy (base scenario: plateau heightScale 5)
// ---------------------------------------------------------------------------------------------------------------------
const GRID_N = WORLD_SETTINGS.terrainSegments;
{
  const sc = await buildScenario({});
  const cfg = sc.park.terrain.canyon;
  const depth = cfg.depth;
  const rim = C.canyonRimDistances(cfg);

  // floor: exactly water + 0.95 outside the channel and its banks, flat
  let floorWorst = 0, floorN = 0;
  for (let z = -250; z <= 250; z += 10) {
    const cx = T.getRiverCenterX(z);
    for (let d = 13; d <= 26; d += 1) for (const sgn of [-1, 1]) {
      const e = Math.abs(T.heightAtExact(cx + sgn * d, z) - (T.getRiverWaterY(z) + 0.95));
      floorWorst = Math.max(floorWorst, e); floorN++;
    }
  }
  check('floor: flat, exactly water level + 0.95 m on both sides of the channel (no seam with the river valley)', floorWorst < 0.01, `${floorN} points, worst error ${floorWorst.toExponential(1)} m`);

  // channel
  let bedWorst = 0, stepWorst = 0, rivN = 0;
  for (let z = -250; z <= 250; z += 25) {
    const cx = T.getRiverCenterX(z);
    bedWorst = Math.max(bedWorst, Math.abs(T.heightAtExact(cx, z) - (T.getRiverWaterY(z) - 2.4)));
    let prev = T.heightAtExact(cx - 16, z);
    for (let x = cx - 15.75; x <= cx + 16; x += 0.25) { const h = T.heightAtExact(x, z); stepWorst = Math.max(stepWorst, Math.abs(h - prev)); prev = h; rivN++; }
  }
  check('river channel: bed is 2.4 m below the water at the centre and the banks are smooth (no step over 0.6 m per 0.25 m)', bedWorst < 0.01 && stepWorst < 0.6, `bed error ${bedWorst.toExponential(1)}, worst step ${f2(stepWorst)} m over ${rivN} samples`);
  const cz = 0, ccx = T.getRiverCenterX(cz);
  check('water: in the river at the centre line, depth 2.4 m; on the floor beside it, not in the river', T.isPointInRiver(ccx, cz) && near(T.getWaterDepth(ccx, cz), 2.4, 0.05) && !T.isPointInRiver(ccx + 20, cz), `depth ${f2(T.getWaterDepth(ccx, cz))} m`);

  // depth, per section: rim plateau level minus floor
  const secs: string[] = []; let depthOk = true;
  for (const z of [-200, -100, 0, 100, 200]) {
    const cx = T.getRiverCenterX(z);
    for (const [name, sgn, dRim] of [['west', -1, rim.west], ['east', 1, rim.east]] as const) {
      // highest point within the zone where the rim can lie (swing 0.8 to 1.25 of the wall width)
      let top = -1e9;
      const d0 = cfg.floorHalfWidth + (dRim - cfg.floorHalfWidth) * 0.85, d1 = cfg.floorHalfWidth + (dRim - cfg.floorHalfWidth) * 1.3 + 12;
      for (let d = d0; d <= d1; d += 1) { const x = cx + sgn * d; if (Math.abs(x) < 296) top = Math.max(top, T.heightAtExact(x, z)); }
      const dd = top - T.heightAtExact(cx + 18, z);
      if (Math.abs(dd - depth) > 9) depthOk = false;
      secs.push(`${name}@${z}:${dd.toFixed(0)}`);
    }
  }
  check(`depth: rim to floor is ${depth} m (plus or minus 9 m for plateau hills) in every sampled section`, depthOk, secs.join(' '));

  // layer heights: the middle of the Tonto-style platform must sit at about 0.27 of the depth
  {
    let worst = 0;
    for (const z of [-150, -50, 60, 170]) {
      const cx = T.getRiverCenterX(z);
      for (const sgn of [-1, 1]) {
        const cfgSide = sgn < 0 ? cfg.west : cfg.east;
        const dMid = cfg.floorHalfWidth + cfgSide[0].run + cfgSide[1].run / 2; // before the swing; read through canyonPointAt
        // find the point where dEff == dMid by scanning d
        let best = 0, bestErr = 1e9;
        for (let d = dMid * 0.6; d <= dMid * 1.6; d += 0.5) { const e = Math.abs(C.canyonPointAt(cfg, cx + sgn * d, z).dEff - dMid); if (e < bestErr) { bestErr = e; best = d; } }
        const frac = (T.heightAtExact(cx + sgn * best, z) - T.getRiverWaterY(z) - 0.95) / depth;
        worst = Math.max(worst, Math.abs(frac - 0.27));
      }
    }
    check('layers: the middle of the platform ledge lies at 0.27 of the depth on both sides (Plateau Point proportion)', worst < 0.03, `worst error ${(worst * 100).toFixed(1)} percent of depth`);
  }

  // finite everywhere, triangle count
  let finiteAll = true;
  for (let x = -300; x <= 300; x += 3) for (let z = -300; z <= 300; z += 3) if (!Number.isFinite(T.heightAtExact(x, z))) finiteAll = false;
  check('every sampled height is a finite number', finiteAll);
  check('mesh: the existing 360 x 360 heightfield is used (259,200 triangles, unchanged)', GRID_N === 360 && GRID_N * GRID_N * 2 === 259200, `${GRID_N * GRID_N * 2} triangles`);

  // slopes and mesh error by slope band
  const slopes: number[] = [];
  const bands = [[0, 30], [30, 45], [45, 55], [55, 60], [60, 65], [65, 70], [70, 75], [75, 90]];
  const bandErr: number[][] = bands.map(() => []);
  for (let x = -270; x <= 270; x += 0.8) for (let z = -270; z <= 270; z += 1.1) {
    const sl = deg(T.slopeAt(x, z)); slopes.push(sl);
    const err = Math.abs(T.heightAt(x, z) - T.heightAtExact(x, z));
    const bi = bands.findIndex(([a, b]) => sl >= a && sl < b);
    if (bi >= 0) bandErr[bi].push(err);
  }
  const p999 = pct(slopes, 0.999), mx = maxOf(slopes);
  check('slopes: 99.9th percentile under 72 degrees and steepest under 76 (the drawn mesh can show this)', p999 < 72 && mx < 76, `p50 ${pct(slopes, 0.5).toFixed(1)} p95 ${pct(slopes, 0.95).toFixed(1)} p99 ${pct(slopes, 0.99).toFixed(1)} p99.9 ${p999.toFixed(1)} max ${mx.toFixed(1)} degrees`);
  const allErr = bandErr.flat();
  check('heightfield adequacy: drawn ground stays within 0.5 m of the exact formula at the 99.9th percentile and within 1.0 m everywhere', pct(allErr, 0.999) < 0.5 && maxOf(allErr) < 1.0, `p99.9 ${pct(allErr, 0.999).toFixed(3)} m, max ${maxOf(allErr).toFixed(3)} m over ${allErr.length} points`);
  info('drawn-vs-exact error by slope band (mean / p99 / max in metres)', bands.map(([a, b], i) => bandErr[i].length ? `${a}-${b}deg n=${bandErr[i].length}: ${(bandErr[i].reduce((s, v) => s + v, 0) / bandErr[i].length).toFixed(3)} / ${pct(bandErr[i], 0.99).toFixed(3)} / ${maxOf(bandErr[i]).toFixed(3)}` : `${a}-${b}deg: none`).join(' | '));
  sc.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// D. Water is independent of canyon depth
// ---------------------------------------------------------------------------------------------------------------------
{
  const rows: string[] = []; let ok = true;
  for (const depth of [90, 130, 180]) {
    const sc = await buildScenario({ depth });
    const z = 40, cx = T.getRiverCenterX(z);
    const wd = T.getWaterDepth(cx, z), hw = sc.park.water.halfWidth;
    const floor = T.heightAtExact(cx + 22, z) - T.getRiverWaterY(z);
    const bankW = T.heightAtExact(cx + hw + 0.2, z) - T.getRiverWaterY(z);
    const rimTop = Math.max(...Array.from({ length: 160 }, (_, i) => T.heightAtExact(cx - 150 - i, z)));
    const dd = rimTop - T.heightAtExact(cx + 22, z);
    rows.push(`depth ${depth}: water depth ${f2(wd)} m, floor above water ${f2(floor)} m, half width ${hw}, measured rim-floor ${dd.toFixed(0)} m, validator flags ${validateParkData(sc.park, [sc.park]).filter(m => m.includes('canyon')).length} layer(s) as too steep (a deeper canyon needs longer runs)`);
    if (!near(wd, 2.4, 0.05) || !near(floor, 0.95, 0.01) || hw !== 6 || Math.abs(dd - depth) > 9) ok = false;
    sc.restore();
  }
  check('water independence: depths 90, 130 and 180 m give the same channel width, bed depth (2.4 m) and floor level (0.95 m above water)', ok, rows.join(' || '));
}

// ---------------------------------------------------------------------------------------------------------------------
// E. Real relief
// ---------------------------------------------------------------------------------------------------------------------
{
  const sc = await buildScenario({});
  const p = sc.park, cfg = p.terrain.canyon;
  const n = 121, cm: number[] = [];
  // 3 times stronger than a real relief (real relief rms = the procedural hills' rms, about 1.5 m here): +-8 m bumps
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) cm.push(Math.round(100 * 8 * Math.sin(i * 0.23) * Math.cos(j * 0.19)));
  const data: any = { version: 1, parkId: p.id, featureName: 'synthetic', centerLat: 0, centerLon: 0, zoom: 13, originX: 0, originZ: 0, sizeM: 600, stepM: 5, n, reliefCm: cm, mix: 0.6, stats: { realMinM: 0, realMaxM: 0, realReliefRmsM: 0, targetRmsM: 0, scale: 1, maxSlopePercent: 0 }, attribution: { text: '', url: '' }, fetchedAt: '' };
  const pts: [number, number][] = [];
  for (let x = -270; x <= 270; x += 6) for (let z = -270; z <= 270; z += 9) pts.push([x, z]);
  const before = pts.map(([x, z]) => T.heightAtExact(x, z));
  const drawnBefore = pts.map(([x, z]) => T.heightAt(x, z)); // fills the drawn-ground cache WITHOUT relief
  R.setReliefForPark(p, data);
  const after = pts.map(([x, z]) => T.heightAtExact(x, z));
  const drawnAfter = pts.map(([x, z]) => T.heightAt(x, z));   // the cache must notice the new relief
  let deepChanged = 0, deepN = 0, rimMax = 0, plateauMax = 0;
  const rimY = sc.rimY;
  pts.forEach(([x, z], i) => {
    const surf = C.canyonPointAt(cfg, x, z).surfaceY;
    const dlt = Math.abs(after[i] - before[i]);
    if (surf < rimY - 20) { deepN++; if (dlt > 1e-6) deepChanged++; } else if (surf < rimY + 25) rimMax = Math.max(rimMax, dlt); else plateauMax = Math.max(plateauMax, dlt);
  });
  check('real relief: nothing below 20 m under the rim changes (floor, river, walls, ledges are defined by the canyon alone)', deepN > 500 && deepChanged === 0, `${deepN} deep points, ${deepChanged} changed`);
  info('real relief: where it does show', `plateau max change ${f2(plateauMax)} m, rim zone max change ${f2(rimMax)} m (synthetic relief 3 times a real one)`);
  const reset = (): void => T.resetHeightGrid();
  const stale = pts.filter((_, i) => i % 7 === 0).map(([x, z]) => T.heightAt(x, z));
  reset();
  const fresh = pts.filter((_, i) => i % 7 === 0).map(([x, z]) => T.heightAt(x, z));
  check('drawn-ground cache: follows real relief applied after the cache was filled (found stale in M2 investigation, now keyed on the relief version)', stale.every((v, i) => Math.abs(v - fresh[i]) < 1e-5) && drawnAfter.some((v, i) => Math.abs(v - drawnBefore[i]) > 0.01), 'drawn heights changed after relief and match a freshly built grid');
  R.clearRelief();
  const cleared = pts.map(([x, z]) => T.heightAtExact(x, z));
  check('real relief: clearing it restores the ground exactly', cleared.every((v, i) => Math.abs(v - before[i]) < 1e-9));
  sc.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// F. Modifier order and interactions
// ---------------------------------------------------------------------------------------------------------------------
{
  // F1 locality + spawn clearing: same park with and without the canyon
  const sc = await buildScenario({ withRoad: true });
  const p = sc.park, cfg = p.terrain.canyon;
  const sample: [number, number][] = [];
  for (let x = -290; x <= 290; x += 5) for (let z = -290; z <= 290; z += 5) sample.push([x, z]);
  const withC = sample.map(([x, z]) => T.heightAtExact(x, z));
  const roadWith = (() => { const rp = RD.getRoadPaths()[0]; return rp.pts.map(q => q.y); })();
  const savedCanyon = p.terrain.canyon; delete p.terrain.canyon; sc.resetAll();
  const noC = sample.map(([x, z]) => T.heightAtExact(x, z));
  const roadWithout = (() => { const rp = RD.getRoadPaths()[0]; return rp.pts.map(q => q.y); })();
  p.terrain.canyon = savedCanyon; sc.resetAll();
  let farChanged = 0, farN = 0, spawnChanged = 0, spawnN = 0, cutN = 0;
  sample.forEach(([x, z], i) => {
    const pt = C.canyonPointAt(cfg, x, z);
    const dlt = Math.abs(withC[i] - noC[i]);
    const inSpawn = Math.hypot(x - p.spawn.x, z - p.spawn.z) < 42;
    if (dlt > 1e-9) cutN++;
    if (inSpawn) { spawnN++; if (dlt > 1e-9) spawnChanged++; }
    // beyond the rim by 20 m the plateau must be untouched
    const c = pt.side === 'west' ? C.canyonRimDistances(cfg).west : C.canyonRimDistances(cfg).east;
    if (pt.dEff > c + 20) { farN++; if (dlt > 1e-9) farChanged++; }
  });
  check('order: the plateau 20 m beyond the rim is exactly unchanged (the canyon is local)', farN > 1000 && farChanged === 0, `${farN} points, ${farChanged} changed; ${cutN} points cut in total`);
  check('order: the spawn clearing (42 m around the spawn) is exactly unchanged', spawnN > 100 && spawnChanged === 0, `${spawnN} points, ${spawnChanged} changed`);
  const roadSame = roadWith.length === roadWithout.length && roadWith.every((v, i) => Math.abs(v - roadWithout[i]) < 1e-9);
  check('order: a plateau road reads the same ground with and without the canyon (roads run after the canyon and are unaffected away from the rim)', roadSame, `${roadWith.length} road points`);
  // road is level under the road
  {
    const rp = RD.getRoadPaths()[0]; let worst = 0;
    for (const q of rp.pts) for (const off of [-2, 0, 2]) worst = Math.max(worst, Math.abs(T.heightAtExact(q.x + off, q.z) - q.y));
    check('order: the road surface is level with its own path (flat within 0.05 m across its width)', worst < 0.05, `worst ${worst.toFixed(3)} m`);
  }
  sc.restore();

  // F2 pinned trail on the walls
  const sct = await buildScenario({ withTrail: true });
  {
    const tp = sct.park, cfgT = tp.terrain.canyon;
    const nodes = sct.trailNodes;
    let worstGrade = 0, minGrade = 9;
    for (let i = 0; i < nodes.length - 1; i++) { const g = Math.abs(nodes[i + 1].y - nodes[i].y) / Math.hypot(nodes[i + 1].x - nodes[i].x, nodes[i + 1].z - nodes[i].z); worstGrade = Math.max(worstGrade, g); minGrade = Math.min(minGrade, g); }
    check('trail: pinned traverse grades stay under 14 percent (the Bryce limit)', worstGrade < 0.14, `steepest ${(worstGrade * 100).toFixed(1)} percent, gentlest ${(minGrade * 100).toFixed(1)} percent over ${nodes.length} nodes`);
    // ground under the trail
    let worstEx = 0, worstDr = 0, worstSide = 0, nPts = 0;
    for (let i = 0; i < nodes.length - 1; i++) for (let t = 0; t <= 1; t += 0.1) {
      const x = nodes[i].x + (nodes[i + 1].x - nodes[i].x) * t, z = nodes[i].z + (nodes[i + 1].z - nodes[i].z) * t, y = nodes[i].y + (nodes[i + 1].y - nodes[i].y) * t;
      worstEx = Math.max(worstEx, Math.abs(T.heightAtExact(x, z) - y)); worstDr = Math.max(worstDr, Math.abs(T.heightAt(x, z) - y));
      worstSide = Math.max(worstSide, Math.abs(T.heightAtExact(x - 0.8, z) - y), Math.abs(T.heightAtExact(x + 0.8, z) - y)); nPts++;
    }
    check('trail: the exact ground under the trail is the trail height, and the width of the trail is level', worstEx < 0.05 && worstSide < 0.35, `centre ${worstEx.toFixed(3)} m, edges ${worstSide.toFixed(3)} m (${nPts} points; edges tilt with the trail grade)`);
    check('trail: the DRAWN ground under the trail stays within 0.4 m of the trail height (this is what the player stands on)', worstDr < 0.4, `worst ${worstDr.toFixed(3)} m`);
    // lateral slope in the bank zone (over <= 5 m)
    let worstBank = 0;
    for (let i = 4; i < nodes.length - 4; i += 3) {
      const a = nodes[i], b = nodes[i + 1]; const dx = b.x - a.x, dz = b.z - a.z; const L = Math.hypot(dx, dz); const nx = -dz / L, nz = dx / L;
      for (const sgn of [-1, 1]) for (let o = 2.0; o <= 7.0; o += 0.5) {
        const h1 = T.heightAtExact(a.x + sgn * nx * o, a.z + sgn * nz * o), h2 = T.heightAtExact(a.x + sgn * nx * (o + 0.5), a.z + sgn * nz * (o + 0.5));
        worstBank = Math.max(worstBank, Math.abs(h2 - h1) / 0.5);
      }
    }
    // The existing pinned-trail bank (shared with Bryce and Badlands) clamps the ground to slope 0.9 and eases it in over 2.6 m, which peaks near 1.5 by design.
    check('trail: the banks cut beside the trail are no steeper than 1.6 (58 degrees, no steeper than the canyon cliffs themselves) within 7 m of it', worstBank < 1.6, `steepest bank ${worstBank.toFixed(2)} (${deg(worstBank).toFixed(0)} degrees); the shared pinned-bank blend peaks near 1.5 by design`);
    // confinement: remove the trail, compare
    const tpPaths = tp.trail.paths; const saved = tpPaths.slice();
    const samples: [number, number][] = []; for (let x = -280; x <= 280; x += 4) for (let z = -280; z <= 280; z += 4) samples.push([x, z]);
    const withT = samples.map(([x, z]) => T.heightAtExact(x, z));
    tp.trail.paths = saved.filter((q: any) => q.id !== 'canyon-test-traverse'); if (tp.trail.paths.length === 0) delete tp.trail.paths; sct.resetAll();
    const withoutT = samples.map(([x, z]) => T.heightAtExact(x, z));
    tp.trail.paths = saved; sct.resetAll();
    let farBad = 0, nearN = 0;
    samples.forEach(([x, z], i) => {
      let dMin = 1e9; for (let k = 0; k < nodes.length - 1; k++) { const a = nodes[k], b = nodes[k + 1]; const dx = b.x - a.x, dz = b.z - a.z; const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz))); dMin = Math.min(dMin, Math.hypot(x - a.x - dx * t, z - a.z - dz * t)); }
      if (dMin > 0.8 + 0.9 + 14 + 1) { if (Math.abs(withT[i] - withoutT[i]) > 1e-9) farBad++; } else if (Math.abs(withT[i] - withoutT[i]) > 1e-9) nearN++;
    });
    check('trail: beyond bankReach (14 m past its banks) the wall is exactly as without the trail', farBad === 0 && nearN > 50, `${farBad} points changed far away; ${nearN} points reshaped near the trail`);
    void cfgT;
  }
  sct.restore();

  // F3 sampled bridge on the floor
  const scb = await buildScenario({ withBridge: true });
  {
    const bp = scb.park, b = bp.trail.bridge, cz = b.centerZ;
    const waterY = T.getRiverWaterY(cz);
    const padW = T.heightAtExact(b.westX + 0.5, cz), padE = T.heightAtExact(b.eastX - 0.5, cz);
    check('bridge on the canyon floor: approach pads sit at water + 1.8 / 1.85 (not the legacy 0.92 / 1.05 rim-height floor)', near(padW, waterY + 1.8, 0.02) && near(padE, waterY + 1.85, 0.02), `west ${f2(padW)} east ${f2(padE)} water ${f2(waterY)}`);
    let worstStep = 0, prev = T.getWalkableHeight(b.westX - 6, cz);
    for (let x = b.westX - 5.75; x <= b.eastX + 6; x += 0.25) { const h = T.getWalkableHeight(x, cz); worstStep = Math.max(worstStep, Math.abs(h - prev)); prev = h; }
    check('bridge on the canyon floor: walking height is continuous along the whole crossing (no step over 0.35 m per 0.25 m)', worstStep < 0.35, `worst step ${worstStep.toFixed(3)} m`);
    // local flattening only
    const keep = bp.trail.bridge; delete bp.trail.bridge; scb.resetAll();
    const samples: [number, number][] = []; for (let x = b.westX - 30; x <= b.eastX + 30; x += 1) for (let z = cz - 20; z <= cz + 20; z += 1) samples.push([x, z]);
    const noBridge = samples.map(([x, z]) => T.heightAtExact(x, z));
    bp.trail.bridge = keep; scb.resetAll();
    const withBridge = samples.map(([x, z]) => T.heightAtExact(x, z));
    let bad = 0;
    samples.forEach(([x, z], i) => {
      const dx = Math.max(0, b.westX - 5.0 - x, x - (b.westX + 4.5)), dxE = Math.max(0, b.eastX - 4.5 - x, x - (b.eastX + 5.0)); const dzp = Math.max(0, Math.abs(z - cz) - 3.4);
      const dist = Math.min(Math.hypot(dx, dzp), Math.hypot(dxE, dzp));
      if (dist >= 3 && Math.abs(withBridge[i] - noBridge[i]) > 1e-9) bad++;
    });
    check('bridge on the canyon floor: the ground is changed only within 3 m of the approach pads', bad === 0, `${bad} points changed outside the pads`);
  }
  scb.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// F4. Stress: rolling 17 m hills on the plateau and maximum erosion; player height queries from the rim, floor, bank and outside the mesh
// ---------------------------------------------------------------------------------------------------------------------
{
  const sc = await buildScenario({ heightScale: 17, ruggedness: 1.0, widthVariation: 0.5 });
  const cfg = sc.park.terrain.canyon;
  let floorWorst = 0, finiteAll = true;
  for (let z = -250; z <= 250; z += 10) { const cx = T.getRiverCenterX(z); for (let d = 13; d <= 26; d += 1) for (const sgn of [-1, 1]) { const h = T.heightAtExact(cx + sgn * d, z); if (!Number.isFinite(h)) finiteAll = false; floorWorst = Math.max(floorWorst, Math.abs(h - (T.getRiverWaterY(z) + 0.95))); } }
  check('stress (rolling 17 m hills, ruggedness 1, width swing 0.5): the floor is still exactly flat and every height finite', floorWorst < 0.01 && finiteAll, `worst floor error ${floorWorst.toExponential(1)} m`);
  const slopes: number[] = [], errs: number[] = [];
  for (let x = -270; x <= 270; x += 1.1) for (let z = -270; z <= 270; z += 1.3) { slopes.push(deg(T.slopeAt(x, z))); errs.push(Math.abs(T.heightAt(x, z) - T.heightAtExact(x, z))); }
  info('stress: slopes and drawn-vs-exact error at the extreme settings', `p99.9 slope ${pct(slopes, 0.999).toFixed(1)} deg, max ${maxOf(slopes).toFixed(1)} deg; mesh error p99.9 ${pct(errs, 0.999).toFixed(3)} m, max ${maxOf(errs).toFixed(3)} m`);
  check('stress: even at maximum erosion the drawn ground stays within 1.2 m of the exact formula (heightfield still adequate)', maxOf(errs) < 1.2, `max ${maxOf(errs).toFixed(3)} m`);
  sc.restore();

  // player height queries (base scenario)
  const s2 = await buildScenario({});
  const p = s2.park;
  const z = 0, cx = T.getRiverCenterX(z);
  const rimH = T.getWalkableHeight(p.spawn.x, p.spawn.z);       // standing at the spawn on the rim plateau
  const floorH = T.getWalkableHeight(cx + 22, z);              // standing on the canyon floor
  const bankH = T.getWalkableHeight(cx + p.water.halfWidth + 1, z); // standing on the river bank
  const waterH = T.getWalkableHeight(cx, z);                   // standing in the river
  check('player height: on the rim at the spawn, on the floor, on the bank and in the river the walkable height is the drawn ground', near(rimH, T.heightAt(p.spawn.x, p.spawn.z), 1e-5) && near(floorH, T.getRiverWaterY(z) + 0.95, 0.02) && bankH > T.getRiverWaterY(z) - 0.3 && waterH < T.getRiverWaterY(z) - 2, `rim ${f2(rimH)} floor ${f2(floorH)} bank ${f2(bankH)} river bed ${f2(waterH)} (water ${f2(T.getRiverWaterY(z))})`);
  check('player height: the spawn height still matches the drawn ground on the rim (spawn clearing intact)', near(rimH, p.spawn.y, 0.6), `spawn.y ${p.spawn.y}, ground ${f2(rimH)}`);
  const outside = [T.heightAt(320, 0), T.heightAt(-320, 0), T.heightAt(0, 320), T.heightAt(0, -320), T.heightAt(310, 310)];
  check('player height: positions outside the drawn mesh (the "from the air" fallback) are finite and use the exact formula', outside.every(Number.isFinite) && near(T.heightAt(320, 0), T.heightAtExact(320, 0), 1e-9), outside.map(f2).join(' '));
  void cfg;
  s2.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// G. Vegetation and colour hooks
// ---------------------------------------------------------------------------------------------------------------------
{
  const sc = await buildScenario({});
  const cfg = sc.park.terrain.canyon;
  const z = 0, cx = T.getRiverCenterX(z);
  const at = (side: -1 | 1, layerIdx: number): [number, number] => {
    const layers = side < 0 ? cfg.west : cfg.east;
    let d = cfg.floorHalfWidth; for (let i = 0; i < layerIdx; i++) d += layers[i].run; d += layers[layerIdx].run / 2;
    // read through the swing: find the world d whose dEff equals d
    let best = d, be = 1e9; for (let dd = d * 0.5; dd <= d * 1.8; dd += 0.25) { const e = Math.abs(C.canyonPointAt(cfg, cx + side * dd, z).dEff - d); if (e < be) { be = e; best = dd; } }
    return [cx + side * best, z];
  };
  const names = ['Inner gorge', 'Tonto platform', 'Redwall cliff', 'Supai slope', 'Coconino and Kaibab cliffs'];
  const exp = [true, false, true, true, true];   // Supai slope: 0.2*130/60 = 0.43 > 0.36 so bare; platform is gentle so plants may grow
  const got = [0, 1, 2, 3, 4].map(i => { const [x, zz] = at(-1, i); return B.isBareBadlands(x, zz); });
  const cols = [0, 1, 2, 3, 4].map(i => { const [x, zz] = at(-1, i); return C.canyonStrataColor(x, zz); });
  check('vegetation: steep layers are bare rock; the gentle platform ledge may carry plants', got.every((v, i) => v === exp[i]), names.map((n, i) => `${n}:${got[i] ? 'bare' : 'plants'}`).join(' '));
  check('vegetation: the floor and the plateau are not bare', !B.isBareBadlands(cx + 15, z) && !B.isBareBadlands(-250, 0));
  check('colour: each layer returns its own rock colour; floor and plateau return none (-1)', cols.every((c, i) => c === cfg.west[i].color) && C.canyonStrataColor(cx + 15, z) === -1 && C.canyonStrataColor(-250, 0) === -1, cols.map(c => c.toString(16)).join(' '));
  sc.restore();
  // older parks: hooks are inert
  setActivePark('badlands'); T.resetHeightGrid(); B.resetPinnedCache();
  check('older parks: canyon hooks are inert (Badlands bare-rock decision unchanged, canyon colour none)', C.canyonStrataColor(0, 0) === -1 && C.canyonBelt(0, 0) === 0 && C.getCanyon() === null);
}

// ---------------------------------------------------------------------------------------------------------------------
// H. Validator
// ---------------------------------------------------------------------------------------------------------------------
{
  const sc = await buildScenario({});
  const p = sc.park;
  const canyonMsgs = (): string[] => validateParkData(p, [p]).filter(m => m.includes('canyon'));
  check('validator: the valid test canyon raises no canyon message', canyonMsgs().length === 0, canyonMsgs().join(' | '));
  const orig = JSON.parse(JSON.stringify(p.terrain.canyon)), origWater = JSON.parse(JSON.stringify(p.water)), origTrail = JSON.parse(JSON.stringify(p.trail));
  const reset = (): void => { delete p.terrain.badlands; p.terrain.canyon = JSON.parse(JSON.stringify(orig)); p.water = JSON.parse(JSON.stringify(origWater)); p.trail = JSON.parse(JSON.stringify(origTrail)); };
  const expectBad = (name: string, mutate: () => void, needle: string): void => { reset(); mutate(); const m = canyonMsgs(); check(`validator rejects: ${name}`, m.some(x => x.includes(needle)), m.find(x => x.includes(needle))?.slice(0, 150) ?? 'no matching message'); reset(); };
  expectBad('depth that does not match the water level', () => { p.terrain.canyon.depth = 160; }, 'water.surfaceY');
  expectBad('layer rises that do not add up to 1', () => { p.terrain.canyon.west[0].rise = 0.1; }, 'add up');
  expectBad('a wall steeper than 65 degrees', () => { p.terrain.canyon.west[2].run = 10; }, 'steeper than 65');
  expectBad('a floor narrower than the river valley', () => { p.water.valleyWidth = 40; }, 'floorHalfWidth');
  expectBad('no layers on one side', () => { p.terrain.canyon.east = []; }, 'at least one layer');
  expectBad('a legacy bridge', () => { p.trail.bridge = { name: 'x', westX: 80, eastX: 100, centerZ: 0, deckY: -126, width: 3 }; }, 'placement');
  expectBad('a canyon with badlands', () => { p.terrain.badlands = {}; }, 'badlands');
  expectBad('a canyon without a channel', () => { p.water.mode = 'none'; p.water.hasRiver = false; }, 'water.mode');
  expectBad('a depth outside 20 to 400 m', () => { p.terrain.canyon.depth = 5; }, 'between 20 and 400');
  // Follow-up: rimBlend and every other numeric setting, including NaN and Infinity
  const accepts = (name: string, mutate: () => void): void => { reset(); mutate(); const m = canyonMsgs(); check(`validator accepts: ${name}`, m.length === 0, m.join(' | ').slice(0, 150)); reset(); };
  accepts('rimBlend 0 (a sharp rim crease)', () => { p.terrain.canyon.rimBlend = 0; });
  accepts('rimBlend 50 (the largest allowed)', () => { p.terrain.canyon.rimBlend = 50; });
  accepts('rimRound 0 and bankReach 14', () => { p.terrain.canyon.rimRound = 0; p.terrain.canyon.bankReach = 14; });
  for (const [label, val] of [['negative', -1], ['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity], ['above 50', 51], ['a string', '5' as any]] as const) {
    expectBad(`rimBlend ${label}`, () => { p.terrain.canyon.rimBlend = val; }, 'rimBlend');
  }
  for (const [key, vals] of [
    ['ruggedness', [NaN, Infinity, -0.1, 1.5]], ['widthVariation', [NaN, Infinity, -1, 0.9]], ['strataStrength', [NaN, -Infinity, 2]],
    ['rimRound', [NaN, Infinity, -1, 21]], ['floorAboveWater', [NaN, Infinity, -1, 6]], ['outerSlope', [NaN, Infinity, 0, -1, 5]],
    ['widthWavelength', [NaN, Infinity, 0, 5]], ['bankSlope', [NaN, Infinity, 0, -1]], ['bankReach', [NaN, Infinity, 0, -3]],
  ] as const) {
    for (const v of vals) expectBad(`${key} = ${String(v)}`, () => { p.terrain.canyon[key] = v; }, key);
  }
  for (const v of [NaN, Infinity, -Infinity]) expectBad(`rimY = ${String(v)}`, () => { p.terrain.canyon.rimY = v; }, 'rimY');
  for (const v of [NaN, Infinity]) expectBad(`depth = ${String(v)}`, () => { p.terrain.canyon.depth = v; }, 'depth');
  for (const v of [NaN, Infinity, 0, -5]) expectBad(`floorHalfWidth = ${String(v)}`, () => { p.terrain.canyon.floorHalfWidth = v; }, 'floorHalfWidth');
  for (const v of [NaN, Infinity, 0]) expectBad(`a layer run = ${String(v)}`, () => { p.terrain.canyon.west[1].run = v; }, 'run above 0');
  for (const v of [NaN, Infinity, -0.1]) expectBad(`a layer rise = ${String(v)}`, () => { p.terrain.canyon.east[1].rise = v; }, 'rise of 0 or more');
  for (const v of [NaN, Infinity, -1, 0x1000000, 1.5]) expectBad(`a layer colour = ${String(v)}`, () => { p.terrain.canyon.west[0].color = v; }, 'colour');
  expectBad('bare = "yes"', () => { p.terrain.canyon.bare = 'yes' as any; }, 'bare');
  // layer-level bare flags (west and east, every layer): a Boolean or left out
  accepts('layer bare flags true / false / left out on both sides', () => { p.terrain.canyon.west[0].bare = true; p.terrain.canyon.west[1].bare = false; p.terrain.canyon.east[2].bare = true; });
  for (const side of ['west', 'east'] as const) {
    for (let i = 0; i < orig[side].length; i++) {
      for (const v of ['yes', 'true', 1, 0, null, NaN, {}, []] as any[]) expectBad(`${side} layer ${i} bare = ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`, () => { p.terrain.canyon[side][i].bare = v; }, 'bare must be true or false');
    }
  }
  sc.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// H2. Follow-up: smooth minimum with rimBlend 0, NaN and Infinity
// ---------------------------------------------------------------------------------------------------------------------
{
  const oldSmin = (a: number, b: number, k: number): number => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
  check('bug reproduced: the original smooth-minimum formula returns NaN for k = 0 (0 / 0)', Number.isNaN(oldSmin(3, 5, 0)) && Number.isNaN(oldSmin(4, 4, 0)));
  const k0 = [C.smin(3, 5, 0), C.smin(5, 3, 0), C.smin(4, 4, 0), C.smin(-7, 2, 0)];
  check('smin: k = 0 is a plain minimum and never NaN (including equal inputs)', k0[0] === 3 && k0[1] === 3 && k0[2] === 4 && k0[3] === -7, k0.join(' '));
  const bad = [C.smin(3, 5, -1), C.smin(3, 5, NaN), C.smin(3, 5, Infinity), C.smin(3, 5, -Infinity)];
  check('smin: a negative, NaN or infinite k falls back to a plain minimum (never NaN)', bad.every(v => v === 3), bad.join(' '));
  check('smin: a normal k is unchanged (k 2, equal inputs: 3.5; far apart inputs: plain minimum)', near(C.smin(4, 4, 2), 3.5, 1e-12) && C.smin(4, 40, 2) === 4 && near(C.smin(4, 5, 5), 4 - 0.64 * 5 * 0.25, 1e-12), `${C.smin(4, 4, 2)}`);

  const sc = await buildScenario({});
  const p = sc.park;
  const sample: [number, number][] = []; for (let x = -295; x <= 295; x += 2.5) for (let z = -295; z <= 295; z += 2.5) sample.push([x, z]);
  const with5 = sample.map(([x, z]) => T.heightAtExact(x, z));
  p.terrain.canyon.rimBlend = 0; sc.resetAll();
  const with0 = sample.map(([x, z]) => T.heightAtExact(x, z));
  const drawn0 = sample.filter((_, i) => i % 5 === 0).map(([x, z]) => T.heightAt(x, z));
  check('rimBlend 0 in the terrain: every exact and drawn height is finite (no holes)', with0.every(Number.isFinite) && drawn0.every(Number.isFinite), `${with0.length} points`);
  // difference to rimBlend 5: at most k / 4 = 1.25 m, only where plateau and canyon surface meet; the floor and the far plateau are identical
  let worst = 0, changed = 0, floorWorst = 0;
  sample.forEach(([x, z], i) => {
    const dlt = Math.abs(with0[i] - with5[i]); worst = Math.max(worst, dlt); if (dlt > 1e-9) changed++;
    if (Math.abs(x - T.getRiverCenterX(z)) < 30) floorWorst = Math.max(floorWorst, dlt);
  });
  check('rimBlend 0 versus 5: differs by at most 1.25 m (k / 4), only near the rim; the floor is identical', worst <= 1.25 + 1e-9 && floorWorst === 0 && changed > 0 && changed < with0.length * 0.2, `worst ${worst.toFixed(3)} m, ${changed} of ${with0.length} points differ, floor difference ${floorWorst}`);
  // with a sharp crease the ground is exactly the plain minimum of plateau and canyon surface
  const noCanyon = (() => { const keep = p.terrain.canyon; delete p.terrain.canyon; sc.resetAll(); const v = sample.map(([x, z]) => T.heightAtExact(x, z)); p.terrain.canyon = keep; sc.resetAll(); return v; })();
  let minBad = 0;
  sample.forEach(([x, z], i) => { const pt = C.canyonPointAt(p.terrain.canyon, x, z); const rd = Math.abs(with0[i] - Math.min(noCanyon[i], pt.surfaceY)); const inChannel = Math.abs(x - T.getRiverCenterX(z)) < 12; if (!inChannel && !(rd <= 1e-6)) minBad++; });
  check('rimBlend 0: outside the river channel the ground is exactly min(plateau, canyon surface)', minBad === 0, `${minBad} points off`);
  // a missing rimBlend still means the default 5
  delete p.terrain.canyon.rimBlend; sc.resetAll();
  const withDefault = sample.map(([x, z]) => T.heightAtExact(x, z));
  check('rimBlend left out still means the default 5 m (unchanged behaviour)', withDefault.every((v, i) => v === with5[i]));
  sc.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// I. Cost
// ---------------------------------------------------------------------------------------------------------------------
{
  const time = (f: () => void): number => { const t0 = performance.now(); f(); return performance.now() - t0; };
  const gridBuild = (): number => time(() => { let s = 0; for (let ix = 0; ix <= GRID_N; ix++) for (let iz = 0; iz <= GRID_N; iz++) s += T.heightAtExact(-300 + ix * (600 / GRID_N), -300 + iz * (600 / GRID_N)); if (s === 12345.678) console.log(s); });
  const sc = await buildScenario({ withTrail: true });
  const p = sc.park;
  gridBuild();
  const withAll = gridBuild();
  const saved = p.terrain.canyon; delete p.terrain.canyon; sc.resetAll(); gridBuild();
  const without = gridBuild();
  p.terrain.canyon = saved; sc.resetAll();
  info('cost: building all 361,201 ground points (the terrain mesh)', `${without.toFixed(0)} ms without the canyon, ${withAll.toFixed(0)} ms with canyon + 51-node pinned trail (Node; the browser build also paints colours)`);
  check('cost: the terrain build with canyon and trail takes under 4 s in Node', withAll < 4000, `${withAll.toFixed(0)} ms`);
  sc.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? (r.name.startsWith('info:') ? 'INFO ' : 'PASS ') : 'FAIL '} ${r.name}${r.detail ? `   [${r.detail}]` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log(failed.length ? `FAILED: ${failed.length} check(s)` : 'PASSED (numerical checks only; nothing here is visual validation)');
process.exit(failed.length ? 1 : 0);
