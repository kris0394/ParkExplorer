/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heightAt } from '../terrain/riverTerrain.ts';
import { getActivePark } from '../data/parks.ts';
import { clamp } from '../utils/noise.ts';

import type { TrailBridge } from '../data/parkStructure.ts';
import { getBridges } from '../data/parkStructure.ts';
import { planBridge, isSampledBridge, LEGACY_RAMP_Y } from '../terrain/placement.ts';

/**
 * Builds every footbridge of the active park (Task 22: a park can have none, one or several).
 * A park without bridges gets an empty group.
 */
export function createBridgeGroup(): THREE.Group {
  const all = new THREE.Group();
  all.name = 'bridges';
  const bridges = getBridges(getActivePark());
  bridges.forEach((b, i) => {
    const g = buildBridge(b);
    g.name = i === 0 ? 'bridge' : `bridge-${i + 1}`;
    all.add(g);
  });
  return all;
}

/**
 * Creates one 3D footbridge crossing the river,
 * with approach ramps connecting flush to dry land on both riverbanks.
 */
function buildBridge(b: TrailBridge): THREE.Group {
  const group = new THREE.Group();
  group.name = 'bridge';

  const isStone = b.style === 'stone';
  const isSusp = b.style === 'suspension'; // Task 42 (M3): no piers; towers and cables are added below

  const woodMat = new THREE.MeshLambertMaterial({
    color: isStone ? 0x9a8f88 : 0x634f3c, // pink-grey granite paving, or timber
  });

  const railingMat = new THREE.MeshLambertMaterial({
    color: isSusp ? (b.color ?? 0x2b2b2e) : isStone ? 0x8a7f78 : 0x4e3e30,
  });

  const stoneMat = new THREE.MeshLambertMaterial({
    color: 0x5a554e,
  });

  const length = b.eastX - b.westX;
  const centerX = (b.westX + b.eastX) / 2;
  const halfW = b.width / 2;

  // 1. Deck & Ramp Planks
  const plankGeos: THREE.BufferGeometry[] = [];
  const numPlanks = 60;
  const plankStep = length / numPlanks;
  const plankThickness = 0.09;
  const plankDepth = plankStep * 0.88;
  const rampLen = 4.5;

  // Task 42 (M1): a bridge with placement 'sampled' is planned from the real ground (see placement.ts); every other bridge keeps the old constants
  const plan = isSampledBridge(b) ? planBridge(b) : null;
  const westRampY = plan ? plan.ends.west.rampY : LEGACY_RAMP_Y.west;
  const eastRampY = plan ? plan.ends.east.rampY : LEGACY_RAMP_Y.east;

  const getDeckYAt = (px: number) => {
    if (px < b.westX + rampLen) {
      const t = clamp((px - b.westX) / rampLen, 0, 1);
      return westRampY * (1.0 - t) + b.deckY * t;
    }
    if (px > b.eastX - rampLen) {
      const t = clamp((b.eastX - px) / rampLen, 0, 1);
      return eastRampY * (1.0 - t) + b.deckY * t;
    }
    return b.deckY;
  };

  for (let i = 0; i < numPlanks; i++) {
    const px = b.westX + (i + 0.5) * plankStep;
    const py = getDeckYAt(px);
    const pGeo = new THREE.BoxGeometry(plankDepth, plankThickness, b.width);
    pGeo.translate(px, py - plankThickness / 2, b.centerZ);
    plankGeos.push(pGeo);
  }

  // 2. Longitudinal Stringers (3 main beams running under planks)
  const stringerHeight = 0.22;
  const stringerWidth = 0.22;
  const stringerZOffsets = [-halfW + 0.25, 0, halfW - 0.25];

  for (const sz of stringerZOffsets) {
    const sGeo = new THREE.BoxGeometry(length + 1.2, stringerHeight, stringerWidth);
    sGeo.translate(centerX, b.deckY - plankThickness - stringerHeight / 2, b.centerZ + sz);
    plankGeos.push(sGeo);
  }

  const mergedDeck = mergeGeometries(plankGeos, false);
  if (mergedDeck) {
    const deckMesh = new THREE.Mesh(mergedDeck, woodMat);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    group.add(deckMesh);
  }

  // 3. Timber Pile Columns & Cross-beams in the river channel
  const pileGeos: THREE.BufferGeometry[] = [];
  if (!isSusp) {
  // Three piers spaced evenly around the middle (24, 29, 34 for the original 25 m bridge)
  if (plan) {
    // sampled bridge: every column stands on the real bed under it; a column the ground already carries is left out
    const pierXs2 = [...new Set(plan.piers.filter(p => !p.skipped).map(p => p.x))]; // a cross-beam only where at least one column is built
    for (const pier of plan.piers) {
      if (pier.skipped) continue;
      const colGeo = isStone
        ? new THREE.BoxGeometry(0.9, pier.height, 0.9)
        : new THREE.CylinderGeometry(0.14, 0.18, pier.height, 7);
      colGeo.translate(pier.x, pier.bottomY + pier.height / 2, pier.z);
      pileGeos.push(colGeo);
    }
    for (const pierX of pierXs2) {
      const crossBeam = new THREE.BoxGeometry(0.24, 0.22, b.width - 0.2);
      crossBeam.translate(pierX, b.deckY - plankThickness - 0.24, b.centerZ);
      pileGeos.push(crossBeam);
    }
  } else {
  const pierGap = clamp(length * 0.2, 2.5, 5.0);
  const pierXs = [centerX - pierGap, centerX, centerX + pierGap];

  for (const pierX of pierXs) {
    for (const sz of [-halfW + 0.3, halfW - 0.3]) {
      const pz = b.centerZ + sz;
      const bedY = heightAt(pierX, pz);
      const pileHeight = (b.deckY - plankThickness) - bedY + 1.5;
      const colGeo = isStone
        ? new THREE.BoxGeometry(0.9, pileHeight, 0.9)
        : new THREE.CylinderGeometry(0.14, 0.18, pileHeight, 7);
      colGeo.translate(pierX, bedY + pileHeight / 2 - 0.6, pz);
      pileGeos.push(colGeo);
    }

    const crossBeam = new THREE.BoxGeometry(0.24, 0.22, b.width - 0.2);
    crossBeam.translate(pierX, b.deckY - plankThickness - 0.24, b.centerZ);
    pileGeos.push(crossBeam);
  }

  }
  }

  // 4. Stone Abutments embedded in dry ground
  const abutmentWidth = b.width + 0.9;
  const abutmentHeight = 1.2;
  const abutmentWest = new THREE.BoxGeometry(2.0, plan ? plan.abutments[0].height : abutmentHeight, abutmentWidth);
  abutmentWest.translate(b.westX - 0.6, plan ? plan.abutments[0].bottomY + plan.abutments[0].height / 2 : westRampY - abutmentHeight / 2, b.centerZ);

  const abutmentEast = new THREE.BoxGeometry(2.0, plan ? plan.abutments[1].height : abutmentHeight, abutmentWidth);
  abutmentEast.translate(b.eastX + 0.6, plan ? plan.abutments[1].bottomY + plan.abutments[1].height / 2 : eastRampY - abutmentHeight / 2, b.centerZ);

  const abutmentsMerged = mergeGeometries([abutmentWest, abutmentEast], false);
  if (abutmentsMerged) {
    const abutmentMesh = new THREE.Mesh(abutmentsMerged, stoneMat);
    abutmentMesh.castShadow = true;
    abutmentMesh.receiveShadow = true;
    group.add(abutmentMesh);
  }

  // 5. Railings & Baluster Posts along the entire span
  const railingGeos: THREE.BufferGeometry[] = [];
  const numPosts = 16;
  const postStep = length / (numPosts - 1);
  const postHeight = 1.08;
  const railRadius = 0.055;

  for (const side of [-1, 1]) {
    const rz = b.centerZ + side * (halfW - 0.08);

    if (isStone) {
      // Solid granite parapet wall with a lighter coping stone on top, as on Acadia's carriage-road bridges
      const wall = new THREE.BoxGeometry(length + 0.4, 0.85, 0.5);
      wall.translate(centerX, b.deckY + 0.42, rz + side * 0.05);
      railingGeos.push(wall);
      const coping = new THREE.BoxGeometry(length + 0.6, 0.14, 0.62);
      coping.translate(centerX, b.deckY + 0.92, rz + side * 0.05);
      railingGeos.push(coping);
      continue;
    }

    for (let i = 0; i < numPosts; i++) {
      const rx = b.westX + i * postStep;
      const ry = getDeckYAt(rx);
      const postGeo = new THREE.CylinderGeometry(0.065, 0.075, postHeight, 6);
      postGeo.translate(rx, ry + postHeight / 2, rz);
      railingGeos.push(postGeo);
    }

    // Top Handrail
    const topRail = new THREE.CylinderGeometry(railRadius, railRadius, length + 0.2, 6);
    topRail.rotateZ(Math.PI / 2);
    topRail.translate(centerX, b.deckY + postHeight, rz);
    railingGeos.push(topRail);

    // Mid Rail
    const midRail = new THREE.CylinderGeometry(railRadius * 0.75, railRadius * 0.75, length + 0.2, 6);
    midRail.rotateZ(Math.PI / 2);
    midRail.translate(centerX, b.deckY + postHeight * 0.52, rz);
    railingGeos.push(midRail);
  }

  // Task 42 (M3): suspension style: a tower on each side at each end, a hanging main cable per side over the deck, and short vertical hangers
  if (isSusp) {
    const cableGeos: THREE.BufferGeometry[] = [];
    const towerTopY = b.deckY + 5.2;
    const towerX = [b.westX + 1.2, b.eastX - 1.2];
    for (const side of [-1, 1]) {
      const tz = b.centerZ + side * (halfW + 0.2);
      for (const tx of towerX) {
        const base = heightAt(tx, tz) - 0.6;
        const tGeo = new THREE.BoxGeometry(0.4, towerTopY - base, 0.4);
        tGeo.translate(tx, base + (towerTopY - base) / 2, tz);
        cableGeos.push(tGeo);
      }
      const x0 = towerX[0], x1 = towerX[1];
      const cableAt = (u: number): number => b.deckY + 1.2 + (towerTopY - b.deckY - 1.2) * (2 * u - 1) * (2 * u - 1);
      const nSeg = 24;
      for (let i = 0; i < nSeg; i++) {
        const ua = i / nSeg, ub = (i + 1) / nSeg;
        const xa = x0 + (x1 - x0) * ua, xb = x0 + (x1 - x0) * ub;
        const ya = cableAt(ua), yb = cableAt(ub);
        const dx = xb - xa, dy = yb - ya;
        const L = Math.hypot(dx, dy);
        const seg = new THREE.CylinderGeometry(0.05, 0.05, L, 5);
        seg.rotateZ(Math.atan2(-dx, dy));
        seg.translate((xa + xb) / 2, (ya + yb) / 2, tz);
        cableGeos.push(seg);
      }
      for (let i = 1; i < 12; i++) {
        const u = i / 12;
        const hx = x0 + (x1 - x0) * u;
        const top = cableAt(u);
        const hy0 = getDeckYAt(hx) + postHeight;
        if (top > hy0 + 0.05) {
          const hg = new THREE.CylinderGeometry(0.02, 0.02, top - hy0, 4);
          hg.translate(hx, hy0 + (top - hy0) / 2, tz);
          cableGeos.push(hg);
        }
      }
    }
    const mergedCables = mergeGeometries(cableGeos, false);
    if (mergedCables) {
      const cableMesh = new THREE.Mesh(mergedCables, railingMat);
      cableMesh.castShadow = true;
      group.add(cableMesh);
    }
  }

  const mergedPiles = pileGeos.length > 0 ? mergeGeometries(pileGeos, false) : null; // a suspension bridge has no piers
  if (mergedPiles) {
    const pilesMesh = new THREE.Mesh(mergedPiles, woodMat);
    pilesMesh.castShadow = true;
    pilesMesh.receiveShadow = true;
    group.add(pilesMesh);
  }

  const mergedRailings = mergeGeometries(railingGeos, false);
  if (mergedRailings) {
    const railingMesh = new THREE.Mesh(mergedRailings, railingMat);
    railingMesh.castShadow = true;
    railingMesh.receiveShadow = true;
    group.add(railingMesh);
  }

  // 6. Trail Sign at the West Entrance (on dry land)
  const signGroup = createBridgeTrailSign(b.name, isStone);
  signGroup.position.set(b.westX - 1.2, plan ? heightAt(b.westX - 1.2, b.centerZ + halfW + 0.7) : 0.95, b.centerZ + halfW + 0.7);
  group.add(signGroup);

  return group;
}

function createBridgeTrailSign(bridgeName: string, isStoneSign = false): THREE.Group {
  const g = new THREE.Group();

  const postGeo = new THREE.CylinderGeometry(0.06, 0.07, 1.6, 6);
  const woodMat = new THREE.MeshLambertMaterial({ color: 0x4a3625 });
  const post = new THREE.Mesh(postGeo, woodMat);
  post.position.set(0, 0.8, 0);
  post.castShadow = true;
  g.add(post);

  const boardGeo = new THREE.BoxGeometry(0.85, 0.35, 0.06);
  const board = new THREE.Mesh(boardGeo, woodMat);
  board.position.set(0, 1.45, 0);
  board.rotation.y = -Math.PI / 8;
  board.castShadow = true;
  g.add(board);

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 106;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#6e5138';
  ctx.fillRect(0, 0, 256, 106);
  ctx.strokeStyle = '#d7c7aa';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, 244, 94);
  ctx.fillStyle = '#f6edd9';
  ctx.font = 'bold 18px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(isStoneSign ? 'STONE BRIDGE' : 'FOOTBRIDGE', 128, 42);
  ctx.font = '13px Georgia, serif';
  ctx.fillText(bridgeName.length > 20 ? bridgeName.substring(0, 18) + '...' : bridgeName, 128, 74);

  const texture = new THREE.CanvasTexture(canvas);
  const plateGeo = new THREE.PlaneGeometry(0.82, 0.32);
  const plateMat = new THREE.MeshLambertMaterial({ map: texture });
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.position.set(0, 1.45, 0.035);
  plate.rotation.y = -Math.PI / 8;
  g.add(plate);

  return g;
}
