/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * TASK 42 (M2): opt-in canyon diagnostic mode. Switched on only by adding ?canyonDiag=1 (slope heat-map) or ?canyonDiag=wire (heat-map and
 * wireframe) to the page address, and only in a park that has terrain.canyon. Normal play never touches this file's code paths.
 * NOT YET SEEN IN A BROWSER (the assistant that wrote it has no browser): the colours and the readout are unverified visually.
 */

/** 'off', 'heat' or 'wire'. */
export function canyonDiagMode(hasCanyon: boolean): 'off' | 'heat' | 'wire' {
  if (!hasCanyon || typeof window === 'undefined') return 'off';
  const v = new URLSearchParams(window.location.search).get('canyonDiag');
  if (v === 'wire') return 'wire';
  return v ? 'heat' : 'off';
}

/**
 * Slope heat-map colour (hex) for a surface whose normal has vertical part `ny` (1 = flat), at height y with the water at waterY.
 * green under 30 degrees (easy), yellow to 45 (steep), orange to 60 (very steep), red above 60 (cliff), blue at or below the water.
 */
export function canyonDiagColor(ny: number, y: number, waterY: number): number {
  if (y <= waterY + 0.05) return 0x2d6cdf;
  const slopeDeg = (Math.acos(Math.max(0, Math.min(1, ny))) * 180) / Math.PI;
  if (slopeDeg < 30) return 0x3fae49;
  if (slopeDeg < 45) return 0xe6d12e;
  if (slopeDeg < 60) return 0xf08a24;
  return 0xd8332a;
}

export interface CanyonDiagReading {
  fps: number;
  triangles: number;
  x: number;
  z: number;
  drawnY: number;
  exactY: number;
  walkY: number;
  slopeDeg: number;
  belowRim: number;
  waterY: number;
  nearTrailM: number;
}

/** A small text panel in the corner of the page. Returns an object with update() and dispose(). */
export function createCanyonDiagOverlay(): { update: (r: CanyonDiagReading) => void; dispose: () => void } {
  const el = document.createElement('pre');
  el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;margin:0;padding:6px 8px;background:rgba(0,0,0,0.7);color:#cfe8cf;font:11px/1.35 monospace;border-radius:6px;pointer-events:none;white-space:pre';
  document.body.appendChild(el);
  return {
    update: r => {
      el.textContent =
        `CANYON DIAGNOSTIC\n` +
        `fps ${r.fps.toFixed(0)}   triangles ${r.triangles.toLocaleString()}\n` +
        `pos  x ${r.x.toFixed(1)}  z ${r.z.toFixed(1)}\n` +
        `drawn ${r.drawnY.toFixed(2)}  exact ${r.exactY.toFixed(2)}  diff ${(r.drawnY - r.exactY).toFixed(2)}\n` +
        `walk ${r.walkY.toFixed(2)}   water ${r.waterY.toFixed(2)}\n` +
        `slope ${r.slopeDeg.toFixed(0)} deg   below rim ${r.belowRim.toFixed(0)} m\n` +
        `nearest trail ${Number.isFinite(r.nearTrailM) ? r.nearTrailM.toFixed(1) + ' m' : 'n/a'}\n` +
        `colours: green <30, yellow <45, orange <60, red cliff, blue water`;
    },
    dispose: () => el.remove(),
  };
}
