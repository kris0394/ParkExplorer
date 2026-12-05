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

## M1: structure placement system - not started
## M2: canyon terrain modifier - not started
## M3: Grand Canyon park data from nps.gov - not started
