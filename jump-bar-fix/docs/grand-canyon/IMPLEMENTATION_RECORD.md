# Grand Canyon: implementation record (kept short; one entry per milestone)

## Decisions (30 Nov 2026, from Krishnan)
- Area: South Rim to Phantom Ranch, both trails (South Kaibab, Bright Angel) and both bridges (Black Bridge, Silver Bridge).
- Order: structures first (targeted refactoring), then the canyon terrain modifier, then the park data.
- Canyon depth: 130 m initially, a configurable value (real depth about 1,360 m; compression is a game-scale choice, to be said in the park note).
- Keep the existing heightfield (600 m, 360 segments) unless a measurement proves it inadequate.
- Preserve existing parks and all earlier grounding fixes; every milestone is validated on its own; browser testing is not available to the assistant.

## Validation vocabulary
- NUMERICAL = run headless (tsc, check:parks, check:grounding, scripted height/trail/line-of-sight tests, build).
- VISUAL = needs the game in a browser. Always listed as OUTSTANDING until Krishnan confirms it.

## M0: grounding audit (Task 42) - final corrected version
Delivered: `scripts/check-grounding.ts` and two baselines.
- `grounding-baseline.json`: the ORIGINAL M0 baseline, byte-identical, frozen (the script never writes it). 173 items.
- `grounding-contact-baseline.json`: 387 items (new, made with the structure-specific probes below).
Checks: (A) original ground-spread numbers; (B) contact of the really built scenery with the drawn ground at support points (house corners, tower legs, window jambs, panel ends, ladder foot/top, car wheels, summit deck ring, bridge ends and piers); (C) absolute elevations (spawn y, deck walking height, bridge ramp heights 0.95 / 1.05, walking height at BOTH bridge ends); (D) missing structures and missing support meshes; (E) NaN / Infinity / missing numbers. A missing baseline file fails the run. One Node process per park (about 7 s in all).
**Structure-specific probing (final fix).** Each house, panel, window, fire tower, ladder, car, entrance and cave is built ALONE (the builders are given a park whose features hold only that structure; roads and other park-wide scenery stay so the ground is unchanged), and whatever the park-wide scenery builds by itself is subtracted. A probe therefore sees only that structure's own meshes. Each bridge is already its own group; piers share one merged mesh, so they are told apart by vertex position (within 0.8 m of the pier).
Numerical validation done: tsc clean; check:parks 0 errors (2 existing warnings); vite build ok; audit PASSED against both baselines; original baseline byte-identical.
Fault injections caught (each removes ONE structure while its neighbours stay): one of five Arches windows (exactly that window reported, nothing else); one of seven Canyonlands cars (exactly that car); one of two Capitol Reef rock panels (exactly that panel); one bridge pier and one single pier column (reported as a contact REGRESSION, see limitation 3). Earlier injections still caught: missing baselines (either file), Task 36 jamb fix reverted, fire tower feet lifted, houses not built, NaN in park data.
Real findings (pre-existing, frozen in the baselines, not fixed): spawn.y differs from the drawn ground in Smokies (-0.39 m), Shenandoah (+1.09 m), Chiricahua (+0.42 m), Wind Cave (+0.41 m); the other legacy items are listed in M0_FINDINGS.md section 3. No floating or buried structure was found by the contact check in any park.

### Limitations (explicit)
1. VISUAL validation OUTSTANDING: nothing here was seen in a game. Contact uses axis-aligned bounding boxes of each mesh (a rotated part is approximated), ignores instanced meshes, and checks only the support points listed above, not every part of a structure.
2. Building a structure alone changes the random jitter of its rock blobs (rock windows share one random sequence in the real game), so window numbers can differ by a few tenths of a metre from the in-game build. Heights and layout are unaffected.
3. A removed pier or pier column is reported as a contact regression (its cross-beam stays within 0.8 m, so the bottom jumps from -0.6 m to about +4 m, i.e. "floating"), not as a "missing" support. It is only caught against the baseline or by the floating threshold, not by the missing-structure check.
4. The cave is checked for existence only (its mound is one large mesh). Structures not listed (pinnacles, cairns, talus, prairie dog mounds, railings, lookout hut, trail ribbons) are not audited.
5. Park-wide scenery that is not a listed structure is subtracted as "ambient" by exact mesh bounds; if a future builder makes its output depend on the structure under test, the ambient match could miss and the audit would need that builder isolated too.
6. Rebuilding the contact baseline is deliberate: `npm run check:grounding -- --write-contact-baseline --force` (refused while any problem is open). New parks (for example Grand Canyon) are reported as "not yet in the baseline" and must be added this way once reviewed.

## M1: structure placement system (Task 42) - delivered, awaiting merge and playtest
**Scope kept small (targeted refactoring):** a reusable placement module plus ONE adopter, bridges, behind an opt-in switch. No existing structure or park was changed.

### What was added
- `src/terrain/placement.ts` (new, pure arithmetic, every height from `heightAt` = the drawn surface):
  - `sampleFootprint` (rectangle grid or disc over the whole footprint), `supportPoints`.
  - `planPlacement(shape, mode)` with modes `ground-relative` (old behaviour), `absolute`, `level-lowest`, `level-highest`, `level-mean`, `conform` (least-squares plane with tilt). Returns, per support point, the underside height, gap, footing height needed and burial depth, plus warnings (footing taller than 12 m, burial deeper than 1.5 m).
  - `footingBoxes` (footing from below the ground up to the underside) and `detectGrounding` (reports floating, unsupported and buried supports).
  - `planBridge`: ramp heights at BOTH ends, an abutment under each end that reaches the lowest ground under its footprint (never thinner than the old 1.2 m), and pier columns spaced at most 5 m apart whose heights come from the bed under each column; a column the ground already carries is skipped; warns for a deck under the water, a ramp end more than 4 m from the deck, or ground above the deck.
- `TrailBridge` gets optional `placement: 'legacy' | 'sampled'` (default legacy), `westY`, `eastY` (`src/data/parkStructure.ts`).
- `src/terrain/riverTerrain.ts`: `heightAtExact` is now `heightAtExactCore` plus `applySampledBridgePads`. Legacy bridges keep the old early-return (0.92 / 1.05 floor) exactly. A `sampled` bridge gets a level approach pad at `westY / eastY` (default water level at the bridge + 1.8 / 1.85) blended into the ground over 3 m, so the flattening is local and never touches the river span between the pads.
- `src/entities/bridge.ts`: a sampled bridge takes ramp heights, abutments, piers (cross-beams only where a column is built) and the sign height from the plan; every other bridge uses the old constants (now named `LEGACY_RAMP_Y`, same values 0.95 / 1.05).
- `src/data/parkValidation.ts`: rejects unknown `placement`, `westY / eastY` on a legacy bridge, `sampled` without a river, a deck more than 4 m from an end height, a deck under the water.
- `scripts/check-placement.ts`, `scripts/placement-baseline.json`, `npm run check:placement`.

### Existing overrides: preserved, not replaced
Kept exactly as they were, with no replacement yet because none is needed until a canyon park uses them: the bridge approach floor (0.92 / 1.05) and ramp heights (0.95 / 1.05) for legacy bridges; the summit deck height (`mountain.height + 0.15`); per-jamb ground for rock windows (Task 36); per-leg ground for the fire tower (Task 24c); the cave mound (Task 24d); river rocks on the bed (Task 41). History (checked in M0): the bridge and deck overrides come from the first commit, so there is no earlier defect to learn from; the others are the "Add files via upload" commits of their tasks. The new code is not called by any of them.

### Numerical validation done (all on procedural terrain, run headless)
- `tsc` clean; `check:parks` 0 errors (2 existing warnings); `vite build` and the standalone bundle build; `check:grounding` PASSED against both frozen baselines (original byte-identical).
- `check:placement`: 37 of 37 checks.
  - REGRESSION: 28 fingerprints recorded from the pre-M1 code (heightAtExact on a 4 m grid and the drawn surface for all 13 parks, the Whispering Valley bridge mesh vertices, its walking heights) are identical.
  - UNIT: every mode on flat ground, a 30 degree slope and a 20 m cliff; footings reach the ground; the old centre-height placement is detected as floating on the downhill side; a 1 m lift and a buried structure are detected.
  - DEEP GORGE (Whispering Valley edited in memory to a 90 m gorge): the M0 blocker is reproduced (legacy approach ground forced to 0.92 m, 91 m above the water); with `sampled` the pads sit at water + 1.8 / 1.85, the largest step in walking height is 0.002 m, 1,468 points change inside the pads and 0 outside, the river bed under the span is unchanged, the built abutment corners reach the drawn ground, and the lowest vertex of every built pier column is exactly 0.6 m under its bed (4 columns in the water built, 4 on the high banks skipped).
  - VALIDATOR: five bad configurations rejected, the good one accepted.
- Fault injections caught (each restored afterwards): abutment ignoring the ground; sampled bridge falling back to the 0.92 pad; a changed legacy ramp constant (older-park regression); pad blend widened from 3 m to 6 m (flattening no longer local); pier heights from the wrong formula; missing baseline. One gap found and closed: the first version did not catch an abutment that ignores the ground, because pads are flat; a sloped-ground plan test was added.
- Speed: 361,000 `heightAtExact` calls take about 12 ms more on Whispering Valley (130 vs 118 ms) and within noise elsewhere; the check only loops over a park's bridges.

### Limitations (explicit)
1. VISUAL validation OUTSTANDING: no browser. Nothing about how a sampled bridge, its pads or the blend look has been seen.
2. Only bridges use the new system. Houses, rock windows, fire tower, ladders, cars, summit deck keep their existing fixes; `planPlacement`, `footingBoxes` and `detectGrounding` exist but are not wired into those builders (migrating them risks the baselines for no known defect; do it only when a defect or a canyon structure needs it).
3. Localised flattening exists only for bridge approach pads. `planPlacement` plans footings, it does not change the terrain; no general terrain-flattening tool was built.
4. The deck is one level between two ramps; arched, sagging or suspension decks (the real Black and Silver bridges) and trail tunnels are M3 content, not modelled.
5. The node checks use procedural terrain only. Real elevation (applied in the browser from fetched data via `setReliefForPark`) is NOT included, so the pad and blend have not been checked against real-relief ground. M2 must test the canyon modifier order with real relief.
6. A sampled bridge pad is a rectangle; a pad on a steep canyon wall will leave a 3 m blended step at its outer edge (the M2 canyon modifier and M3 park data must place bridge ends on level ledges).
7. Piers every 5 m or less: a 60 m span would build about 24 columns; fine for the game scale planned, untested at that size.
8. The grounding audit does not yet include a sampled bridge (no park uses one), so its contact baseline is unchanged by design.

## M2: canyon terrain modifier (Task 42) - delivered, awaiting merge and playtest
Details and measurements: `M2_FINDINGS.md`. Engine only: no park uses it yet (check:canyon asserts that).

### What was added
- `src/terrain/canyonTerrain.ts` (new): `terrain.canyon` (depth default 130 m, configurable; per-side rock layers `{run, rise, colour}`; floor, rim rounding and blend, wall swing, erosion, bank settings). Runs inside `proceduralBaseHeight` after hills + real relief + spawn clearing + coast, before roads and the river. Pinned trails are levelled in by `applyPinnedTrails`.
- `src/data/parks.ts`: `CanyonLayer`, `CanyonConfig`, `terrain.canyon?`.
- `src/terrain/riverTerrain.ts`: the canyon call; `heightAt` cache now follows real relief changes (stale-cache bug found in the investigation).
- `src/terrain/realRelief.ts`: relief version counter.
- `src/terrain/badlandsRelief.ts`: pinned-trail code moved unchanged into exported `applyPinnedTrails` (Badlands results identical); `isBareBadlands` also asks the canyon; `resetPinnedCache` (tests). `src/terrain/roadTerrain.ts`: `resetRoadCache` (tests).
- `src/data/parkValidation.ts`: canyon rules (depth range, floor wider than the river valley, layer rises add to 1, no layer steeper than 65 degrees, water level agrees with rim and depth, no mixing with badlands/crater/domes, water mode, all bridges `sampled`).
- `src/components/NatureWorld.tsx`: layer colours (opt-in) and the `?canyonDiag` diagnostic hooks; `src/terrain/canyonDiag.ts` (new).
- `scripts/check-canyon.ts` (`npm run check:canyon`), `scripts/canyon-scenario.ts` (in-memory test canyon), `scripts/diag-canyon.ts` (`npm run diag:canyon`), `docs/grand-canyon/m2-diagnostics/`.

### Numerical validation done
tsc clean; check:parks 0 errors (2 existing warnings); check:grounding PASSED (both frozen baselines); check:placement 37/37 (28 fingerprints: all 13 parks identical, exact and drawn); vite build and standalone bundle build; check:canyon 51/51: isolation, floor flat to 1e-14 m and exactly water + 0.95, river bed and banks, depth 130 m in 10 sections, platform ledge at 0.27 of the depth, slopes p99.9 70.8 / max 73.4 degrees, drawn-vs-exact p99.9 0.298 m / max 0.775 m, water independent of depth (90 / 130 / 180 m), real relief changes nothing more than 20 m under the rim, stale cache fixed, plateau 20 m past the rim and the spawn clearing exactly unchanged, road unaffected, pinned traverse (5 percent grade, ground = trail height within 0.006 m drawn, nothing changed beyond bankReach), sampled bridge on the floor (pads at water + 1.8 / 1.85, walking step 0.098 m, flattening local), vegetation and colour hooks, nine validator rejections, stress at maximum erosion (max error 1.146 m), terrain build 305 ms in Node.

### Limitations (explicit)
1. VISUAL validation OUTSTANDING: no browser. Unseen: wall and ledge look, layer colours, erosion, water in the gorge, the trail ledges, the diagnostic mode, shadows (probably none from the rim, see findings 3).
2. Real elevation is browser-only and only tested with a synthetic relief.
3. No climb or fall limit, no wall collision (finding 2). No true vertical or overhanging faces (about 75 degrees is the measured limit of the mesh). One canyon per park, following the river; north-south axis only (finding 1). Not combinable with badlands.
4. Layer numbers in the test scenario are a stand-in (proportions from the NPS figures in M0_FINDINGS.md); real values and all facts are M3 work from nps.gov.
5. The grounding audit does not include a canyon park (none exists); new parks must be added to its baseline once reviewed.

### M2 follow-up (validation fix, separate commit on top of the merged M2)
- `smin` (the rim's soft minimum) divided by `rimBlend`: a rimBlend of 0 gave 0 / 0 = NaN (a hole in the terrain). It now returns a plain minimum for a zero, negative or non-finite value. Behaviour for rimBlend above 0 and for a missing rimBlend (default 5) is unchanged.
- The validator now rejects NaN, Infinity, wrong types and out-of-range values for `rimBlend` (0 to 50; 0 is allowed), `rimRound` (0 to 20), `floorAboveWater` (0 to 5), `outerSlope` (above 0 to 4), `widthWavelength` (10 to 2000), `bankSlope` (above 0 to 3), `bankReach` (above 0 to 200), `rimY`, `bare` and every layer colour, besides the earlier checks on depth, floor width, layer run and rise, ruggedness, widthVariation and strataStrength.
- `check:canyon` grew from 51 to 125 checks (bug reproduced, smin unit tests, zero-rimBlend terrain with no NaN, difference to rimBlend 5 at most 1.25 m, validator accept and reject cases). The new tests fail against the unfixed code. All earlier checks and all fingerprints are unchanged.

## M3: Grand Canyon park data (Task 42) - delivered, awaiting merge and playtest
Details, sources, decisions and findings: `M3_NOTES.md`. Includes the two M2 follow-up corrections as separate commits (merged `smin` and numeric validation; per-layer `bare` Boolean validation, `check:canyon` 125 to 206 checks).
- New park `grand-canyon` (South Rim to Phantom Ranch), `style: 'suspension'` bridges, an exact faster pinned-trail lookup, grounding audit support for sampled / suspension bridges, `scripts/check-grand-canyon.ts` (`npm run check:grand-canyon`, 41 checks), contact baseline +54 items, `docs/grand-canyon/m3-diagnostics/layout-map.png`.
- VISUAL validation OUTSTANDING. Still open: climb limit, shadows, closed-or-open decision for the bridges and Phantom Ranch.

## Fix: negative first-frame dt after a park switch (branch `fix-negative-first-frame-dt`) - awaiting review
- Cause (browser-measured): a requestAnimationFrame callback receives the frame timestamp, the time the browser started that frame, not the time the callback executes. The world build is one long synchronous task. A frame stamped just before or during it runs only after it ends, so the first `animate` call (scheduled at the very end of the build, in the same instant `lastTime` is read) receives a timestamp that is older than `lastTime` while `performance.now()` inside the callback is later than `lastTime`. `now - lastTime` is negative (measured -1.4 to -18 s). `exp(-14 * dt)` then explodes `groundY`, the camera, sky dome and motes. The first app load (Smokies) is affected too. Per-park timeline, the identical timestamp seen by an unrelated heartbeat loop, a minimal no-game reproduction, and the checks for stale callbacks and duplicate worlds (none found) are in `PR_DESCRIPTION.md`.
- Limits of the evidence: all timing and park-switch results come from headless Chromium with software (SwiftShader) WebGL2 and throwaway instrumented copies, not from a real GPU browser or the deployed site. Its frame clock is synthetic and builds are slow there, so the size of the effect on a real device is unknown. A negative dt is invalid regardless. Nothing is player-verified.
- Change: `src/components/NatureWorld.tsx`, one logic line: `const dt = Math.max(0, Math.min(0.05, (now - lastTime) / 1000));` plus an explanatory comment. Nothing else changed.
- Evidence: see `PR_DESCRIPTION.md`. Browser results come from a software-rendered headless Chromium with a throwaway instrumented copy; no player-level visual check yet.

## Jump-to bar overflow (branch `fix-jump-bar-overflow`) - awaiting review
- Change: new `src/components/JumpBar.tsx` (scrolling bar, all landmarks kept, edge arrows only when needed, focus kept clear of the arrows); `src/components/HUD.tsx` uses it and lets the bottom row wrap. No gameplay, terrain or park-data change. Details and results in `PR_DESCRIPTION.md`.
- Evidence: numerical checks all pass (28 fingerprints identical). Browser: real game at 1280 px (all nine visible) and 480 px (scrolls), teleport and hotkey 9 working; mouse, touch and keyboard tested on the real component in a minimal page because the full game ran at about 1 fps in the software renderer. Nothing is player-verified.
- Existing limitation: Tab is captured by the game (mouse-look toggle), so it cannot move focus between HUD buttons.

## Finding (not fixed): trail ribbons are face-down and culled from above
- `src/entities/trailMesh.ts` builds each ribbon with indices `(p1, p2, p4)` and `(p2, p3, p4)` (unchanged since the first commit). For a path heading along +x this gives a face normal pointing DOWN, and the material (`MeshLambertMaterial`, no `side` set) is `FrontSide`.
- Browser measurements (headless Chromium, software WebGL2): in all 13 Grand Canyon trail meshes every triangle faces down except 12 to 24 per switchback mesh at hairpin folds; Smokies and Bryce Canyon show the same all-down pattern. In a near top-down render the ribbon is absent with the game's material and appears as full-width bands when the same geometry is drawn `DoubleSide` (Grand Canyon and Smokies, screenshots viewed). Control: a standard up-facing plane drawn `FrontSide` is visible and a down-facing one is culled in the same view.
- Placement is not the problem: ribbon vertices sit 0.03 to 0.04 m above the drawn terrain at all 61 sample points checked; centreline drawn-terrain height equals trail height in 96 to 98 percent of samples (max +0.35 to +0.53 m).
- Unknown: why this was not noticed in earlier play. Older parks may not rely on the ribbon to show a path. What the live deployed game shows has not been checked.
