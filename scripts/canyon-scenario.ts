/**
 * Task 42 (M2): an in-memory canyon test scenario shared by check-canyon.ts and diag-canyon.ts.
 * It edits Whispering Valley IN MEMORY ONLY (never written to parks.ts) and puts everything back with restore().
 * This is NOT Grand Canyon park data (that is M3): the numbers are a game-scale South Rim to Phantom Ranch stand-in whose layer heights come
 * from the NPS figures already recorded in docs/grand-canyon/M0_FINDINGS.md (rim 6,860 ft, Plateau Point 3,740 ft, river 2,480 ft:
 * Plateau Point lies about 29 percent of the way up). M3 must re-verify every real figure against nps.gov.
 */

export interface ScenarioOptions {
  depth?: number;           // canyon depth in metres (default 130)
  heightScale?: number;     // plateau roughness (default 5: a mostly flat plateau; 17 = Whispering Valley's own rolling hills)
  ruggedness?: number;
  widthVariation?: number;
  withRoad?: boolean;       // a road on the west plateau (modifier-order test)
  withTrail?: boolean;      // a pinned trail down the walls
  withBridge?: boolean;     // a 'sampled' bridge on the canyon floor
}

export interface Scenario {
  park: any;
  restore: () => void;
  rimY: number;
  /** The pinned test trail nodes (if any). */
  trailNodes: { x: number; z: number; y: number }[];
  resetAll: () => void;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export async function buildScenario(opts: ScenarioOptions = {}): Promise<Scenario> {
  const { AVAILABLE_PARKS, setActivePark } = await import('../src/data/parks.ts');
  const T = await import('../src/terrain/riverTerrain.ts');
  const C = await import('../src/terrain/canyonTerrain.ts');
  const { clearRelief } = await import('../src/terrain/realRelief.ts');
  const { resetPinnedCache } = await import('../src/terrain/badlandsRelief.ts');
  const { resetRoadCache } = await import('../src/terrain/roadTerrain.ts');
  const resetAll = (): void => { resetPinnedCache(); resetRoadCache(); T.resetHeightGrid(); };

  const p: any = (AVAILABLE_PARKS as any[]).find(x => x.id === 'whispering-valley');
  const saved = {
    spawn: clone(p.spawn), terrain: clone(p.terrain), water: clone(p.water), trail: clone(p.trail),
    features: p.features === undefined ? undefined : clone(p.features), realTerrain: p.realTerrain === undefined ? undefined : clone(p.realTerrain),
  };
  const restore = (): void => {
    p.spawn = clone(saved.spawn); p.terrain = clone(saved.terrain); p.water = clone(saved.water); p.trail = clone(saved.trail);
    if (saved.features === undefined) delete p.features; else p.features = clone(saved.features);
    if (saved.realTerrain === undefined) delete p.realTerrain; else p.realTerrain = clone(saved.realTerrain);
    clearRelief(); resetAll();
  };

  const depth = opts.depth ?? 130;
  const rimY = 2.4;
  p.spawn = { x: -230, y: rimY, z: 14, yaw: 0 };
  p.terrain.heightScale = opts.heightScale ?? 5;
  p.terrain.mountain = { ...p.terrain.mountain, x: -160, z: -220 }; // out of the way of the canyon
  p.water = {
    ...p.water,
    refZ: 0,
    surfaceY: rimY - depth - 0.95,
    halfWidth: 6, bankWidth: 6, valleyWidth: 20, gradient: 0.0025,
    course: { baseX: 100 },
  };
  // layers (game scale). Fractions: inner gorge and Tonto platform reach about 0.28 of the depth (Plateau Point), then the Redwall cliff,
  // the Supai slope, and the Coconino / Kaibab cliffs up to the rim.
  const layers = (k: number) => [
    { name: 'Inner gorge', run: 26 * k, rise: 0.26, color: 0x5a4a52 },
    { name: 'Tonto platform', run: 60 * k, rise: 0.02, color: 0xb59a6a },
    { name: 'Redwall cliff', run: 28 * k, rise: 0.30, color: 0xb5603e },
    { name: 'Supai slope', run: 60 * k, rise: 0.20, color: 0x9c5a3c },
    { name: 'Coconino and Kaibab cliffs', run: 20 * k, rise: 0.22, color: 0xd9c9a3 },
  ];
  p.terrain.canyon = {
    depth, rimY, floorHalfWidth: 34,
    west: layers(1), east: layers(0.7),
    ruggedness: opts.ruggedness ?? 0.5, widthVariation: opts.widthVariation ?? 0.2,
    bankSlope: 0.9, bankReach: 14,
  };
  delete p.realTerrain;
  p.features = { ...(p.features ?? {}) };
  delete p.features.roads;
  p.trail = { ...p.trail };
  if (opts.withRoad) {
    // a straight service road on the west plateau (x about -205)
    p.features.roads = [{ id: 'test-road', name: 'Test road', kind: 'road', width: 6, nodes: [{ x: -205, z: -120 }, { x: -205, z: -40 }, { x: -205, z: 40 }, { x: -205, z: 120 }] }];
  }

  setActivePark(p.id);
  resetAll();
  const cfg = p.terrain.canyon;

  // bridge: a sampled bridge across the river on the canyon floor
  delete p.trail.bridge; delete p.trail.bridges;
  if (opts.withBridge) {
    const cz = 0;
    const cx = T.getRiverCenterX(cz);
    p.trail.bridge = { name: 'Test Bridge', centerZ: cz, westX: cx - 11, eastX: cx + 11, width: 3, deckY: T.getRiverWaterY(cz) + 1.9, placement: 'sampled' };
    resetAll();
  }

  // pinned trail: a contour-following traverse down the Supai slope (west wall) at a 5 percent grade
  const trailNodes: { x: number; z: number; y: number }[] = [];
  if (opts.withTrail) {
    const comp = C.canyonRimDistances(cfg);
    void comp;
    const grade = 0.05;
    const y0 = rimY - depth * 0.2 - 7; // starts in the upper Supai slope (that layer is about 26 m tall; 400 m at 5 percent descends 20 m)
    const z0 = -200;
    for (let z = z0; z <= 200; z += 8) {
      const y = y0 - grade * (z - z0);
      // find x on the west wall where the canyon surface equals y (bisection from the river outward)
      const cx = T.getRiverCenterX(z);
      let lo = cx - 34, hi = cx - 210; // lo at the floor edge (low), hi near the rim (high)
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        const s = C.canyonPointAt(cfg, mid, z).surfaceY;
        if (s < y) lo = mid; else hi = mid;
      }
      trailNodes.push({ x: Math.round(((lo + hi) / 2) * 100) / 100, z, y: Math.round(y * 100) / 100 });
    }
    p.trail.paths = [
      ...(p.trail.paths ?? []),
      { id: 'canyon-test-traverse', name: 'Test traverse', nodes: trailNodes, width: 1.6 },
    ];
    resetAll();
  }

  return { park: p, restore, rimY, trailNodes, resetAll };
}
