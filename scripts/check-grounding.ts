/**
 * Grounding audit (Task 42, Milestone 0, corrected). READ-ONLY: changes no game data.
 *
 * What it checks, for every park (each park is audited in its own Node process, because building scenery shares one obstacle registry):
 *  A. LEGACY ground-spread checks (the original M0 numbers, unchanged) against scripts/grounding-baseline.json (frozen original baseline).
 *  B. CONTACT checks: the real scenery is built headlessly (same builders the game uses) and, under each support point of each structure
 *     (house corners, tower legs, window jambs, panel ends, ladder foot/top, car wheels, summit deck ring, bridge ends and piers), using ONLY the meshes of that one structure (see the build section), the lowest built mesh is compared with the DRAWN ground (heightAt). Gap above ground = floating, top below ground = buried, no mesh = missing support.
 *     the lowest built mesh is compared with the DRAWN ground (heightAt). Gap above ground = floating, top below ground = buried, no mesh = missing support.
 *  C. ABSOLUTE elevations: spawn y, landmark y, mountain.height + 0.15 (deck), bridge deckY and the hard-coded ramp heights (0.95 west / 1.05 east),
 *     bridge walking height at BOTH ends, and every built height (must be finite and in a sane range).
 *  D. MISSING structures: every configured structure must produce meshes; every support point must have one.
 *  E. INVALID values: NaN, Infinity or missing numbers in the park data or in measured heights.
 *  Both baselines MUST exist: a missing baseline file fails the run. Run: npm run check:grounding
 *  Contact baseline (first time, or after a deliberate change): npm run check:grounding -- --write-contact-baseline [--force]
 *  The original baseline is frozen: this script never writes it.
 * Limits (numerical only, not visual): bounding boxes are axis-aligned boxes of each mesh (rotated parts are approximated); instanced meshes
 * are ignored; large meshes (roads, ribbons, over 20 m) are excluded from contact; nothing here replaces looking at the game in a browser.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LEGACY_FILE = path.join(HERE, 'grounding-baseline.json');
const CONTACT_FILE = path.join(HERE, 'grounding-contact-baseline.json');
const SELF = fileURLToPath(import.meta.url);
const MARK = '@@GROUNDING_JSON@@';

type Legacy = { park: string; kind: string; id: string; spread: number; centreDiff: number; note?: string };
type Contact = { key: string; park: string; kind: string; id: string; groundY: number; bottomGap: number | null; topGap: number | null; absBottom: number | null; note?: string };
type WorkerOut = { park: string; legacy: Legacy[]; contact: Contact[]; invalid: string[]; missing: string[] };

// ---------------------------------------------------------------------------------------------------------------------
// Worker: audits ONE park
// ---------------------------------------------------------------------------------------------------------------------
async function worker(parkId: string): Promise<void> {
  // a tiny fake browser so canvas textures (rock art, signs) can be built without a browser
  const ctxStub: any = new Proxy(function () {}, { get: (_t, k) => (k === 'canvas' ? {} : ctxStub), apply: () => ctxStub, set: () => true });
  (globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub, style: {} }) };
  (globalThis as any).window = (globalThis as any).window ?? { devicePixelRatio: 1 };

  const THREE = await import('three');
  const { AVAILABLE_PARKS, setActivePark } = await import('../src/data/parks.ts');
  const { heightAt, resetHeightGrid, getWalkableHeight, getRiverWaterY } = await import('../src/terrain/riverTerrain.ts');
  const { getBridges } = await import('../src/data/parkStructure.ts');
  const { createParkFeaturesGroup } = await import('../src/entities/parkFeatures.ts');
  const { createBridgeGroup } = await import('../src/entities/bridge.ts');
  const { createSummitOverlookGroup } = await import('../src/entities/summitOverlook.ts');

  const p: any = (AVAILABLE_PARKS as any[]).find(x => x.id === parkId);
  setActivePark(p.id); resetHeightGrid();
  const f = p.features ?? {};
  const legacy: Legacy[] = [];
  const contact: Contact[] = [];
  const invalid: string[] = [];
  const missing: string[] = [];

  // ---- E. invalid values in the park data
  const scan = (o: any, trail: string): void => {
    if (typeof o === 'number') { if (!Number.isFinite(o)) invalid.push(`${trail} = ${o}`); return; }
    if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) scan(v, `${trail}.${k}`);
  };
  scan(p.features, 'features'); scan(p.spawn, 'spawn'); scan(p.terrain, 'terrain'); scan(p.water, 'water'); scan(p.overlook, 'overlook'); scan(p.landmarks, 'landmarks'); scan(p.trail, 'trail');
  const needNum = (o: any, keys: string[], label: string): void => { for (const k of keys) if (typeof o?.[k] !== 'number') invalid.push(`${label}.${k} is not a number`); };

  // ---- A. legacy spread checks (identical to the original M0 script)
  const footprint = (x: number, z: number, yaw: number, halfW: number, halfD: number, n = 5): number[] => {
    const out: number[] = []; const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const lx = -halfW + (2 * halfW * i) / n, lz = -halfD + (2 * halfD * j) / n;
      out.push(heightAt(x + lx * c - lz * s, z + lx * s + lz * c));
    }
    return out;
  };
  const addL = (kind: string, id: string, hs: number[], centre: number, note?: string): void => {
    legacy.push({ park: p.id, kind, id, spread: Math.max(...hs) - Math.min(...hs), centreDiff: Math.max(...hs) - centre, note });
  };
  (f.houses ?? []).forEach((h: any, i: number) => { needNum(h, ['x', 'z', 'yaw'], `houses[${i}]`); addL('house', `house${i}`, footprint(h.x, h.z, h.yaw, (h.width ?? 7) / 2, (h.depth ?? 5) / 2), heightAt(h.x, h.z)); });
  (f.rockPanels ?? []).forEach((r: any, i: number) => { needNum(r, ['x', 'z', 'yaw', 'width', 'height'], `rockPanels[${i}]`); addL('rockPanel', `${r.kind}${i}`, footprint(r.x, r.z, r.yaw, r.width / 2, 0.6), heightAt(r.x, r.z)); });
  (f.rockWindows ?? []).forEach((r: any, i: number) => { needNum(r, ['x', 'z', 'yaw', 'opening', 'height'], `rockWindows[${i}]`); addL('rockWindow', `window${i}`, footprint(r.x, r.z, r.yaw, (r.opening / 2 + 1.5 * (r.scale ?? 1)), 1.2), heightAt(r.x, r.z), 'jambs now sit on per-jamb ground when diff > 1.2 m (Task 36)'); });
  if (f.fireTower) { needNum(f.fireTower, ['x', 'z'], 'fireTower'); addL('fireTower', 'tower', footprint(f.fireTower.x, f.fireTower.z, 0, 3, 3), heightAt(f.fireTower.x, f.fireTower.z), 'legs use per-leg ground (Task 24c)'); }
  (f.logLadder ?? []).forEach((l: any, i: number) => { needNum(l, ['x', 'z', 'yaw', 'run'], `logLadder[${i}]`); addL('logLadder', `ladder${i}`, footprint(l.x, l.z, l.yaw, 0.8, l.run / 2), heightAt(l.x, l.z)); });
  (f.cars ?? []).forEach((c: any, i: number) => { needNum(c, ['x', 'z', 'yaw'], `cars[${i}]`); addL('car', `car${i}`, footprint(c.x, c.z, c.yaw, 1, 2.3, 3), heightAt(c.x, c.z)); });
  if (f.caveTour) addL('caveTour', 'cave', footprint(f.caveTour.x, f.caveTour.z, f.caveTour.yaw ?? 0, 6, 6), heightAt(f.caveTour.x, f.caveTour.z));
  if (f.naturalEntrance) addL('naturalEntrance', 'entrance', footprint(f.naturalEntrance.x, f.naturalEntrance.z, f.naturalEntrance.yaw ?? 0, 3, 3), heightAt(f.naturalEntrance.x, f.naturalEntrance.z));
  const m = p.terrain.mountain, rD = p.overlook.deckRadius;
  const ring: number[] = [];
  for (let a = 0; a < 16; a++) ring.push(heightAt(m.x + Math.cos(a * Math.PI / 8) * rD, m.z + Math.sin(a * Math.PI / 8) * rD));
  legacy.push({ park: p.id, kind: 'summitDeck', id: 'deck', spread: Math.max(...ring) - Math.min(...ring), centreDiff: (m.height + 0.15) - Math.min(...ring), note: 'centreDiff = deck height minus LOWEST ground under the rim (floating gap); negative = buried' });
  for (const l of p.landmarks ?? []) if (typeof l.y === 'number') legacy.push({ park: p.id, kind: 'landmark', id: l.id, spread: 0, centreDiff: l.y - heightAt(l.x, l.z) });
  const bridges = getBridges(p);
  for (const b of bridges) {
    const beds: number[] = [];
    for (let x = b.westX; x <= b.eastX; x += 1) beds.push(heightAt(x, b.centerZ));
    legacy.push({ park: p.id, kind: 'bridge', id: `bridge@${b.centerZ}`, spread: Math.max(...beds) - Math.min(...beds), centreDiff: b.deckY - Math.max(...beds), note: 'centreDiff = deck above highest ground under it; negative = ground pokes through the deck' });
    legacy.push({ park: p.id, kind: 'bridgeEnds', id: `ends@${b.centerZ}`, spread: 0, centreDiff: getWalkableHeight(b.westX - 0.6, b.centerZ) - heightAt(b.westX - 0.6, b.centerZ) });
  }

  // ---- build the real scenery, ONE STRUCTURE AT A TIME
  // The builders are not exported and put everything in one flat group, so each structure is built alone by giving the builders a park whose
  // features hold only that structure (roads and other park-wide scenery stay, so the ground is unchanged). Whatever the park-wide scenery
  // builds on its own (the "ambient" meshes, built with every audited structure removed) is subtracted, so a probe only ever sees the
  // meshes of the structure under test. Bridges are already one group per bridge; piers are told apart by vertex position.
  type Box = { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number };
  const STRUCTURE_KEYS = ['houses', 'rockPanels', 'rockWindows', 'fireTower', 'logLadder', 'cars', 'naturalEntrance', 'caveTour'];
  const realFeatures = p.features;
  const withFeatures = <T,>(over: Record<string, unknown>, fn: () => T): T => {
    const base: Record<string, unknown> = { ...(realFeatures ?? {}) };
    for (const k of STRUCTURE_KEYS) delete base[k];
    p.features = { ...base, ...over };
    try { return fn(); } finally { p.features = realFeatures; }
  };
  const meshBoxes = (root: any): Box[] => {
    root.updateMatrixWorld(true);
    const out: Box[] = [];
    root.traverse((o: any) => {
      if (!o.isMesh || o.isInstancedMesh) return;
      const bb = new THREE.Box3().setFromObject(o);
      const vals = [bb.min.x, bb.max.x, bb.min.y, bb.max.y, bb.min.z, bb.max.z];
      if (vals.some(v => !Number.isFinite(v))) { invalid.push(`mesh with non-finite bounds near ${o.parent?.name ?? '?'}`); return; }
      out.push({ minX: bb.min.x, maxX: bb.max.x, minZ: bb.min.z, maxZ: bb.max.z, minY: bb.min.y, maxY: bb.max.y });
    });
    return out;
  };
  const boxKey = (b: Box): string => [b.minX, b.maxX, b.minZ, b.maxZ, b.minY, b.maxY].map(v => v.toFixed(3)).join(',');
  const ambient = new Map<string, number>();
  for (const b of withFeatures({}, () => meshBoxes(createParkFeaturesGroup()))) ambient.set(boxKey(b), (ambient.get(boxKey(b)) ?? 0) + 1);
  /** Meshes built for this one structure only. */
  const own = (over: Record<string, unknown>): Box[] => {
    const left = new Map(ambient);
    return withFeatures(over, () => meshBoxes(createParkFeaturesGroup())).filter(b => { const k = boxKey(b); const n = left.get(k) ?? 0; if (n > 0) { left.set(k, n - 1); return false; } return true; });
  };

  const probe = (boxes: Box[], kind: string, id: string, x: number, z: number, tol = 0.15, note?: string): void => {
    const g = heightAt(x, z);
    const key = `${p.id}/${kind}/${id}`;
    if (!Number.isFinite(g)) { invalid.push(`${key}: ground height is ${g}`); return; }
    const hit = boxes.filter(b => x >= b.minX - tol && x <= b.maxX + tol && z >= b.minZ - tol && z <= b.maxZ + tol);
    if (!hit.length) { missing.push(`${key}: no mesh of THIS structure at support point (${x.toFixed(1)}, ${z.toFixed(1)})`); contact.push({ key, park: p.id, kind, id, groundY: g, bottomGap: null, topGap: null, absBottom: null, note }); return; }
    const low = Math.min(...hit.map(b => b.minY)), top = Math.max(...hit.map(b => b.maxY));
    if (low < -2000 || top > 6000) invalid.push(`${key}: implausible built height ${low.toFixed(1)}..${top.toFixed(1)}`);
    contact.push({ key, park: p.id, kind, id, groundY: g, bottomGap: low - g, topGap: top - g, absBottom: low, note });
  };
  /** Vertex-level probe for merged meshes (bridge piers): only vertices within `r` metres of the support point count. */
  const probeVerts = (root: any, kind: string, id: string, x: number, z: number, r: number, note?: string): void => {
    const g = heightAt(x, z);
    const key = `${p.id}/${kind}/${id}`;
    let low = Infinity, top = -Infinity;
    root.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    root.traverse((o: any) => {
      if (!o.isMesh || o.isInstancedMesh) return;
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        if (Math.hypot(v.x - x, v.z - z) <= r) { low = Math.min(low, v.y); top = Math.max(top, v.y); }
      }
    });
    if (!Number.isFinite(g)) { invalid.push(`${key}: ground height is ${g}`); return; }
    if (low === Infinity) { missing.push(`${key}: no vertex of THIS structure within ${r} m of (${x.toFixed(1)}, ${z.toFixed(1)})`); contact.push({ key, park: p.id, kind, id, groundY: g, bottomGap: null, topGap: null, absBottom: null, note }); return; }
    contact.push({ key, park: p.id, kind, id, groundY: g, bottomGap: low - g, topGap: top - g, absBottom: low, note });
  };
  const rot = (cx: number, cz: number, yaw: number, lx: number, lz: number): [number, number] => [cx + lx * Math.cos(yaw) + lz * Math.sin(yaw), cz - lx * Math.sin(yaw) + lz * Math.cos(yaw)]; // THREE rotation.y = yaw
  const requireBuilt = (boxes: Box[], label: string): boolean => { if (!boxes.length) { missing.push(`${p.id}/${label}: configured but built NO meshes`); return false; } return true; };

  (f.houses ?? []).forEach((h: any, i: number) => {
    const mine = own({ houses: [h] }); if (!requireBuilt(mine, `house${i}`)) return;
    const w = (h.width ?? 7) / 2 * 0.8, d = (h.depth ?? 5.5) / 2 * 0.8;
    [[-w, -d], [w, -d], [w, d], [-w, d]].forEach(([lx, lz], k) => { const [x, z] = rot(h.x, h.z, h.yaw, lx, lz); probe(mine, 'house', `house${i}-corner${k}`, x, z); });
  });
  (f.rockPanels ?? []).forEach((r: any, i: number) => {
    const mine = own({ rockPanels: [r] }); if (!requireBuilt(mine, `rockPanel${i}`)) return;
    for (const sg of [-1, 1]) { const [x, z] = rot(r.x, r.z, r.yaw, sg * r.width * 0.4, 0); probe(mine, 'rockPanel', `${r.kind}${i}-end${sg}`, x, z); }
  });
  (f.rockWindows ?? []).forEach((w: any, i: number) => {
    const mine = own({ rockWindows: [w] }); if (!requireBuilt(mine, `rockWindow${i}`)) return;
    const sc = w.scale ?? 1, off = w.opening / 2 + 1.3 * sc;
    for (const side of [-1, 1]) probe(mine, 'rockWindow', `window${i}-jamb${side}`, w.x + Math.cos(w.yaw) * side * off, w.z - Math.sin(w.yaw) * side * off, 0.15);
  });
  if (f.fireTower) {
    const mine = own({ fireTower: f.fireTower });
    if (requireBuilt(mine, 'fireTower')) [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([cx, cz], k) => probe(mine, 'fireTower', `leg${k}`, f.fireTower.x + cx * 2.0, f.fireTower.z + cz * 2.0));
  }
  (f.logLadder ?? []).forEach((l: any, i: number) => {
    const mine = own({ logLadder: [l] }); if (!requireBuilt(mine, `logLadder${i}`)) return;
    probe(mine, 'logLadder', `ladder${i}-foot`, l.x, l.z, 0.6);
    probe(mine, 'logLadder', `ladder${i}-top`, l.x + Math.sin(l.yaw) * l.run, l.z + Math.cos(l.yaw) * l.run, 0.6);
  });
  (f.cars ?? []).forEach((c: any, i: number) => {
    const mine = own({ cars: [c] }); if (!requireBuilt(mine, `car${i}`)) return;
    // the wheels are what touch the ground (the body is lifted on them)
    [[-1.4, -0.85], [-1.4, 0.85], [1.4, -0.85], [1.4, 0.85]].forEach(([lx, lz], k) => { const [x, z] = rot(c.x, c.z, c.yaw, lx, lz); probe(mine, 'car', `car${i}-wheel${k}`, x, z, 0.1); });
  });
  if (f.naturalEntrance) { const mine = own({ naturalEntrance: f.naturalEntrance }); if (requireBuilt(mine, 'naturalEntrance')) probe(mine, 'naturalEntrance', 'entrance', f.naturalEntrance.x, f.naturalEntrance.z, 0.6); }
  if (f.caveTour) requireBuilt(own({ caveTour: f.caveTour }), 'caveTour'); // the cave mound is one large mesh: only its existence is checked

  // Summit deck (one per park): absolute deck height vs the ground ring, and the deck meshes themselves
  const deckGroup: any = createSummitOverlookGroup();
  const deckBoxes = meshBoxes(deckGroup);
  if (!deckGroup.children.length) missing.push(`${p.id}: summit overlook group is empty`);
  for (let a = 0; a < 8; a++) probe(deckBoxes, 'summitDeck', `ring${a}`, m.x + Math.cos(a * Math.PI / 4) * rD * 0.9, m.z + Math.sin(a * Math.PI / 4) * rD * 0.9, 0.3, 'built deck meshes');
  contact.push({ key: `${p.id}/spawn/spawn`, park: p.id, kind: 'spawn', id: 'spawn', groundY: heightAt(p.spawn.x, p.spawn.z), bottomGap: p.spawn.y - heightAt(p.spawn.x, p.spawn.z), topGap: null, absBottom: p.spawn.y, note: 'absolute: spawn.y minus ground' });
  contact.push({ key: `${p.id}/absolute/deckWalkHeight`, park: p.id, kind: 'absolute', id: 'deckWalkHeight', groundY: heightAt(m.x, m.z), bottomGap: m.height + 0.15 - heightAt(m.x, m.z), topGap: null, absBottom: m.height + 0.15, note: 'absolute: mountain.height + 0.15 (where the player stands on the deck) minus ground at the deck centre' });

  // Bridges: each bridge is its own group. BOTH ends (absolute hard-coded ramp heights, walking height, built planks) and each pier by vertex position
  const bridgeGroup: any = bridges.length ? createBridgeGroup() : new THREE.Group();
  if (bridgeGroup.children.length !== bridges.length) missing.push(`${p.id}: ${bridges.length} bridge(s) configured but ${bridgeGroup.children.length} built`);
  bridges.forEach((b: any, i: number) => {
    needNum(b, ['westX', 'eastX', 'centerZ', 'deckY', 'width'], `bridges[${i}]`);
    const id = `bridge${i}`;
    const mine: any = bridgeGroup.children[i];
    if (!mine) { missing.push(`${p.id}/${id}: configured but not built`); return; }
    const boxes = meshBoxes(mine);
    // Task 42 (M3): a 'sampled' bridge (M1) has no hard-coded ramp heights: its deck ends are westY / eastY, or the water level at the bridge plus 1.8 / 1.85 m
    const sampledBridge = b.placement === 'sampled';
    const rampW = sampledBridge ? (typeof b.westY === 'number' ? b.westY : getRiverWaterY(b.centerZ) + 1.8) : 0.95;
    const rampE = sampledBridge ? (typeof b.eastY === 'number' ? b.eastY : getRiverWaterY(b.centerZ) + 1.85) : 1.05;
    for (const [end, x, ramp] of [['west', b.westX, rampW], ['east', b.eastX, rampE]] as [string, number, number][]) {
      const out = end === 'west' ? x - 0.6 : x + 0.6; // just off the deck, on dry land
      const gOut = heightAt(out, b.centerZ);
      contact.push({ key: `${p.id}/bridgeEnd/${id}-${end}-walk`, park: p.id, kind: 'bridgeEnd', id: `${id}-${end}-walk`, groundY: gOut, bottomGap: getWalkableHeight(out, b.centerZ) - gOut, topGap: null, absBottom: getWalkableHeight(out, b.centerZ), note: 'walking height just off the deck minus ground (a step here means a jump or a hole)' });
      contact.push({ key: `${p.id}/bridgeEnd/${id}-${end}-ramp`, park: p.id, kind: 'bridgeEnd', id: `${id}-${end}-ramp`, groundY: heightAt(x, b.centerZ), bottomGap: ramp - heightAt(x, b.centerZ), topGap: null, absBottom: ramp, note: sampledBridge ? `absolute: the sampled deck end height (${ramp.toFixed(2)} m) minus ground at the deck end` : `absolute: the hard-coded ${ramp} m ramp height in bridge.ts minus ground at the deck end` });
      probe(boxes, 'bridgeEnd', `${id}-${end}-planks`, end === 'west' ? x + 0.3 : x - 0.3, b.centerZ, 0.3, 'built deck planks at the end');
    }
    const len = b.eastX - b.westX, cx = (b.westX + b.eastX) / 2, gap = Math.min(Math.max(len * 0.2, 2.5), 5);
    // a suspension bridge (M3) has no piers in the river
    if (b.style !== 'suspension') [cx - gap, cx, cx + gap].forEach((px, k) => { for (const sg of [-1, 1]) probeVerts(mine, 'bridgePier', `${id}-pier${k}${sg > 0 ? 'N' : 'S'}`, px, b.centerZ + sg * (b.width / 2 - 0.3), 0.8); });
  });

  // JSON turns NaN into null, so non-finite measurements are reported here and replaced by a loud sentinel
  const BAD = 9999;
  for (const r of legacy) { if (!Number.isFinite(r.spread) || !Number.isFinite(r.centreDiff)) { invalid.push(`${r.park}/${r.kind}/${r.id}: non-finite ground measurement`); r.spread = BAD; r.centreDiff = BAD; } }
  for (const c of contact) {
    if (!Number.isFinite(c.groundY)) { invalid.push(`${c.key}: non-finite ground height`); c.groundY = BAD; }
    for (const k of ['bottomGap', 'topGap', 'absBottom'] as const) { const v = c[k]; if (v !== null && !Number.isFinite(v)) { invalid.push(`${c.key}: non-finite ${k}`); c[k] = BAD; } }
  }
  const out: WorkerOut = { park: p.id, legacy, contact, invalid, missing };
  process.stdout.write(`${MARK}${JSON.stringify(out)}\n`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Main: runs one worker per park, then compares with both baselines
// ---------------------------------------------------------------------------------------------------------------------
async function main(): Promise<void> {
  const { AVAILABLE_PARKS } = await import('../src/data/parks.ts');
  const ids: string[] = (AVAILABLE_PARKS as any[]).map(x => x.id);
  const results: WorkerOut[] = [];
  const failures: string[] = [];
  for (const id of ids) {
    const r = spawnSync(process.execPath, ['--import', 'tsx', SELF, '--worker', id], { encoding: 'utf8', maxBuffer: 1 << 28 });
    const line = (r.stdout ?? '').split('\n').find(l => l.startsWith(MARK));
    if (r.status !== 0 || !line) { failures.push(`${id}: audit worker failed (${(r.stderr ?? '').split('\n').filter(l => !/Deprecat|trace-deprecation|require\("three"\)|THREE_CJS/.test(l)).slice(0, 3).join(' | ')})`); continue; }
    results.push(JSON.parse(line.slice(MARK.length)));
  }
  const legacy = results.flatMap(r => r.legacy), contact = results.flatMap(r => r.contact);
  const rowsN = legacy.length;
  console.log(`Grounding audit: ${results.length}/${ids.length} parks, ${rowsN} legacy items, ${contact.length} contact items`);

  // E + D
  for (const r of results) { for (const s of r.invalid) failures.push(`INVALID ${s}`); for (const s of r.missing) failures.push(`MISSING ${s}`); }

  // A. legacy flagged list (information) and the frozen original baseline
  const flagged = legacy.filter(r => r.spread > 0.6 || Math.abs(r.centreDiff) > 0.6);
  console.log(`\n[A] Legacy ground spread: ${flagged.length} item(s) above 0.6 m (known; guarded by the frozen baseline)`);
  for (const r of flagged) console.log(`  ${r.park.padEnd(20)} ${r.kind.padEnd(14)} ${r.id.padEnd(22)} spread ${r.spread.toFixed(2).padStart(6)}  offset ${r.centreDiff.toFixed(2).padStart(6)}`);
  if (!fs.existsSync(LEGACY_FILE)) failures.push(`MISSING BASELINE ${path.relative(process.cwd(), LEGACY_FILE)} (the frozen original baseline must be in the repository)`);
  else {
    const base: Record<string, number[]> = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
    const snap = Object.fromEntries(legacy.map(r => [`${r.park}/${r.kind}/${r.id}`, [Number(r.spread.toFixed(2)), Number(r.centreDiff.toFixed(2))]])) as Record<string, number[]>;
    const baseParks = new Set(Object.keys(base).map(k => k.split('/')[0]));
    let n = 0;
    for (const [k, b] of Object.entries(base)) {
      const v = snap[k];
      if (!v) { failures.push(`LEGACY ITEM GONE ${k} (in the original baseline, not built now)`); n++; continue; }
      if (Math.abs(b[0] - v[0]) > 0.05 || Math.abs(b[1] - v[1]) > 0.05) { failures.push(`LEGACY REGRESSION ${k}: was ${b[0]} / ${b[1]}, now ${v[0]} / ${v[1]}`); n++; }
    }
    for (const k of Object.keys(snap)) if (!(k in base) && baseParks.has(k.split('/')[0])) { failures.push(`LEGACY ITEM NEW in an old park: ${k} (review, then add deliberately)`); n++; }
    const fresh = [...new Set(Object.keys(snap).map(k => k.split('/')[0]).filter(p => !baseParks.has(p)))];
    console.log(n ? `  ${n} difference(s) against the original baseline` : '  No change against the original baseline');
    if (fresh.length) console.log(`  New park(s) not in the original baseline (information only): ${fresh.join(', ')}`);
  }

  // B + C. contact and absolute
  const fmt = (v: number | null): string => (v === null ? '   n/a' : v.toFixed(2).padStart(6));
  const rowsFlag = contact.filter(c => c.bottomGap !== null && ((!(c.note ?? '').startsWith('absolute') && !/-(walk|ramp)$/.test(c.id) && c.bottomGap > 0.25) || (c.topGap !== null && c.topGap < -0.05) || ((c.note ?? '').startsWith('absolute') || /-(walk|ramp)$/.test(c.id)) && Math.abs(c.bottomGap) > 0.25));
  console.log(`\n[B/C] Contact and absolute checks: ${rowsFlag.length} finding(s) (gap > 0.25 m above ground = floating; top below ground = buried; absolute offsets over 0.25 m). Known ones are guarded by the contact baseline:`);
  for (const c of rowsFlag) console.log(`  ${c.key.padEnd(60)} bottom ${fmt(c.bottomGap)}  top ${fmt(c.topGap)}  ${c.note ?? ''}`);

  const csnap: Record<string, (number | null)[]> = {};
  for (const c of contact) csnap[c.key] = [c.bottomGap === null ? null : Number(c.bottomGap.toFixed(2)), c.topGap === null ? null : Number(c.topGap.toFixed(2)), Number(c.groundY.toFixed(2))];
  if (process.argv.includes('--write-contact-baseline')) {
    if (fs.existsSync(CONTACT_FILE) && !process.argv.includes('--force')) failures.push('CONTACT BASELINE already exists; add --force to overwrite it deliberately');
    else if (failures.length) failures.push('refusing to write the contact baseline while there are failures above');
    else { fs.writeFileSync(CONTACT_FILE, JSON.stringify(csnap, null, 1) + '\n'); console.log(`\nContact baseline written (${Object.keys(csnap).length} items).`); }
  } else if (!fs.existsSync(CONTACT_FILE)) {
    failures.push(`MISSING BASELINE ${path.relative(process.cwd(), CONTACT_FILE)} (create it once with: npm run check:grounding -- --write-contact-baseline)`);
  } else {
    const base: Record<string, (number | null)[]> = JSON.parse(fs.readFileSync(CONTACT_FILE, 'utf8'));
    const baseParks = new Set(Object.keys(base).map(k => k.split('/')[0]));
    let n = 0;
    const same = (a: number | null, b: number | null): boolean => (a === null || b === null ? a === b : Math.abs(a - b) <= 0.05);
    for (const [k, b] of Object.entries(base)) {
      const v = csnap[k];
      if (!v) { failures.push(`CONTACT ITEM GONE ${k}`); n++; continue; }
      if (!same(b[0], v[0]) || !same(b[1], v[1]) || !same(b[2], v[2])) { failures.push(`CONTACT REGRESSION ${k}: was ${JSON.stringify(b)}, now ${JSON.stringify(v)}`); n++; }
    }
    for (const k of Object.keys(csnap)) if (!(k in base) && baseParks.has(k.split('/')[0])) { failures.push(`CONTACT ITEM NEW in an old park: ${k}`); n++; }
    const fresh = [...new Set(Object.keys(csnap).map(k => k.split('/')[0]).filter(p => !baseParks.has(p)))];
    console.log(n ? `  ${n} difference(s) against the contact baseline` : '  No change against the contact baseline');
    if (fresh.length) console.log(`  New park(s) not yet in the contact baseline (information only): ${fresh.join(', ')}`);
  }

  if (failures.length) { console.log(`\nFAILED: ${failures.length} problem(s)`); for (const s of failures) console.log(`  ${s}`); process.exitCode = 1; }
  else console.log('\nPASSED (numerical checks only; nothing here is visual validation)');
}

const wi = process.argv.indexOf('--worker');
(wi >= 0 ? worker(process.argv[wi + 1]) : main()).catch(e => { console.error(e); process.exit(2); });
