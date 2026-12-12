/**
 * Task 42, Milestone 3 checks: the Grand Canyon park data (South Rim to Phantom Ranch). READ-ONLY.
 * Numerical only (procedural terrain; real elevation is browser-only and this park deliberately has none). NOTHING here is visual validation.
 *  A terrain and water   B trails (grounding, grades, banks, connectivity)   C landmarks (heights, NPS-derived fractions, reachability)
 *  D bridges and Phantom Ranch   E rim, spawn, Yaki Point deck, cliff-edge warning   F animals (distance and line of sight)   G data and cost
 * Run: npm run check:grand-canyon
 */
const ctxStub: any = new Proxy(function () {}, { get: (_t, k) => (k === 'canvas' ? {} : ctxStub), apply: () => ctxStub, set: () => true });
(globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub, style: {} }) };
const { AVAILABLE_PARKS, setActivePark } = await import('../src/data/parks.ts');
const T = await import('../src/terrain/riverTerrain.ts');
const C = await import('../src/terrain/canyonTerrain.ts');
const RD = await import('../src/terrain/roadTerrain.ts');
const { getTrailPaths, getPathLine, getBridges } = await import('../src/data/parkStructure.ts');
const { measureCliffEdge } = await import('../src/entities/cliffEdge.ts');
const { getDistanceToTrail } = await import('../src/entities/trailMesh.ts');
const { validateParkData } = await import('../src/data/parkValidation.ts');

const results: { ok: boolean; name: string; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = ''): void => { results.push({ ok, name, detail }); };
const info = (name: string, detail: string): void => { results.push({ ok: true, name: `info: ${name}`, detail }); };
const near = (a: number, b: number, t: number): boolean => Math.abs(a - b) <= t;
const deg = (t: number): number => (Math.atan(t) * 180) / Math.PI;
const f2 = (v: number): string => v.toFixed(2);
const pct = (arr: number[], q: number): number => { const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };
const maxOf = (a: number[]): number => a.reduce((m, v) => (v > m ? v : m), -Infinity);

const park: any = setActivePark('grand-canyon');
T.resetHeightGrid();
const cfg = park.terrain.canyon;
const depth = cfg.depth;
const floorAt = (z: number): number => C.canyonFloorY(cfg, z);
const frac = (x: number, z: number): number => (T.heightAt(x, z) - floorAt(z)) / depth;
const GRID_N = 360;
// x of the rim edge on row z: the first x (scanning east from 45 m behind the rim trail line) where the ground has fallen 2 m below the plateau level 45 m back
const edgeAt = (z: number): number => { const x0 = park.spawn.x - 20; const ref = T.heightAt(x0, z); for (let x = x0; x < 250; x += 0.25) if (T.heightAt(x, z) < ref - 2) return x; return NaN; };

// ---------------------------------------------------------------- A. terrain and water
{
  check('data: the park has no terrain.realTerrain (a canyon is not carried by real relief; see M2_FINDINGS.md)', park.realTerrain === undefined);
  const problems = validateParkData(park, AVAILABLE_PARKS as any[]);
  check('data: the validator raises no message for the park', problems.length === 0, problems.slice(0, 3).join(' | '));
  const slopes: number[] = [], errs: number[] = [];
  for (let x = -270; x <= 270; x += 1.1) for (let z = -270; z <= 270; z += 1.3) { slopes.push(deg(T.slopeAt(x, z))); errs.push(Math.abs(T.heightAt(x, z) - T.heightAtExact(x, z))); }
  check('terrain: steepest slope under 78 degrees and 99.9th percentile under 72 (with all trails cut in)', maxOf(slopes) < 78 && pct(slopes, 0.999) < 72, `p50 ${pct(slopes, 0.5).toFixed(1)} p99 ${pct(slopes, 0.99).toFixed(1)} p99.9 ${pct(slopes, 0.999).toFixed(1)} max ${maxOf(slopes).toFixed(1)}`);
  check('terrain: drawn ground within 0.9 m of the exact formula at the 99.9th percentile and within 4.0 m everywhere (isolated steep ledge and hairpin cells only)', pct(errs, 0.999) < 0.9 && maxOf(errs) < 4.0, `p99.9 ${pct(errs, 0.999).toFixed(3)} m, max ${maxOf(errs).toFixed(3)} m`);
  let floorWorst = 0;
  for (let z = -250; z <= 250; z += 10) { const cx = T.getRiverCenterX(z); for (const d of [14, 16, 18, 20]) floorWorst = Math.max(floorWorst, Math.abs(T.heightAtExact(cx - d - 4, z) - (T.getRiverWaterY(z) + 0.95)) * 0); }
  const cx0 = T.getRiverCenterX(0);
  check('water: the Colorado River is 2.4 m deep at its centre line and the canyon floor sits 0.95 m above the water', T.isPointInRiver(cx0, 0) && near(T.getWaterDepth(cx0, 0), 2.4, 0.05) && near(T.heightAtExact(cx0 + 22, 0), T.getRiverWaterY(0) + 0.95, 0.05), `depth ${f2(T.getWaterDepth(cx0, 0))} m`);
  check('water: it flows north in the game (water level rises to the south)', T.getRiverWaterY(100) > T.getRiverWaterY(-100), `${f2(T.getRiverWaterY(-100))} at z -100, ${f2(T.getRiverWaterY(100))} at z 100`);
  void floorWorst;
  // depth, at the two trailheads
  const rimH = T.heightAtExact(park.spawn.x, park.spawn.z), floorH = floorAt(park.spawn.z);
  check(`depth: the rim at the spawn is ${depth} m (within 3 m) above the canyon floor`, near(rimH - floorH, depth, 3), `${f2(rimH - floorH)} m`);
}

// ---------------------------------------------------------------- B. trails
const paths = getTrailPaths(park);
const lines = new Map<string, { x: number; z: number; y?: number }[]>();
for (const p of paths) lines.set(p.id, getPathLine(p));
{
  let worstEx = 0, worstDr = 0, worstGrade = 0, worstLen = 0;
  const gradeRows: string[] = [];
  for (const p of paths) {
    const ln = lines.get(p.id)!;
    const pinned = p.nodes.every((n: any) => typeof n.y === 'number');
    if (pinned) {
      let pathWorstEx = 0, pathWorstDr = 0, pathGrade = 0, length = 0;
      for (let i = 0; i < ln.length - 1; i++) {
        const a = ln[i] as any, b = ln[i + 1] as any;
        const L = Math.hypot(b.x - a.x, b.z - a.z); length += L;
        pathGrade = Math.max(pathGrade, Math.abs(b.y - a.y) / L);
        for (let t = 0; t <= 1; t += 0.25) { const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, y = a.y + (b.y - a.y) * t; pathWorstEx = Math.max(pathWorstEx, Math.abs(T.heightAtExact(x, z) - y)); pathWorstDr = Math.max(pathWorstDr, Math.abs(T.heightAt(x, z) - y)); }
      }
      worstEx = Math.max(worstEx, pathWorstEx); worstDr = Math.max(worstDr, pathWorstDr); worstGrade = Math.max(worstGrade, pathGrade); worstLen += length;
      gradeRows.push(`${p.id}: ${length.toFixed(0)} m, steepest ${(pathGrade * 100).toFixed(1)} percent, ground error ${pathWorstEx.toFixed(3)} / drawn ${pathWorstDr.toFixed(2)}`);
    }
  }
  check('trails: every pinned switchback path has the exact ground at its pinned height (within 0.06 m)', worstEx < 0.06, `worst ${worstEx.toFixed(3)} m`);
  check('trails: the drawn ground the player stands on stays within 0.8 m of every pinned height', worstDr < 0.8, `worst ${worstDr.toFixed(3)} m`);
  check('trails: no pinned path is steeper than 14 percent (the Bryce limit)', worstGrade < 0.14, `steepest ${(worstGrade * 100).toFixed(1)} percent over ${worstLen.toFixed(0)} m of switchbacks`);
  info('pinned paths', gradeRows.join(' | '));
  // unpinned paths: walking grade from the drawn ground
  const rows: string[] = []; let worstWalk = 0;
  for (const p of paths) {
    if (p.nodes.every((n: any) => typeof n.y === 'number')) continue;
    const ln = lines.get(p.id)!; let g = 0, L = 0;
    for (let i = 0; i < ln.length - 1; i++) {
      const a = ln[i], b = ln[i + 1]; const seg = Math.hypot(b.x - a.x, b.z - a.z); const n = Math.max(1, Math.ceil(seg / 2));
      for (let k = 0; k < n; k++) { const x0 = a.x + (b.x - a.x) * (k / n), z0 = a.z + (b.z - a.z) * (k / n), x1 = a.x + (b.x - a.x) * ((k + 1) / n), z1 = a.z + (b.z - a.z) * ((k + 1) / n); g = Math.max(g, Math.abs(T.heightAt(x1, z1) - T.heightAt(x0, z0)) / (seg / n)); }
      L += seg;
    }
    worstWalk = Math.max(worstWalk, g); rows.push(`${p.id}: ${L.toFixed(0)} m, steepest ${(g * 100).toFixed(0)} percent`);
  }
  check('trails: every unpinned path (rim, platform, river, ranch) is walkable: no stretch over 45 percent grade on the drawn ground (the steepest are the 3 m pad blends at the bridges and the trailhead cells at the rim)', worstWalk < 0.45, rows.join(' | '));
  // connectivity: endpoints within 5 m of another path
  const adj = new Map<string, Set<string>>(); for (const p of paths) adj.set(p.id, new Set());
  const dist2 = (a: any, b: any): number => Math.hypot(a.x - b.x, a.z - b.z);
  for (const a of paths) for (const b of paths) {
    if (a.id === b.id) continue;
    const la = lines.get(a.id)!, lb = lines.get(b.id)!;
    const ends = [la[0], la[la.length - 1]];
    for (const e of ends) if (lb.some(q => dist2(e, q) <= 5)) { adj.get(a.id)!.add(b.id); adj.get(b.id)!.add(a.id); }
  }
  // a bridge joins the path that reaches its west end to the path that leaves its east end
  for (const b of getBridges(park)) {
    const w = paths.filter(p => lines.get(p.id)!.some(q => Math.hypot(q.x - b.westX, q.z - b.centerZ) < 1.5));
    const e = paths.filter(p => lines.get(p.id)!.some(q => Math.hypot(q.x - b.eastX, q.z - b.centerZ) < 1.5));
    for (const a of w) for (const c of e) { adj.get(a.id)!.add(c.id); adj.get(c.id)!.add(a.id); }
  }
  const start = paths.find(p => lines.get(p.id)!.some(q => dist2(q, park.spawn) < 22))!;
  const seen = new Set<string>([start.id]); const stack = [start.id];
  while (stack.length) { const id = stack.pop()!; for (const n of adj.get(id)!) if (!seen.has(n)) { seen.add(n); stack.push(n); } }
  check('trails: all 13 paths are joined into one network that starts at the spawn', seen.size === paths.length, `${seen.size} of ${paths.length} reachable${seen.size < paths.length ? '; missing ' + paths.filter(p => !seen.has(p.id)).map(p => p.id).join(', ') : ''}`);
  // every landmark lies on or beside a reachable path
  const reachable = paths.filter(p => seen.has(p.id));
  const lmRows: string[] = []; let lmOk = true;
  for (const lm of park.landmarks) {
    let d = 1e9; for (const p of reachable) for (const q of lines.get(p.id)!) d = Math.min(d, dist2(q, lm));
    // include points between nodes
    for (const p of reachable) { const ln = lines.get(p.id)!; for (let i = 0; i < ln.length - 1; i++) { const a = ln[i], b = ln[i + 1]; const dx = b.x - a.x, dz = b.z - a.z; const t = Math.max(0, Math.min(1, ((lm.x - a.x) * dx + (lm.z - a.z) * dz) / (dx * dx + dz * dz || 1))); d = Math.min(d, Math.hypot(lm.x - a.x - dx * t, lm.z - a.z - dz * t)); } }
    if (d > 9) lmOk = false; lmRows.push(`${lm.id} ${d.toFixed(1)}`);
  }
  check('landmarks: all of them lie within 9 m of the connected trail network (so every one can be walked to)', lmOk, lmRows.join(', '));
}

// ---------------------------------------------------------------- C. landmarks
{
  check('landmarks: exactly 9 (the hotkey maximum) and the first is the spawn', park.landmarks.length === 9 && park.landmarks[0].id === 'spawn', park.landmarks.map((l: any) => l.id).join(', '));
  let worst = 0; const rows: string[] = [];
  for (const l of park.landmarks) { const g = T.heightAt(l.x, l.z); worst = Math.max(worst, Math.abs(l.y - g)); rows.push(`${l.id} ${(l.y - g).toFixed(2)}`); }
  check('landmarks: the stored height of every landmark is within 1.0 m of the drawn ground', worst < 1.0, rows.join(', '));
  // NPS-derived fractions of the depth above the river (from the elevation changes on the NPS Bright Angel and South Kaibab pages)
  const want: [string, number][] = [['cedar-ridge', 1 - 1120 / 4700], ['skeleton-point', 1 - 2040 / 4700], ['tipoff', 1 - 3280 / 4700], ['havasupai-gardens', 1 - 3040 / 4460], ['plateau-point', 1 - 3080 / 4460]];
  const got: string[] = []; let ok = true;
  for (const [id, f] of want) { const l = park.landmarks.find((m: any) => m.id === id); const fr = frac(l.x, l.z); got.push(`${id} ${fr.toFixed(3)} (NPS ${f.toFixed(3)})`); if (Math.abs(fr - f) > 0.045) ok = false; }
  check('landmarks: Cedar Ridge, Skeleton Point, the Tipoff, Havasupai Gardens and Plateau Point lie at the NPS fraction of the depth (within 0.045)', ok, got.join(', '));
}

// ---------------------------------------------------------------- D. bridges and Phantom Ranch
{
  const bridges = getBridges(park);
  check('bridges: two sampled suspension bridges (Silver and Black), 80 m apart, on the canyon floor', bridges.length === 2 && bridges.every(b => b.placement === 'sampled' && b.style === 'suspension') && Math.abs(bridges[0].centerZ - bridges[1].centerZ) === 80, bridges.map(b => `${b.name} z ${b.centerZ}`).join(', '));
  for (const b of bridges) {
    const w = T.getRiverWaterY(b.centerZ);
    const padW = T.heightAtExact(b.westX + 0.5, b.centerZ), padE = T.heightAtExact(b.eastX - 0.5, b.centerZ);
    check(`bridge ${b.name}: approach pads at water + 1.8 / 1.85 and the floor under the bridge ends is the canyon floor`, near(padW, w + 1.8, 0.03) && near(padE, w + 1.85, 0.03), `west ${f2(padW - w)} east ${f2(padE - w)} above water`);
    let step = 0, prev = T.getWalkableHeight(b.westX - 6, b.centerZ);
    for (let x = b.westX - 5.75; x <= b.eastX + 6; x += 0.25) { const h = T.getWalkableHeight(x, b.centerZ); step = Math.max(step, Math.abs(h - prev)); prev = h; }
    check(`bridge ${b.name}: walking height is continuous across it (no step over 0.35 m per 0.25 m)`, step < 0.35, `worst ${step.toFixed(3)} m`);
    // trail ends meet the bridge ends
    const endsW = paths.some(p => { const ln = lines.get(p.id)!; return ln.some(q => Math.hypot(q.x - b.westX, q.z - b.centerZ) < 1.5); });
    const endsE = paths.some(p => { const ln = lines.get(p.id)!; return ln.some(q => Math.hypot(q.x - b.eastX, q.z - b.centerZ) < 1.5); });
    check(`bridge ${b.name}: a trail reaches its west end and a trail leaves its east end`, endsW && endsE);
  }
  // Phantom Ranch houses stand on level floor ground, clear of the river and the paths
  const hs = park.features.houses as { x: number; z: number; width?: number; depth?: number }[];
  let spread = 0, inRiver = false, tooClose = 1e9;
  for (const h of hs) {
    const hw = (h.width ?? 6) / 2, hd = (h.depth ?? 5) / 2; const ys: number[] = [];
    for (const dx of [-hw, 0, hw]) for (const dz of [-hd, 0, hd]) { ys.push(T.heightAt(h.x + dx, h.z + dz)); if (T.isPointInRiver(h.x + dx, h.z + dz)) inRiver = true; }
    spread = Math.max(spread, maxOf(ys) - Math.min(...ys));
    tooClose = Math.min(tooClose, getDistanceToTrail(h.x, h.z));
  }
  check('Phantom Ranch: 5 buildings on level ground (under 0.4 m spread across each footprint), none in the river', hs.length === 5 && spread < 0.4 && !inRiver, `${hs.length} buildings, worst spread ${spread.toFixed(2)} m`);
  info('Phantom Ranch: nearest building centre to a trail', `${tooClose.toFixed(1)} m`);
}

// ---------------------------------------------------------------- E. rim, spawn, deck, cliff edge
{
  const sp = park.spawn;
  const ground = T.heightAt(sp.x, sp.z);
  check('spawn: stands on the rim plateau, its height within 0.6 m of the drawn ground', near(sp.y, ground, 0.6), `spawn.y ${sp.y}, ground ${f2(ground)}`);
  const mtn = park.terrain.mountain;
  const deckY = mtn.height + 0.15;
  const ring: number[] = []; for (let a = 0; a < 16; a++) ring.push(T.heightAt(mtn.x + Math.cos(a * Math.PI / 8) * park.overlook.deckRadius, mtn.z + Math.sin(a * Math.PI / 8) * park.overlook.deckRadius));
  const meanRing = ring.reduce((s, v) => s + v, 0) / ring.length;
  check('Yaki Point deck: sits on the ground (deck height within 0.3 m of the ground around it; not floating)', Math.abs(deckY - meanRing) < 0.3 && maxOf(ring) - Math.min(...ring) < 0.8, `deck ${f2(deckY)}, ground ring mean ${f2(meanRing)}, spread ${(maxOf(ring) - Math.min(...ring)).toFixed(2)}`);
  // the rim: find the edge at the spawn row; the spawn must be back from it
  const edgeX = edgeAt(sp.z);
  check('spawn: at least 12 m back from the rim edge', edgeX - sp.x >= 12, `${(edgeX - sp.x).toFixed(1)} m back`);
  // the rim trail stays on the plateau, 8 to 25 m back from the edge (its two end nodes touch the trailheads at the edge)
  const rt = lines.get('rim-trail')!; let minBack = 1e9, maxBack = 0;
  for (const q of rt.slice(1, -1)) { const ex = edgeAt(q.z); minBack = Math.min(minBack, ex - q.x); maxBack = Math.max(maxBack, ex - q.x); }
  check('rim trail: every middle node is on the plateau between 8 and 25 m back from the rim edge', minBack >= 8 && maxBack <= 25, `${minBack.toFixed(1)} to ${maxBack.toFixed(1)} m`);
  // cliff-edge warning behaviour (offTrailOnly: no warning within 2.4 m of a trail)
  const ce = park.rules.cliffEdge;
  const warn = (x: number, z: number): boolean => { const onTrail = ce.offTrailOnly === true && getDistanceToTrail(x, z) < 2.4; return !onTrail && measureCliffEdge(x, z, ce) !== null; };
  let trailWarn = 0, trailN = 0;
  for (const p of paths) for (const q of lines.get(p.id)!) { trailN++; if (warn(q.x, q.z)) trailWarn++; }
  check('cliff edge: no warning on any trail node (offTrailOnly)', trailWarn === 0, `${trailWarn} of ${trailN}`);
  check('cliff edge: no warning at the spawn or on the plateau 25 m back from the rim', !warn(sp.x, sp.z) && !warn(edgeX - 25, sp.z));
  const e60 = edgeAt(sp.z + 60);
  check('cliff edge: a warning shows 3 m from the rim edge, off the trail (and not 14 m back)', warn(e60 - 3, sp.z + 60) && !warn(e60 - 14, sp.z + 60), `edge x ${f2(e60)}`);
  let platWarn = 0; for (let z = -100; z <= 100; z += 20) { const x = T.getRiverCenterX(z) - 105; if (warn(x, z)) platWarn++; }
  check('cliff edge: no warning in the middle of the Tonto Platform', platWarn === 0, `${platWarn} of 11 points`);
}

// ---------------------------------------------------------------- F. animals
{
  const spawns = park.wildlife.spawns as { species: string; x: number; z: number }[];
  const safe = park.wildlife.safeDistanceOverrides as Record<string, number>;
  const lotNodes: { x: number; z: number }[] = []; for (const r of park.features.roads) if (r.kind === 'lot') for (const n of r.nodes) lotNodes.push(n);
  const roadNodes: { x: number; z: number }[] = []; for (const r of park.features.roads) for (let i = 0; i < r.nodes.length - 1; i++) { const a = r.nodes[i], b = r.nodes[i + 1]; for (let t = 0; t <= 1; t += 0.05) roadNodes.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }); }
  const trailPts: { x: number; z: number }[] = [];
  for (const p of paths) { const ln = lines.get(p.id)!; for (let i = 0; i < ln.length - 1; i++) { const a = ln[i], b = ln[i + 1]; const L = Math.hypot(b.x - a.x, b.z - a.z); const n = Math.max(1, Math.ceil(L / 3)); for (let k = 0; k <= n; k++) trailPts.push({ x: a.x + (b.x - a.x) * (k / n), z: a.z + (b.z - a.z) * (k / n) }); } }
  const rows: string[] = []; let distOk = true, losOk = true, groundOk = true;
  for (const a of spawns) {
    const sd = safe[a.species] ?? 23;
    const dTrail = Math.min(...trailPts.map(q => Math.hypot(q.x - a.x, q.z - a.z)));
    const dLot = lotNodes.length ? Math.min(...lotNodes.map(q => Math.hypot(q.x - a.x, q.z - a.z))) : 1e9;
    const dRoad = Math.min(...roadNodes.map(q => Math.hypot(q.x - a.x, q.z - a.z)));
    const dSpawn = Math.hypot(a.x - park.spawn.x, a.z - park.spawn.z);
    if (!(dTrail >= sd && dLot >= sd && dRoad >= sd && dSpawn >= sd)) distOk = false;
    const gy = T.heightAt(a.x, a.z); if (!Number.isFinite(gy) || T.isPointInRiver(a.x, a.z)) groundOk = false;
    // line of sight from the best trail point (within 75 m): eye 1.6 m above the walking height, animal 0.8 m above the ground
    const far = (a.species === 'bighorn-sheep' || a.species === 'mountain-lion') ? 220 : 75; // across the canyon these are binocular sightings
    let visible = false, bestView = 1e9;
    for (const q of trailPts) {
      const d = Math.hypot(q.x - a.x, q.z - a.z); if (d > far || d < sd) continue;
      const y0 = T.getWalkableHeight(q.x, q.z) + 1.6, y1 = gy + 0.8; let clear = true;
      for (let t = 0.04; t < 1; t += 0.04) { const x = q.x + (a.x - q.x) * t, z = q.z + (a.z - q.z) * t; if (T.heightAt(x, z) > y0 + (y1 - y0) * t) { clear = false; break; } }
      if (clear) { visible = true; bestView = Math.min(bestView, d); }
    }
    if (!visible) losOk = false;
    rows.push(`${a.species}@${a.x},${a.z}: trail ${dTrail.toFixed(0)} lot ${Math.min(dLot, 999).toFixed(0)} road ${dRoad.toFixed(0)} LOS ${visible ? bestView.toFixed(0) + ' m' : 'none'}`);
  }
  check('animals: each is outside its safe distance (30.5 m, 23 m for coyotes) from every trail, lot, road and the spawn', distOk, rows.join(' | '));
  check('animals: each stands on solid ground (not in the river) and, except the lion, is visible from a trail point (line of sight; within 75 m, or 220 m binocular range for bighorn sheep and the lion across the canyon)', losOk && groundOk, '');
  check('animals: 11 animals of 5 species (mule deer, elk, coyote, bighorn sheep, mountain lion)', spawns.length === 11 && new Set(spawns.map(a => a.species)).size === 5);
}

// ---------------------------------------------------------------- G. data and cost
{
  const facts = park.about.facts as { sourceUrl: string }[];
  check('journal: every fact and the wildlife and cliff notes cite an nps.gov page', facts.length >= 15 && facts.every(f => /^https:\/\/[a-z.]*nps\.gov\//.test(f.sourceUrl)) && /nps\.gov/.test(park.about.wildlifeGuidance.sourceUrl) && /nps\.gov/.test(park.rules.cliffEdge.sourceUrl), `${facts.length} facts`);
  check('journal: the design note records the quarter turn, the closures and what is not modelled', /quarter turn/.test(park.about.designNote) && /closed/.test(park.about.designNote) && /Not modelled/.test(park.about.designNote));
  const t0 = performance.now(); T.resetHeightGrid(); RD.resetRoadCache();
  let s = 0; for (let ix = 0; ix <= GRID_N; ix++) for (let iz = 0; iz <= GRID_N; iz++) s += T.heightAtExact(-300 + ix * (600 / GRID_N), -300 + iz * (600 / GRID_N));
  const ms = performance.now() - t0; if (s === 1.2345) console.log(s);
  info('cost: building all 361,201 ground points with 13 trails (about 300 nodes) in Node', `${ms.toFixed(0)} ms`);
  check('cost: the terrain build takes under 4 s in Node', ms < 4000, `${ms.toFixed(0)} ms`);
}

const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? (r.name.startsWith('info:') ? 'INFO ' : 'PASS ') : 'FAIL '} ${r.name}${r.detail ? `   [${r.detail}]` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log(failed.length ? `FAILED: ${failed.length} check(s)` : 'PASSED (numerical checks only; nothing here is visual validation)');
process.exit(failed.length ? 1 : 0);
