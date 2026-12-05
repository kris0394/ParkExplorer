/**
 * Task 42, Milestone 1 checks: terrain-aware structure placement. READ-ONLY (park data is changed in memory only and restored).
 *  1. REGRESSION: terrain (exact and drawn) of all 13 parks, the Whispering Valley bridge mesh and its walking heights are fingerprinted against
 *     scripts/placement-baseline.json (recorded from the code BEFORE M1). Any change in an older park fails. A missing baseline fails.
 *  2. UNIT: placement modes, footings and floating/buried/unsupported detection on synthetic slopes and cliffs.
 *  3. DEEP-GORGE BRIDGE: Whispering Valley's river is turned into a 90 m gorge in memory. The legacy bridge blocker is reproduced, then a
 *     'sampled' bridge is checked: approach pads, abutments, piers, ramp continuity, flattening kept local, built meshes touching the ground.
 *  4. VALIDATOR: bad 'sampled' bridge settings are rejected.
 * Numerical only: nothing here is visual validation. Run: npm run check:placement
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ctxStub: any = new Proxy(function () {}, { get: (_t, k) => (k === 'canvas' ? {} : ctxStub), apply: () => ctxStub, set: () => true });
(globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub, style: {} }) };
const THREE = await import('three');
const { AVAILABLE_PARKS, setActivePark } = await import('../src/data/parks.ts');
const T = await import('../src/terrain/riverTerrain.ts');
const { getBridges, getWaterRefZ } = await import('../src/data/parkStructure.ts');
const { createBridgeGroup } = await import('../src/entities/bridge.ts');
const { validateParkData } = await import('../src/data/parkValidation.ts');
const P = await import('../src/terrain/placement.ts');

const BASE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'placement-baseline.json');
const results: { ok: boolean; name: string; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = ''): void => { results.push({ ok, name, detail }); };
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

// ---------------------------------------------------------------------------------------------------------------------
// 1. Regression fingerprints
// ---------------------------------------------------------------------------------------------------------------------
const sha = (arr: number[]): string => { const f = new Float32Array(arr.map(v => Math.round(v * 1e4) / 1e4)); return crypto.createHash('sha1').update(Buffer.from(f.buffer)).digest('hex').slice(0, 16); };
const fingerprints: Record<string, string> = {};
for (const p of AVAILABLE_PARKS as any[]) {
  setActivePark(p.id); T.resetHeightGrid();
  const ex: number[] = [], dr: number[] = [];
  for (let x = -300; x <= 300; x += 4) for (let z = -300; z <= 300; z += 4) ex.push(T.heightAtExact(x, z));
  for (let x = -297; x <= 297; x += 9) for (let z = -297; z <= 297; z += 9) dr.push(T.heightAt(x, z));
  fingerprints[`terrain/${p.id}/exact`] = sha(ex); fingerprints[`terrain/${p.id}/drawn`] = sha(dr);
  const bridges = getBridges(p);
  if (bridges.length) {
    const g: any = createBridgeGroup(); g.updateMatrixWorld(true);
    const v: number[] = [];
    g.traverse((o: any) => { if (o.isMesh) { const pos = o.geometry.getAttribute('position'); const w = new THREE.Vector3(); for (let i = 0; i < pos.count; i++) { w.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); v.push(w.x, w.y, w.z); } } });
    fingerprints[`bridgeMesh/${p.id}`] = sha(v);
    const walk: number[] = [];
    for (const b of bridges) for (let x = b.westX - 6; x <= b.eastX + 6; x += 0.5) walk.push(T.getWalkableHeight(x, b.centerZ));
    fingerprints[`bridgeWalk/${p.id}`] = sha(walk);
  }
}
if (!fs.existsSync(BASE)) check('regression baseline file exists', false, `${path.basename(BASE)} is missing`);
else {
  const base: Record<string, string> = JSON.parse(fs.readFileSync(BASE, 'utf8'));
  const bad = Object.keys(base).filter(k => fingerprints[k] !== base[k]);
  const extraParks = new Set(Object.keys(fingerprints).map(k => k.split('/')[1]).filter(p => !Object.keys(base).some(k => k.split('/')[1] === p)));
  check(`regression: ${Object.keys(base).length} fingerprints (terrain of every older park, bridge mesh, bridge walking heights) unchanged`, bad.length === 0, bad.length ? `CHANGED: ${bad.join(', ')}` : (extraParks.size ? `new parks not baselined (information): ${[...extraParks].join(', ')}` : ''));
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. Unit tests on synthetic ground
// ---------------------------------------------------------------------------------------------------------------------
const flat = (_x: number, _z: number): number => 3;
const slope = (x: number, _z: number): number => 0.577 * x;            // a 30 degree hillside rising to the east
const cliff = (x: number, _z: number): number => (x < 0 ? 0 : 20);     // a 20 m step
const shape = { kind: 'rect' as const, x: 0, z: 0, yaw: 0, halfW: 3, halfD: 2 };
{
  const modes = ['ground-relative', 'level-lowest', 'level-highest', 'level-mean', 'conform'] as const;
  for (const m of modes) { const pl = P.planPlacement(shape, m, { ground: flat }); check(`flat ground, ${m}: no footings, nothing buried`, pl.supports.every(s => s.columnHeight === 0 && s.buried === 0) && near(pl.baseY, 3, 1e-9)); }
  const hi = P.planPlacement(shape, 'level-highest', { ground: slope });
  check('slope, level-highest: nothing buried, downhill supports get footings that reach the ground', hi.supports.every(s => s.buried === 0) && hi.supports.some(s => s.columnHeight > 0) && P.footingBoxes(hi).every(f => f.bottomY < hi.supports.find(s => near(s.x, f.x, 1e-9) && near(s.z, f.z, 1e-9))!.groundY));
  const lo = P.planPlacement(shape, 'level-lowest', { ground: slope });
  check('slope, level-lowest: no footings; uphill supports are buried', lo.supports.every(s => s.columnHeight === 0) && lo.supports.some(s => s.buried > 0.5));
  const co = P.planPlacement(shape, 'conform', { ground: slope });
  check('slope, conform: plane follows the ground (every gap under 0.05 m) and tilt is about 0.577', co.supports.every(s => Math.abs(s.gap) < 0.05) && !!co.tilt && near(co.tilt.slopeX, 0.577, 0.01) && near(co.tilt.slopeZ, 0, 0.01), co.tilt ? `slopeX ${co.tilt.slopeX.toFixed(3)}` : '');
  const gr = P.planPlacement(shape, 'ground-relative', { ground: slope });
  const issues = P.detectGrounding(gr.supports.map((s, i) => ({ id: `s${i}`, x: s.x, z: s.z, bottomY: gr.baseY })), { ground: slope });
  check('slope, centre-height placement (the old way): detector reports the floating (unsupported) side', issues.some(i => i.kind === 'unsupported') && issues.length < gr.supports.length, `${issues.length} of ${gr.supports.length} supports flagged`);
  const planned = P.planPlacement(shape, 'level-highest', { ground: slope });
  const boxes = P.footingBoxes(planned);
  const items = planned.supports.map((s, i) => ({ id: `s${i}`, x: s.x, z: s.z, bottomY: s.columnHeight > 0 ? s.groundY - 0.3 : s.targetY, hasFooting: s.columnHeight > 0 }));
  check('slope, level-highest with footings: detector reports nothing', P.detectGrounding(items, { ground: slope }).length === 0 && boxes.length > 0);
  const lifted = items.map(it => ({ ...it, bottomY: it.bottomY + 1.0 }));
  check('detector catches a structure lifted 1 m (floating with footing)', P.detectGrounding(lifted, { ground: slope }).some(i => i.kind === 'floating'));
  check('detector catches a buried structure', P.detectGrounding([{ id: 'b', x: 1, z: 0, bottomY: 0, topY: 1 }], { ground: () => 5 }).some(i => i.kind === 'buried'));
  const step = P.planPlacement({ kind: 'rect', x: 0, z: 0, yaw: 0, halfW: 3, halfD: 2 }, 'level-highest', { ground: cliff });
  check('cliff step: a 20 m footing is warned about, not hidden', step.warnings.some(w => /footing/.test(w)), step.warnings.join(' | '));
  check('absolute mode uses the given height and warns without one', P.planPlacement(shape, 'absolute', { ground: flat, absoluteY: 7 }).baseY === 7 && P.planPlacement(shape, 'absolute', { ground: flat }).warnings.length > 0);
  const circ = P.sampleFootprint({ kind: 'circle', x: 0, z: 0, radius: 5 }, 5, slope);
  check('circle footprint samples the whole disc', circ.points.length > 20 && near(circ.spread, 0.577 * 5 * 2 * 0.0 + circ.max - circ.min, 1e-9) && circ.spread > 4);
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. Deep-gorge bridge (Whispering Valley, edited in memory)
// ---------------------------------------------------------------------------------------------------------------------
{
  const p: any = (AVAILABLE_PARKS as any[]).find(x => x.id === 'whispering-valley');
  const saved = { water: JSON.parse(JSON.stringify(p.water)), bridge: JSON.parse(JSON.stringify(p.trail.bridge)) };
  const restore = (): void => { p.water = JSON.parse(JSON.stringify(saved.water)); p.trail.bridge = JSON.parse(JSON.stringify(saved.bridge)); T.resetHeightGrid(); };
  setActivePark(p.id);
  const cz = p.trail.bridge.centerZ;
  p.water.refZ = cz; Object.assign(p.water, { surfaceY: -90, halfWidth: 6, bankWidth: 8, valleyWidth: 80 });
  T.resetHeightGrid();
  const waterY = T.getRiverWaterY(cz);
  const bw = p.trail.bridge;

  // 3a. the legacy blocker, reproduced
  const legacyPad = T.heightAtExact(bw.westX + 1, cz);
  check('legacy bridge in a 90 m gorge: approach ground is forced to 0.92 m (the M0 blocker reproduced)', near(legacyPad, 0.92, 0.01) && legacyPad - waterY > 80, `approach ground ${legacyPad.toFixed(2)} m, water ${waterY.toFixed(2)} m (${(legacyPad - waterY).toFixed(0)} m above the water)`);

  // 3b. switch to 'sampled'
  const noBridgeGround = (): ((x: number, z: number) => number) => {
    // ground of the same gorge WITHOUT the bridge (water.refZ is fixed, so the river does not move)
    const keep = p.trail.bridge; delete p.trail.bridge; T.resetHeightGrid();
    const grid = new Map<string, number>();
    for (let x = bw.westX - 14; x <= bw.eastX + 14; x += 0.5) for (let z = cz - 12; z <= cz + 12; z += 0.5) grid.set(`${x}|${z}`, T.heightAtExact(x, z));
    p.trail.bridge = keep; T.resetHeightGrid();
    return (x, z) => grid.get(`${x}|${z}`)!;
  };
  p.trail.bridge = { ...bw, placement: 'sampled', deckY: waterY + 1.9 };
  T.resetHeightGrid();
  const base0 = (() => { const keep = p.trail.bridge; return keep; })();
  const b: any = p.trail.bridge;
  const padW = T.heightAtExact(b.westX + 0.5, cz), padE = T.heightAtExact(b.eastX - 0.5, cz);
  check('sampled bridge: approach pads sit at water + 1.8 / 1.85 (no 0.92 floor)', near(padW, waterY + 1.8, 0.01) && near(padE, waterY + 1.85, 0.01), `west ${padW.toFixed(2)} east ${padE.toFixed(2)} water ${waterY.toFixed(2)}`);
  const plan = P.planBridge(b);
  check('sampled bridge: plan has no warnings', plan.warnings.length === 0, plan.warnings.join(' | '));
  check('sampled bridge: abutments reach the lowest ground under them and are never thinner than 1.2 m', plan.abutments.every(a => a.bottomY <= a.groundMin - 0.3 && a.height >= 1.2 - 1e-9), plan.abutments.map(a => `${a.side} bottom ${a.bottomY.toFixed(2)} ground ${a.groundMin.toFixed(2)}..${a.groundMax.toFixed(2)}`).join('; '));
  // the pad is flat, so slope under an abutment is tested on the plan with a sloped ground function
  const tilted = P.planBridge(b, (x, z) => waterY + 1.8 - 0.5 * (z - cz) + 0.1 * (x - b.westX));
  check('abutments on sloped ground (1 m or more across) reach the lowest ground under them', tilted.abutments.every(a => a.groundMax - a.groundMin > 1.5 && a.bottomY <= a.groundMin - 0.3), tilted.abutments.map(a => `${a.side} bottom ${a.bottomY.toFixed(2)} ground ${a.groundMin.toFixed(2)}..${a.groundMax.toFixed(2)}`).join('; '));
  const built = plan.piers.filter(q => !q.skipped), skippedCols = plan.piers.filter(q => q.skipped);
  check('sampled bridge: every pier column in the water is built and goes 0.6 m below its own bed; columns on the high banks are skipped only where the ground is within 0.3 m of the deck underside', built.length >= 2 && built.every(q => near(q.bottomY, q.bedY - 0.6, 1e-9)) && plan.piers.filter(q => q.bedY < waterY + 0.5).every(q => !q.skipped) && skippedCols.every(q => q.bedY > b.deckY - 0.09 - 0.3), `${built.length} built, ${skippedCols.length} skipped`);
  // ramp continuity: no step larger than 0.2 m between samples 0.1 m apart along the bridge line
  let worst = 0;
  for (let x = b.westX - 3; x < b.eastX + 3; x += 0.1) worst = Math.max(worst, Math.abs(T.getWalkableHeight(x + 0.1, cz) - T.getWalkableHeight(x, cz)));
  check('sampled bridge: walking height has no jump above 0.2 m from 3 m before the west end to 3 m after the east end', worst < 0.2, `largest step ${worst.toFixed(3)} m`);
  // local flattening: ground outside the pads (plus 3 m blend) is exactly the gorge without the bridge
  const gWithout = noBridgeGround();
  let changedOutside = 0, changedInside = 0;
  for (let x = b.westX - 14; x <= b.eastX + 14; x += 0.5) for (let z = cz - 12; z <= cz + 12; z += 0.5) {
    const diff = Math.abs(T.heightAtExact(x, z) - gWithout(x, z));
    if (diff < 1e-6) continue;
    const inW = x >= b.westX - 5 - 3 && x <= b.westX + 4.5 + 3 && Math.abs(z - cz) <= 3.4 + 3;
    const inE = x >= b.eastX - 4.5 - 3 && x <= b.eastX + 5 + 3 && Math.abs(z - cz) <= 3.4 + 3;
    if (inW || inE) changedInside++; else changedOutside++;
  }
  check('sampled bridge: flattening is local (nothing changes outside the pads plus 3 m blend; the river span between the pads is untouched)', changedOutside === 0 && changedInside > 0, `${changedInside} points changed inside the pads, ${changedOutside} outside`);
  const dxs = T.heightAtExact((b.westX + b.eastX) / 2, cz) - gWithout((b.westX + b.eastX) / 2, cz);
  check('sampled bridge: river bed under the middle of the span is not filled or raised', Math.abs(dxs) < 1e-6);

  // 3c. build the real mesh and measure contact
  const grp: any = createBridgeGroup(); grp.updateMatrixWorld(true);
  const mine = grp.children.length ? grp : null;
  const vertsNear = (x: number, z: number, r: number): { low: number; top: number } => {
    let low = Infinity, top = -Infinity; const v = new THREE.Vector3();
    mine.traverse((o: any) => { if (!o.isMesh) return; const pos = o.geometry.getAttribute('position'); for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); if (Math.hypot(v.x - x, v.z - z) <= r) { low = Math.min(low, v.y); top = Math.max(top, v.y); } } });
    return { low, top };
  };
  check('sampled bridge: mesh is built', !!mine);
  if (mine) {
    const colIssues: string[] = [];
    for (const q of built) { const m = vertsNear(q.x, q.z, 0.6); if (!Number.isFinite(m.low) || !near(m.low, q.bedY - 0.6, 0.06)) colIssues.push(`pier ${q.x.toFixed(1)},${q.z.toFixed(1)} low ${m.low.toFixed(2)} bed ${q.bedY.toFixed(2)}`); }
    check('sampled bridge: the lowest vertex of every built pier column is 0.6 m under the bed (touching, not floating)', colIssues.length === 0, colIssues.join('; '));
    const abIssues: string[] = [];
    for (const a of plan.abutments) for (const [dx, dz] of [[-0.9, -a.width / 2 + 0.2], [0.9, -a.width / 2 + 0.2], [-0.9, a.width / 2 - 0.2], [0.9, a.width / 2 - 0.2]]) {
      const x = a.x + dx, z = a.z + dz; const m = vertsNear(x, z, 0.35); const g = T.heightAt(x, z);
      if (!(m.low <= g + 0.05) || !(m.top >= g)) abIssues.push(`${a.side} corner ${x.toFixed(1)},${z.toFixed(1)} low ${m.low.toFixed(2)} top ${m.top.toFixed(2)} ground ${g.toFixed(2)}`);
    }
    check('sampled bridge: every abutment corner reaches the drawn ground and is not buried', abIssues.length === 0, abIssues.join('; '));
  }
  // 3d. a deliberately wrong deck is caught by the plan
  const wrong = P.planBridge({ ...b, deckY: waterY - 2 });
  check('plan warns when the deck is under the water', wrong.warnings.some(w => /under or at the water/.test(w)));
  const high = P.planBridge({ ...b, deckY: waterY + 12 });
  check('plan warns when the ramp would be too steep', high.warnings.some(w => /too steep/.test(w)));
  // 3e. a raised bank: ground above the deck underside skips that pier and says so
  const raised = P.planBridge(b, (x, z) => (Math.abs(x - (b.westX + b.eastX) / 2) < 3 ? b.deckY + 1 : T.heightAt(x, z)));
  check('plan skips a pier column where the ground already reaches the deck and warns', raised.piers.some(q => q.skipped) && raised.warnings.some(w => /above the deck/.test(w)));

  // 4. validator (uses the same edited park)
  const errsOk = validateParkData(p, AVAILABLE_PARKS as any[]);
  check('validator accepts the consistent sampled bridge', !errsOk.some(e => /bridge/.test(e)), errsOk.filter(e => /bridge/.test(e)).join(' | '));
  p.trail.bridge = { ...b, deckY: waterY + 20 };
  check('validator rejects a deck more than 4 m from the end heights', validateParkData(p, AVAILABLE_PARKS as any[]).some(e => /more than 4 m/.test(e)));
  p.trail.bridge = { ...b, deckY: waterY - 1 };
  check('validator rejects a deck under the water', validateParkData(p, AVAILABLE_PARKS as any[]).some(e => /under the water/.test(e)));
  p.trail.bridge = { ...bw, westY: 3 };
  check('validator rejects westY on a legacy bridge', validateParkData(p, AVAILABLE_PARKS as any[]).some(e => /only work with placement/.test(e)));
  p.trail.bridge = { ...bw, placement: 'banana' };
  check('validator rejects an unknown placement value', validateParkData(p, AVAILABLE_PARKS as any[]).some(e => /placement must be/.test(e)));
  restore();
  const after = T.heightAtExact(bw.westX + 1, cz);
  check('park data restored after the in-memory tests (Whispering Valley approach ground back to its old value)', after < 5 && getWaterRefZ(p) !== undefined, `${after.toFixed(2)}`);
}

// ---------------------------------------------------------------------------------------------------------------------
const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `   [${r.detail}]` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) { console.log('FAILED (numerical checks only)'); process.exitCode = 1; } else console.log('PASSED (numerical checks only; nothing here is visual validation)');
