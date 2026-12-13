# Fix: "Jump to" landmark bar clipped on narrower screens

## Problem
At 1280 px the ninth landmark button (Phantom Ranch) was cut off. The bar had no width limit, so on any narrower screen the last markers were unreachable.

## Change (2 files, no engine, terrain or park-data changes)
- `src/components/JumpBar.tsx` (new): the bar as its own component. Same buttons, labels, number badges (1 to 9), tooltips, amber summit styling and click action (`onTeleport`) as before. Nothing is removed and there is no item limit. If the markers do not fit the row scrolls sideways; a small arrow over a faded edge appears only on the side that still has hidden markers; a marker that takes keyboard focus is scrolled clear of the arrows.
- `src/components/HUD.tsx`: the old inline bar is replaced by `<JumpBar>`; the bottom row may now wrap (`flex-wrap`), so when the bar cannot fit beside the stamina/hydration gauges it moves to its own full-width row; the gauge block keeps its size (`shrink-0`). Unused import removed. Number hotkeys and teleport logic (in `NatureWorld.tsx`) are untouched.

## Results
Numerical (Node): `tsc` clean; `check:parks` 0 errors; `check:grounding` no change; `check:placement` 37/37 (28 older-park fingerprints identical); `check:canyon` 206/206; `check:grand-canyon` 41/41; `vite build` OK. All exit 0; no baseline touched.

Browser (headless Chromium, software WebGL2, about 1 frame per second with the full game):
- Real game, Grand Canyon, screenshots viewed: at 1280 px all nine markers including Phantom Ranch are fully visible on their own row, no arrows; at 480 px the bar scrolls with a faded edge and an arrow. Clicking a marker moved the player to that landmark's coordinates; hotkey 9 still works.
- The scroll gestures were tested on the real `JumpBar` component (real Grand Canyon landmark data and real styles) in a minimal page, because the full game ran too slowly for gestures: arrow buttons scroll to both ends; a finger drag scrolls both ways; a tap activates a marker; all nine markers scroll into view and stay clear of the arrows when focused; Enter and Space activate a focused marker.

## Not verified / limitations
- No player-level verification on a real device, real GPU, real touch screen or screen reader.
- The game's global key handler calls `preventDefault()` on Tab (it toggles mouse look), so Tab cannot move focus between HUD buttons in the real game. This is existing behaviour, unchanged; keyboard users have the 1 to 9 hotkeys. The keyboard behaviour above applies once a marker has focus (mouse click, or assistive technology).
- The top HUD row also clips at about 480 px; not touched.

## Found while verifying the Grand Canyon (NOT part of this PR)
In the test browser the trail ribbons are not drawn when seen from above, in Grand Canyon and also in Smokies and Bryce Canyon. Details are in `docs/grand-canyon/IMPLEMENTATION_RECORD.md`. Nothing about it is changed here.
