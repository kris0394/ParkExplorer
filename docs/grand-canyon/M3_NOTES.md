# Task 42, M3: Grand Canyon park data (South Rim to Phantom Ranch)

NUMERICAL validation only. Never seen in a browser. Real elevation is not used (see section 4).

## 1. What was built
- Park `grand-canyon` (`GRAND_CANYON` in `src/data/parks.ts`, registered after Bryce Canyon, `npsParkCode: grca`). The first park that uses `terrain.canyon` (M2), sampled bridges (M1) and the new `suspension` bridge style.
- Canyon: 130 m deep. West wall layers (floor outward): inner gorge, Tonto Platform, Redwall limestone cliff, Supai slope, Coconino and Kaibab cliffs. East wall the same bands, steeper and shorter. Layer heights follow the NPS elevation changes (below).
- 13 trail paths: Rim Trail; Bright Angel Trail (upper, platform, lower); South Kaibab Trail (upper, platform, lower); Tonto Trail; Plateau Point Trail; River Trail; two bridge approaches; the Phantom Ranch path. Four paths are pinned switchbacks (about 830 m, 350 m, 830 m, 350 m at an 11 percent grade) cut into the west wall; the rest ride the ground.
- Silver Bridge (z -40) and Black Bridge (z +40): `placement: 'sampled'`, `style: 'suspension'` (towers, two main cables and hangers, no piers). Five stone-style cabins and a canteen at Phantom Ranch on the east floor (game shapes).
- Yaki Point: the park's "summit", a railed deck at the South Kaibab trailhead. No telescope (no NPS page mentions one).
- 9 landmarks (keys 1-9): Bright Angel Trailhead (spawn), Yaki Point / South Kaibab Trailhead, Cedar Ridge, Skeleton Point, the Tipoff, Havasupai Gardens, Plateau Point, Black Bridge, Phantom Ranch.
- 11 animals of 5 species: mule deer (3) and elk (3) and a coyote on the rim plateau, bighorn sheep (3) and a mountain lion on the east platform (binocular sightings across the canyon). NPS 100 ft (30.5 m) distance for deer, elk, bighorn and lions; 23 m for the coyote (the NPS page used lists no coyote distance).
- Cliff-edge warning (`rules.cliffEdge`, off-trail only, reach 10, minDrop 5) with wording from the NPS Safety page and the NPS six-foot figure. No barrier at natural edges.
- 19 journal facts, each with an nps.gov source.

## 2. Sources (nps.gov, read 6 Dec 2026)
- Bright Angel Trail page (updated 26 Oct 2026): Havasupai Gardens 4.5 mi / 3,040 ft; Plateau Point 12 mi round trip / 3,080 ft; mules (give way, 50 ft); trail status; water status (6 Sep 2026); Havasupai history.
- South Kaibab Trail page (updated 26 Oct 2026): Cedar Ridge 3 mi / 1,120 ft, Skeleton Point 6 mi / 2,040 ft, Tipoff 9 mi / 3,280 ft, Phantom Ranch 15 mi / 4,700 ft round trip or change; ridgeline; no water; no public parking; shuttle.
- Backcountry trail distances (Bright Angel 4,460 ft / 7.8 mi; River Trail 1.7 mi); Safety page (100 ft wildlife, rim safety, 7,000 ft South Rim); NPS news release (six feet from the edge); Mammals, Elk, Mule Deer, Mountain Lion pages; Mary Colter's Phantom Ranch page; NPS Park Science article on the trail corridor (Black Bridge).
- Fractions of the depth above the river from those numbers: Cedar Ridge 0.76, Skeleton Point 0.57, Tipoff 0.30, Havasupai Gardens 0.32, Plateau Point 0.31. The game's Tonto Platform is at 0.29 to 0.31. `check:grand-canyon` asserts each within 0.045.
- Disagreement kept visible: the Black Bridge date (an older NPS trail sheet says 1921, an NPS science article says nearing completion in 1928). Not decided; both are stated.

## 3. Decisions taken on the four open questions from M2 (no answer had been given; recommended defaults used; all reversible)
1. Orientation: the canyon is turned a quarter turn (river runs north to south, flowing north; South Rim on the west, Phantom Ranch on the east). Stated in the design note. Rotating the river code was not attempted.
2. Climb limit: none added. The player can still climb cliffs (stamina cost only). Still open.
3. Shadows: unchanged. The sun shadow camera probably does not reach the rim from the floor. Still open, judge in the browser.
4. Real relief: the park has no `realTerrain`, so the landing-page "shown at N% of its real height" sentence never appears.
5. Closures: the NPS said on 26 Oct 2026 that both bridges and all of Phantom Ranch were closed after flash flooding on 29 Aug (no reopening date). The park shows them anyway and says so in the design note, the Black Bridge and Phantom Ranch landmarks and a journal fact. Decision for you: show them open (current), or add a closed zone.

## 4. Engine changes made for this park (all opt-in; every older park unchanged)
- `style: 'suspension'` bridges (`bridge.ts`, `parkStructure.ts`): towers, cables, hangers; no piers. A bridge with no piers no longer crashes the pier merge.
- Faster pinned-trail lookup (`badlandsRelief.ts`): groups of 8 segments with bounding boxes. The answer is identical (all 28 older-park fingerprints unchanged); needed because these trails have about 300 nodes.
- `check-grounding.ts` understands sampled and suspension bridges (the old checks assumed hard-coded ramp heights and piers). Older-park items unchanged. The Grand Canyon was added to the contact baseline (54 items, nothing else changed); the frozen original baseline is untouched.

## 5. What the new checks found and how it was solved (so the next canyon park need not repeat it)
- Switchbacks stacked on walls steeper than about 45 degrees make near-vertical risers: the pinned-trail bank code builds a ledge about 3.6 m wide per leg, so two legs closer than `height difference / bankSlope + 3.6 m` fight. Solution: gentler west walls where the trails run (layer slopes 0.65 to 1.0), `bankSlope` 1.5, and fewer, longer legs (110 to 190 m). Hairpin tips on the cliff layers still leave short steep cells (drawn ground up to about 3.8 m from the exact formula at a few isolated cells; 99.9th percentile 0.8 m).
- The platform is only 51 m wide, so animals cannot be 30 m from both the Tonto Trail and the inner-gorge legs; the bighorn sheep and the lion sit on the east platform and are binocular sightings.
- Elk that are visible only from a trail below the rim edge are hidden by the lip: they stand on the plateau within sight of the rim trail.

## 6. Numerical validation (all pass)
tsc; check:parks 0 errors; check:grounding (frozen and contact baselines, no change); check:placement 37/37 (28 fingerprints, all 13 older parks identical); check:canyon 206/206 (isolation now allows only the Grand Canyon); check:grand-canyon 41/41; vite build and standalone bundle; headless build of trail meshes, bridges, deck, rocks, features, forest floor, trees and wildlife without errors.

## 7. Outstanding (not verified, no browser)
Wall, ledge and layer-colour look; switchback look and feel; suspension bridge model; Phantom Ranch cabins; ground and tree look (the known lawn look, Task 27); river colour in the gorge; shadows; frame rate and load time (terrain build 0.5 s in Node with 13 trails; the browser also paints colours); finding the animals; the cliff warning at the right moment; whether the trails are walkable on the cliff bands; the `?canyonDiag=1` mode.

## 8. Not modelled
Mules, the tunnel before the Black Bridge, North Kaibab Trail, Bright Angel Creek, Bright Angel Campground, the Havasupai Gardens campground, the rest houses and their water, Boat Beach, condors and squirrels, flash floods, heat, the shuttle, Kolb Studio and the Village. The real trailheads are 3 miles apart and the real descent is 4,460 ft: both compressed.
