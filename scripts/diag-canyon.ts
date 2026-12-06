/**
 * Task 42 (M2): canyon diagnostic report. Builds the in-memory test canyon (scripts/canyon-scenario.ts) and writes, to docs/grand-canyon/m2-diagnostics/:
 *   slope-map.png      top-down slope heat-map (same colours as the in-game ?canyonDiag=1 mode), trail traverse and river drawn on it
 *   cross-sections.svg  three cross-sections (exact ground, drawn ground, canyon surface, water level, trail)
 *   report.txt          numbers
 * Made from height data, NOT from the game's renderer: it is not visual validation of the game. Run: npm run diag:canyon
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const ctxStub: any = new Proxy(function () {}, { get: (_t, k) => (k === 'canvas' ? {} : ctxStub), apply: () => ctxStub, set: () => true });
(globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub, style: {} }) };
const T = await import('../src/terrain/riverTerrain.ts');
const C = await import('../src/terrain/canyonTerrain.ts');
const D = await import('../src/terrain/canyonDiag.ts');
const { buildScenario } = await import('./canyon-scenario.ts');

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'grand-canyon', 'm2-diagnostics');
fs.mkdirSync(OUT, { recursive: true });
const sc = await buildScenario({ withTrail: true, withBridge: true });
const cfg = sc.park.terrain.canyon;
const lines: string[] = [];

// slope map, 1 pixel = 1 m, 600 x 600
{
  const N = 600, png = new PNG({ width: N, height: N });
  for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
    const x = -300 + px + 0.5, z = -300 + py + 0.5;
    const h = T.heightAtExact(x, z);
    const gx = (T.heightAtExact(x + 0.5, z) - T.heightAtExact(x - 0.5, z)), gz = (T.heightAtExact(x, z + 0.5) - T.heightAtExact(x, z - 0.5));
    const ny = 1 / Math.sqrt(1 + gx * gx + gz * gz);
    let hex = D.canyonDiagColor(ny, h, T.getRiverWaterY(z));
    // shade by height so the canyon reads as a bowl
    const shade = 0.55 + 0.45 * Math.max(0, Math.min(1, (h - (sc.rimY - cfg.depth)) / cfg.depth));
    const r = Math.round(((hex >> 16) & 255) * shade), g = Math.round(((hex >> 8) & 255) * shade), b = Math.round((hex & 255) * shade);
    const i = (py * N + px) * 4; png.data[i] = r; png.data[i + 1] = g; png.data[i + 2] = b; png.data[i + 3] = 255;
  }
  const dot = (x: number, z: number, rgb: [number, number, number]): void => { const px = Math.round(x + 300), py = Math.round(z + 300); for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const X = px + dx, Y = py + dy; if (X < 0 || Y < 0 || X >= N || Y >= N) continue; const i = (Y * N + X) * 4; png.data[i] = rgb[0]; png.data[i + 1] = rgb[1]; png.data[i + 2] = rgb[2]; } };
  for (const n of sc.trailNodes) dot(n.x, n.z, [255, 255, 255]);
  for (let z = -300; z <= 300; z += 1) dot(T.getRiverCenterX(z), z, [255, 255, 255]);
  dot(sc.park.spawn.x, sc.park.spawn.z, [255, 0, 255]);
  fs.writeFileSync(path.join(OUT, 'slope-map.png'), PNG.sync.write(png));
}

// cross sections
{
  const zs = [-150, 0, 150];
  const W = 1000, H = 220 * zs.length + 40;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="monospace" font-size="11"><rect width="${W}" height="${H}" fill="#fff"/>`;
  zs.forEach((z, k) => {
    const y0 = 30 + k * 220, top = 10 + k * 220;
    const cx = T.getRiverCenterX(z);
    const xs: number[] = []; for (let x = cx - 260; x <= cx + 210; x += 1) xs.push(x);
    const ymin = sc.rimY - cfg.depth - 6, ymax = sc.rimY + 8;
    const X = (x: number): number => 20 + ((x - (cx - 260)) / 470) * (W - 40);
    const Y = (y: number): number => y0 + 180 - ((y - ymin) / (ymax - ymin)) * 170;
    const path = (f: (x: number) => number, colour: string, w: number): string => `<polyline fill="none" stroke="${colour}" stroke-width="${w}" points="${xs.map(x => `${X(x).toFixed(1)},${Y(f(x)).toFixed(1)}`).join(' ')}"/>`;
    svg += `<text x="20" y="${top + 8}">z = ${z}   (river centre x ${cx.toFixed(0)}; west left, east right)  blue = water, black = exact ground, orange = drawn mesh, grey = canyon surface</text>`;
    svg += path(x => C.canyonPointAt(cfg, x, z).surfaceY, '#aaa', 1);
    svg += path(x => T.heightAtExact(x, z), '#000', 1.2);
    svg += path(x => T.heightAt(x, z), '#e87d1e', 0.8);
    svg += `<line x1="20" x2="${W - 20}" y1="${Y(T.getRiverWaterY(z)).toFixed(1)}" y2="${Y(T.getRiverWaterY(z)).toFixed(1)}" stroke="#2d6cdf" stroke-dasharray="4 3"/>`;
    // trail crossing at this z
    const near = sc.trailNodes.reduce((a, n) => (Math.abs(n.z - z) < Math.abs(a.z - z) ? n : a), sc.trailNodes[0]);
    if (Math.abs(near.z - z) < 5) svg += `<circle cx="${X(near.x).toFixed(1)}" cy="${Y(near.y).toFixed(1)}" r="4" fill="#c00"/>`;
  });
  svg += '</svg>';
  fs.writeFileSync(path.join(OUT, 'cross-sections.svg'), svg);
}

// numbers
{
  const rim = C.canyonRimDistances(cfg);
  lines.push('Canyon diagnostic report (in-memory test canyon, NOT Grand Canyon data)');
  lines.push(`depth ${cfg.depth} m, rim y ${sc.rimY}, floor half width ${cfg.floorHalfWidth} m, rim distance from river centre line: west ${rim.west.toFixed(0)} m, east ${rim.east.toFixed(0)} m (before the in-and-out swing)`);
  lines.push(`water surface at z=0: ${T.getRiverWaterY(0).toFixed(2)}; canyon floor ${C.canyonFloorY(cfg, 0).toFixed(2)}`);
  lines.push(`pinned test traverse: ${sc.trailNodes.length} nodes, y from ${sc.trailNodes[0].y} to ${sc.trailNodes[sc.trailNodes.length - 1].y}`);
  fs.writeFileSync(path.join(OUT, 'report.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}
sc.restore();
console.log(`wrote ${OUT}`);
