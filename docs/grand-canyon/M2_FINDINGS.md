# Task 42, M2: canyon terrain modifier - investigation and findings

All numbers are NUMERICAL (headless Node, procedural terrain, an in-memory test canyon on Whispering Valley that is NOT Grand Canyon data). Nothing here was seen in a browser.

## 1. The modifier order, with real elevation data (the first thing investigated)

Order of height calculation for any park (`riverTerrain.ts`):

1. `proceduralBaseHeight`: rolling hills (`rollingHills`, which is where real elevation relief enters) + three micro-topography noises
   -> badlands branch OR mountain cone -> spawn clearing (42 m) -> coast
   -> **M2: canyon cut, then pinned trails (new, opt-in)**
2. `heightAtExactCore`: roads (they read step 1) -> river channel / dry wash (and the legacy bridge approach early return)
3. `heightAtExact` adds the sampled bridge pads (M1)
4. `heightAt` (what is drawn and stood on) = the 360 x 360 mesh triangles built from `heightAtExact`

How real relief behaves (read from `realRelief.ts`, `terrainBuild.ts`, `scripts/fetch-terrain.ts`, `terrainData.ts`, `App.tsx`):
- It is fetched in the browser (`loadRelief`) and applied with `setReliefForPark` BEFORE the world is built (App waits). Until then every height is plain procedural.
- It is detrended (features wider than `detrendSigmaM`, 120 m in all four parks that use it, are removed), scaled DOWN, never up, to the standard deviation of the procedural hills, then blended in with weight `mix x trailMask x edgeMask` (nothing within 14 m of a trail, full effect 34 m away; faded over the last 40 m of the 1 km window). It replaces `proceduralHills` only.
- **Conclusion: real relief can never carry canyon depth.** A canyon hundreds of metres wide is removed by the detrend, and what is left is a few metres of roughness. It only roughens the plateau and the rim. The canyon is therefore defined by `canyonTerrain.ts` alone and placed AFTER the hills/relief (so the rim keeps real roughness) and BEFORE roads and the river (so roads read the finished ground and the river carve sees a floor already at its valley height).
- Measured with a synthetic relief 3 times stronger than a real one (+-8 m): 0 of 3,843 points more than 20 m below the rim changed; the plateau changed by up to 5.95 m and the rim zone by up to 4.63 m, as intended.
- Consequence for M3: the landing-page text for a park with real relief says the terrain is "shown at N% of its real height" (N = scale = min(1, target / real rms)). For a Grand Canyon window that number would be tiny and misleading next to a 130 m canyon. M3 must either not give the park `realTerrain` or change that sentence. Not changed in M2.

### A latent bug found and fixed: stale drawn-ground cache
`heightAt` caches the drawn ground per park object and did not notice when real relief was applied or cleared afterwards. Reproduced (Chiricahua, synthetic relief): drawn heights 3.56 / 1.26 / 6.14 after relief against 3.76 / 0.58 / 4.74 for a fresh grid (up to 1.4 m wrong). In the normal flow relief is applied before anything calls `heightAt`, so it did not show; a Grand Canyon park with real relief would be exposed to it. Fix: `realRelief.ts` keeps a version counter; `heightAt` rebuilds its cache when the version changes. Values for every older park are unchanged (fingerprints identical).

Other caches checked: the road cache is keyed by park and relief presence (fine); the pinned-trail cache is keyed by park id and does not depend on relief (fine). Test-only reset hooks `resetPinnedCache` and `resetRoadCache` were added for the in-memory scenarios.

## 2. What the canyon is

- Follows the river's centre line (`water.course`), measuring distance across exactly as the river does, so the river always runs along the floor.
- Cross-section from the floor outward: flat floor (`floorHalfWidth`), then layers `{run, rise, colour}` per side (west of the river / east of it). Flat ledges are layers with a large run and a tiny rise, cliffs the reverse. Corners are rounded (`rimRound`). Beyond the rim the surface keeps rising (`outerSlope`) so it never cuts the plateau.
- The finished ground is a soft minimum of the plateau and the canyon surface (`rimBlend`), so the rim follows the plateau's own hills.
- Walls swing in and out along the river (`widthVariation`); erosion flutes only steep faces; floors and ledges stay smooth; the floor is exactly `water + floorAboveWater` (default 0.95, the height of the river's own valley floor), so there is no seam with the river carve.
- **Water is independent of depth.** `water.surfaceY`, `halfWidth`, bed depth (2.4 m) are untouched by the canyon. The canyon never reads depth to place water; instead the validator requires `surfaceY + floorAboveWater + depth = rimY` (within 2 m) and names the number to use. Measured: depths 90, 130 and 180 give identical channel width, bed depth and floor level.
- Pinned trails (nodes with `y`) are levelled into the walls with the existing Bryce / Badlands bank code, moved unchanged into `applyPinnedTrails` and reused.
- Vegetation: layers steeper than about 20 degrees (or flagged) are bare rock (`isBareBadlands` now also asks the canyon); the floor, the plateau and gentle ledges can carry plants. Layer colours are painted in `NatureWorld.tsx`.
- Not combinable with `badlands`, `crater`, `domes` (validator). Every bridge must be `sampled` (validator).

## 3. Is the existing heightfield adequate? (measured, so it is kept)

Test canyon: 130 m deep, cliffs up to 63 degrees on average, erosion at 0.5.
- Slopes over the canyon: p50 12.2, p95 61.5, p99 66.8, p99.9 70.8, max 73.4 degrees.
- Drawn mesh versus exact formula over 331,425 points: p99.9 error 0.298 m, max 0.775 m. By slope band the worst error was 0.69 m (under 30 deg), 0.78 m (45-55), 0.74 (55-60), 0.55 (60-65), 0.47 (65-70), 0.27 (70-75); the error does not grow with steepness up to 75 degrees.
- Stress (rolling 17 m plateau hills, ruggedness 1.0, width swing 0.5): p99.9 slope 77.5, max 79.7 degrees; error p99.9 0.526 m, max 1.146 m.
- Mesh unchanged: 360 x 360 segments, 259,200 triangles. Building all 361,201 height points: 71 ms without the canyon, 305 ms with canyon plus a 51-node pinned trail (Node; the browser adds colour painting).
- Verdict: the existing 600 m / 360 segment heightfield is adequate for walls up to about 75 degrees at under 1 m error. Raising the resolution is NOT justified by these measurements. True vertical or overhanging faces would need a different representation; none is attempted. The validator rejects any layer steeper than 65 degrees on average (erosion adds up to about 10 degrees).

## 4. Findings that need a decision before or in M3 (not changed in M2)

1. **Orientation.** The engine's river is a function x(z): it runs north-south, so the canyon does too, and trails cross it east-west. The real river at Phantom Ranch runs roughly west-east with the trails arriving from the south. Rotating rivers would touch the water mesh, bridges, trees, grass, rocks and the river functions. Recommended: accept the turned game layout and say so in the park note (as earlier parks did); say if you want the rotation work instead.
2. **No climb or fall limit.** The player can walk up any slope: steep walking only drains stamina (`steepWalkDrain` caps at grade 0.7, 12 stamina per second) and there is no wall collision and no fall. A 130 m cliff can be climbed slowly. Options: an opt-in maximum walkable grade for canyon parks (push-back), or leave it. This is gameplay, not terrain, so it was not built.
3. **Sun shadows.** The sun's shadow camera covers +-65 m with a far plane of 280 m around the player. With a 130 m deep canyon the rim probably casts no shadow on the floor. Visual, unverified; to be judged in the browser first.
4. Cliff-edge warning engine exists (`rules.cliffEdge`); canyon text and tuning come from NPS pages in M3.
5. Bridge pads on a canyon wall leave a 3 m step; M3 must put bridge ends on the floor or a ledge (a sampled bridge on the floor is tested here).

## 5. In-game diagnostic mode (UNVERIFIED in a browser)
Add `?canyonDiag=1` to the page address (or `?canyonDiag=wire` for wireframe) in a park that has `terrain.canyon`: slope heat-map (green under 30 degrees, yellow under 45, orange under 60, red above, blue at the water) and a readout (fps, triangle count, position, drawn / exact / walkable height, slope, depth below rim, water, distance to the nearest trail). Off by default; no other park is affected. `npm run diag:canyon` writes a top-down slope map, cross-sections and a report to `docs/grand-canyon/m2-diagnostics/` from height data (not from the game's renderer).
