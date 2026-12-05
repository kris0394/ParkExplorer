# Grand Canyon, Milestone 0: what the engine can and cannot do (29-30 Nov 2026)

Method: cloned the repo (tip a114a9a = merged Task 41), read riverTerrain.ts, badlandsRelief.ts, bridge.ts, waterShader.ts, and probed the real height functions with a Node script (nothing in the game was changed). Never seen in a browser.

## 1. Correction to the working assumption
A deep canyon is NOT blocked by Three.js, and not even by the heightfield. Probe: Whispering Valley with water.surfaceY = -90, halfWidth 6, bankWidth 8, valleyWidth 80 (no code change) gave a 90 m deep gorge, walls 55 to 66 degrees, and the drawn mesh matched the exact formula within 0.1 m on the walls (0.7 m at the river edge). The mesh is 600 m / 360 segments = 1.67 m per square, enough for walls up to about 70 degrees. True vertical faces or overhangs would need sub-metre squares or a separate mesh: not needed for a first Grand Canyon (steps 2 to 5 of your list are not justified yet, and nothing here proves a global resolution increase is needed).

## 2. The real blockers found
1. **Bridge override (blocks Black Bridge and Silver Bridge).** `heightAtExact` returns `Math.max(0.92, waterY + 1.8)` (west) and `Math.max(1.05, waterY + 1.85)` (east) for the approach patches, BEFORE any other terrain step. With the water 90 m down, that max() forces the ground back up to 0.92 m: a rim-height pillar inside the canyon. `bridge.ts` also hard-codes the ramp heights 0.95 and 1.05, and piers are sized from `heightAt`. Both date from the first commit (1b936ba) and exist for the Whispering Valley brook bridge. This is the main structural blocker.
2. **River shape is one symmetric S-curve** (smoothstep from bank to `valleyWidth`) with a fixed 2.4 m parabolic bed. No terraces, no ledges, no asymmetric rim, no inner gorge, no separate floor width. Good enough for a V-gorge, not for the Grand Canyon's stepped walls.
3. **Modifier order.** Today: base hills/relief -> roads -> river branch. Roads level before the river carve; the bridge early-return skips everything after it. A canyon modifier must run after the base relief and BEFORE roads/trails/spawn levelling, and must be skipped only inside explicitly flattened footprints.
4. **Water mesh** (`waterShader.ts`) follows `getRiverCenterX` and `getRiverWaterY` with a fixed width, z from -280 to 280. It works at depth. It does not know a canyon floor, so width and level changes need the canyon data (Milestone 2).
5. **No fall or climb limit.** Player follows `heightAt` with a 0.2 s ease; steep walls are walkable (only stamina cost from `exertion.ts`). Trails down walls must be pinned switchbacks (the Bryce technique).

## 3. Existing grounding fixes that must be preserved (mandatory regression set)
Each is now captured in `scripts/grounding-baseline.json` (173 items):
- Fire tower legs (Wind Cave, Task 24c): ground spread under it 6.41 m, handled by per-leg ground.
- Rock windows (Task 36): jambs on slopes, e.g. Capitol Reef window0 spread 10.33 m, Arches window1 5.65 m, Canyonlands 2.12 m, Badlands 1.56 m.
- Log ladder (Badlands): spread 2.13 m. Natural entrance (Wind Cave) 0.73 m.
- Rock panels (Capitol Reef): 0.81 and 1.95 m.
- Whispering Valley bridge: ground under the span varies 4.36 m; deck 0.20 m above the highest point.
- Summit decks: every park's deck against the lowest ground under its rim (Bryce deck, Task 37 fix).
- Pre-existing, not new: Whispering Valley landmark "switchback" is 5.56 m off the ground (check:parks also warns); a few landmarks 0.8 to 1.0 m off (Arches south-window, Canyonlands upheaval-first, Theodore Roosevelt bison-grassland), which the player eases to in about 0.2 s.
- Cave mound (Task 24d) and river rocks (Task 41) are not in the audit yet; they are tested by their own scripts and must be re-run in Milestone 1.
Git history: the bridge and summit-deck overrides come from the first commit, so there is no earlier defect to learn from; the per-jamb, per-leg and cave-mound fixes are in the "Add files via upload" commits of Tasks 24c, 36 and 24d.

## 4. Proposed milestones (nothing starts until you say so)
- **M1 Structure placement system** (`src/terrain/placement.ts`): footprint sampling on the drawn surface, level-platform / conforming / pillar-foundation modes, bridge deck + abutments computed per end and pier from the real ground. Old overrides stay in force until the new code reproduces the baseline for the 13 parks; then the bridge override gets a canyon-safe replacement (opt-in per bridge, so Whispering Valley cannot change).
- **M2 Canyon terrain modifier** (`terrain.canyon`, new `canyonTerrain.ts`): rim, floor, inner gorge, terraces by rock layer, asymmetric walls, ruggedness, ledges, vegetation exclusion, localised flattening; independent river bed depth; diagnostics overlay (wireframe, cross-sections, rim/floor/water, drawn vs exact vs player height, triangle count). Test from rim, floor, bank and the air. Measure frame cost before touching resolution.
- **M3 Grand Canyon park data** from nps.gov (below), cliff-edge warning wording from NPS pages, animals, 9 landmarks.

## 5. NPS facts collected for sizing (nps.gov; to be re-verified in M3)
- Bright Angel Trail: rim to river 4,460 ft (1,360 m) over 7.8 mi; rim 6,860 ft (2,093 m); river rest house and Bright Angel Campground 2,480 ft (756 m); Phantom Ranch 2,546 ft (776 m); Havasupai Gardens 4.8 mi below the rim; Plateau Point 3,740 ft (1,140 m); Silver Bridge crosses the river; Bright Angel Creek joins the river at the campground delta.
- South Kaibab: trailhead 7,260 ft (2,213 m); Cedar Ridge, Skeleton Point (first river view), the Tipoff, a tunnel and the Black Bridge (built 1921) to Bright Angel Campground; River Trail joins the two bridges (1.7 mi).
- Sources disagree slightly (rim 6,840 vs 6,860 ft; older archived pages give South Kaibab 4,860 ft change vs 4,700 ft on the current page): M3 will pick the current nps.gov page.
- Scale: the real depth is about 1,360 m but the game world is 600 m wide, so the canyon must be compressed vertically (suggest about 120 to 150 m, a game-scale choice, said so in the park note).

## 6. Decisions needed from you (defaults in bold)
1. Area: **South Rim to Phantom Ranch (South Kaibab + Bright Angel, both bridges)** or a rim-only overlook area?
2. Start with **M1 (structures) then M2 (canyon)**, or canyon first?
3. Vertical scale **about 130 m rim to river**.
