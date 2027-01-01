import * as THREE from 'three';
import { t } from './locale.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from './assets.js';
import { models } from './assets.js';

export const R = [-117, -39, 39, 117];           // road centre lines (both axes)
export const RW = 14;                             // road width
export const BLK = 64;                            // block size
export const CENTERS = [-78, 0, 78];
export const BOUNDS = { minX: -133, maxX: 133, minZ: -146, maxZ: 133 };
export const STREETS_X = { '-117': t('Hüseyn Cavid pr.'), '-39': t('Azadlıq pr.'), '39': t('Nərimanov pr.'), '117': t('Xətai pr.') };   // vertical roads (x = const)
export const STREETS_Z = { '-117': t('Dənizkənarı Bulvar'), '-39': t('İstiqlaliyyət küç.'), '39': t('Nizami küç.'), '117': t('Neftçilər pr.') };
const SIDEWALK_H = 0.15;

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const rand = rng(1337);

export function buildWorld(scene, env) {
  const world = {
    colliders: [], pois: [], aptDoors: [], pedNodes: [], trafficNodes: [],
    flags: [], markers: [], rects: { blocks: [], buildings: [] },
    spawn: {}, // home, dealer, taxi
    animated: [],
  };
  const addCol = (x0, x1, z0, z1) => world.colliders.push({ x0, x1, z0, z1 });
  const addBox = (cx, cz, w, d) => addCol(cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2);

  // ---------- ground ----------
  const groundTex = T.makeGround(); groundTex.repeat.set(160, 160);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true; scene.add(ground);

  // sea
  const waterTex = T.makeWater(); waterTex.repeat.set(60, 40);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(2400, 1100), new THREE.MeshStandardMaterial({ map: waterTex, roughness: 0.25, metalness: 0.15 }));
  sea.rotation.x = -Math.PI / 2; sea.position.set(0, -1.2, -146 - 550); scene.add(sea);
  world.animated.push((dt, t) => { waterTex.offset.x = t * 0.004; waterTex.offset.y = t * 0.002; });

  // ---------- roads ----------
  const asphalt = T.makeAsphalt(), plain = T.makePlainAsphalt(), zebra = T.makeZebra();
  const roadGeos = [], interGeos = [], zebraGeos = [];
  const segLen = BLK;
  for (let a = 0; a < 4; a++) for (let s = 0; s < 3; s++) {
    const mid = (R[s] + R[s + 1]) / 2;
    // road along X at z = R[a]
    let g = new THREE.PlaneGeometry(segLen, RW); g.rotateX(-Math.PI / 2); g.translate(mid, 0.01, R[a]);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 4);
    roadGeos.push(g);
    // road along Z at x = R[a]
    g = new THREE.PlaneGeometry(segLen, RW); g.rotateX(-Math.PI / 2); g.rotateY(Math.PI / 2); g.translate(R[a], 0.01, mid);
    const uv2 = g.attributes.uv; for (let i = 0; i < uv2.count; i++) uv2.setX(i, uv2.getX(i) * 4);
    roadGeos.push(g);
  }
  for (const rx of R) for (const rz of R) {
    const g = new THREE.PlaneGeometry(RW, RW); g.rotateX(-Math.PI / 2); g.translate(rx, 0.012, rz); interGeos.push(g);
    world.trafficNodes.push({ x: rx, z: rz, i: R.indexOf(rx), j: R.indexOf(rz) });
    // zebra on 4 sides
    for (const [dx, dz, rot] of [[0, -RW / 2 - 2.2, 0], [0, RW / 2 + 2.2, 0], [-RW / 2 - 2.2, 0, 1], [RW / 2 + 2.2, 0, 1]]) {
      const zg = new THREE.PlaneGeometry(RW - 2, 3.4); zg.rotateX(-Math.PI / 2); if (rot) zg.rotateY(Math.PI / 2); zg.translate(rx + dx, 0.02, rz + dz);
      // only inside the map
      if (Math.abs(rx + dx) < 125 && Math.abs(rz + dz) < 125) zebraGeos.push(zg);
    }
  }
  const roadMesh = new THREE.Mesh(mergeGeometries(roadGeos), new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.92 }));
  roadMesh.receiveShadow = true; scene.add(roadMesh);
  const interMesh = new THREE.Mesh(mergeGeometries(interGeos), new THREE.MeshStandardMaterial({ map: plain, roughness: 0.92 }));
  interMesh.receiveShadow = true; scene.add(interMesh);
  const zebraMesh = new THREE.Mesh(mergeGeometries(zebraGeos), new THREE.MeshStandardMaterial({ map: zebra, transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  zebraMesh.receiveShadow = true; scene.add(zebraMesh);

  // ---------- blocks (sidewalk slabs) ----------
  const pavers = T.makePavers(); pavers.repeat.set(10, 10);
  const plazaPavers = T.makePavers('#cdbf9f', 'rgba(60,40,10,0.25)'); plazaPavers.repeat.set(10, 10);
  const blockGeos = [], plazaGeos = [];
  for (const cx of CENTERS) for (const cz of CENTERS) {
    const g = new THREE.BoxGeometry(BLK, SIDEWALK_H, BLK); g.translate(cx, SIDEWALK_H / 2, cz);
    (cx === 0 && cz === -78 ? plazaGeos : blockGeos).push(g);
    world.rects.blocks.push({ cx, cz });
  }
  const sideMat = new THREE.MeshStandardMaterial({ map: pavers, roughness: 0.95 });
  const bm = new THREE.Mesh(mergeGeometries(blockGeos), sideMat); bm.receiveShadow = true; scene.add(bm);
  const pm = new THREE.Mesh(mergeGeometries(plazaGeos), new THREE.MeshStandardMaterial({ map: plazaPavers, roughness: 0.9 })); pm.receiveShadow = true; scene.add(pm);

  // promenade (Bulvar)
  const prom = new THREE.Mesh(new THREE.BoxGeometry(268, SIDEWALK_H, 22.5), new THREE.MeshStandardMaterial({ map: plazaPavers, roughness: 0.9 }));
  prom.position.set(0, SIDEWALK_H / 2, -135.2); prom.receiveShadow = true; scene.add(prom);
  const quay = new THREE.Mesh(new THREE.BoxGeometry(268, 1.5, 1.2), new THREE.MeshStandardMaterial({ color: 0x8c8678, roughness: 1 }));
  quay.position.set(0, -0.6, -146.6); scene.add(quay);
  // railing
  const rail = new THREE.Mesh(new THREE.BoxGeometry(268, 0.12, 0.12), new THREE.MeshStandardMaterial({ color: 0x222831, metalness: 0.6, roughness: 0.4 }));
  rail.position.set(0, 1.05, -145.6); scene.add(rail);
  const postGeo = new THREE.BoxGeometry(0.12, 1.1, 0.12), postMat = new THREE.MeshStandardMaterial({ color: 0x222831 });
  const posts = new THREE.InstancedMesh(postGeo, postMat, 90); const m4 = new THREE.Matrix4();
  for (let i = 0; i < 90; i++) { m4.setPosition(-133 + i * 3, 0.6, -145.6); posts.setMatrixAt(i, m4); }
  scene.add(posts);

  // perimeter walls (E, W, S) + collider
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xb9ad94, roughness: 1 });
  const wall = (x, z, w, d) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 2.4, d), wallMat); m.position.set(x, 1.2, z); m.castShadow = m.receiveShadow = true; scene.add(m); };
  wall(-134.5, -6, 1.5, 280); wall(134.5, -6, 1.5, 280); wall(0, 134.5, 270, 1.5);

  // ---------- facades / buildings ----------
  const variants = [['#d9c8a2', 11], ['#e5dcc5', 12], ['#cbc7bc', 13], ['#c99c7c', 14], ['#e6e6e1', 15], ['#d2b88a', 16]].map(([c, s]) => {
    const f = T.makeFacade(c, s);
    const m = new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.emissive, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.9 });
    env.facadeMats.push(m); return m;
  });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x6c7076, roughness: 1 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x7fb4d4, metalness: 0.55, roughness: 0.15, emissive: 0x335577, emissiveIntensity: 0.15 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1f, roughness: 0.8 });

  function building(cx, cz, w, d, h, mats) {
    const g = new THREE.BoxGeometry(w, h, d);
    const uv = g.attributes.uv;
    const scaleFace = (start, su, sv) => { for (let i = start; i < start + 4; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv); };
    scaleFace(0, d / 14, h / 12.8); scaleFace(4, d / 14, h / 12.8); scaleFace(16, w / 14, h / 12.8); scaleFace(20, w / 14, h / 12.8);
    const m = new THREE.Mesh(g, mats);
    m.position.set(cx, SIDEWALK_H + h / 2, cz); m.castShadow = true; m.receiveShadow = true; scene.add(m);
    addBox(cx, cz, w, d); world.rects.buildings.push({ cx, cz, w, d, h, top: SIDEWALK_H + h });
    if (h > 14) { const hut = new THREE.Mesh(new THREE.BoxGeometry(5, 2.6, 4), roofMat); hut.position.set(cx + (rand() - 0.5) * (w - 8), SIDEWALK_H + h + 1.3, cz + (rand() - 0.5) * (d - 8)); hut.castShadow = true; scene.add(hut); }
    return m;
  }
  const solid = (v) => [v, v, roofMat, roofMat, v, v];

  const signCache = {};
  function door(x, z, dir, accent, signText, signSub, signW = 10) {
    // dir = -1 north-facing (door on -z side of building) , +1 south-facing
    const zFace = z - dir * 2;     // building face z coordinate (door marker is 2m outside)
    const d = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.4, 0.5), darkMat); d.position.set(x, SIDEWALK_H + 1.7, zFace + dir * 0.2); scene.add(d);
    const aw = new THREE.Mesh(new THREE.BoxGeometry(5, 0.25, 2), new THREE.MeshStandardMaterial({ color: accent, roughness: 0.7 }));
    aw.position.set(x, SIDEWALK_H + 3.9, zFace + dir * 1.0); aw.castShadow = true; scene.add(aw);
    if (signText) {
      const key = signText + signSub;
      if (!signCache[key]) signCache[key] = T.makeSign(t(signText), t(signSub));
      const s = new THREE.Mesh(new THREE.PlaneGeometry(signW, signW / 4), new THREE.MeshBasicMaterial({ map: signCache[key] }));
      s.position.set(x, SIDEWALK_H + 6.2, zFace + dir * 0.15); s.rotation.y = dir > 0 ? 0 : Math.PI; scene.add(s);
    }
  }

  // markers (rings + beams)
  const ringGeo = new THREE.RingGeometry(1.1, 1.5, 28).rotateX(-Math.PI / 2);
  const beamGeo = new THREE.CylinderGeometry(0.9, 0.9, 7, 16, 1, true);
  function marker(x, z, color) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    ring.position.y = 0.22;
    const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false }));
    beam.position.y = 3.6;
    g.add(ring, beam); g.position.set(x, 0, z); scene.add(g);
    world.markers.push(g); return g;
  }
  world.createMarker = (x, z, color) => { const g = marker(x, z, color); g.userData.always = true; return g; };
  function poi(id, type, x, z, label, color, icon, r = 3.2, extra = {}) {
    const p = { id, type, x, z, label: t(label), color, icon, r, ...extra };
    p.marker = marker(x, z, color); world.pois.push(p); return p;
  }

  // ---------- lots ----------
  const LOTS = {
    '0,0': ['cayxana', 'apt', 'apt', 'apt'],
    '1,0': ['plaza', 'plaza', 'plaza', 'plaza'],
    '2,0': ['dealer', 'dealer', 'dlot', 'dlot'],
    '0,1': ['market', 'apt', 'apt', 'apt'],
    '1,1': ['civic', 'bank', 'hospital', 'park'],
    '2,1': ['gas', 'apt', 'apt', 'taxi'],
    '0,2': ['apt', 'home', 'apt', 'apt'],
    '1,2': ['courier', 'apt', 'apt', 'park'],
    '2,2': ['police', 'news', 'apt', 'apt'],
  };
  const treeSpots = [], palmSpots = [], benchSpots = [];
  const flagTex = T.makeFlag();
  function flagPole(x, z, h = 10) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, h, 8), new THREE.MeshStandardMaterial({ color: 0xcfd3d8, metalness: 0.7, roughness: 0.3 }));
    pole.position.set(x, SIDEWALK_H + h / 2, z); pole.castShadow = true; scene.add(pole);
    const fg = new THREE.PlaneGeometry(3.6, 1.8, 12, 4);
    const fl = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ map: flagTex, side: THREE.DoubleSide, roughness: 0.8 }));
    fl.position.set(x + 1.85, SIDEWALK_H + h - 1.1, z); scene.add(fl);
    const base = fg.attributes.position.array.slice();
    world.animated.push((dt, t) => {
      const p = fg.attributes.position;
      for (let i = 0; i < p.count; i++) { const bx = base[i * 3]; const k = (bx + 1.8) / 3.6; p.setZ(i, Math.sin(bx * 2.2 + t * 4) * 0.22 * k); }
      p.needsUpdate = true;
    });
    addBox(x, z, 0.4, 0.4);
  }

  for (const [key, kinds] of Object.entries(LOTS)) {
    const [ix, iz] = key.split(',').map(Number);
    const cx = CENTERS[ix], cz = CENTERS[iz];
    for (let q = 0; q < 4; q++) {
      const kind = kinds[q];
      const lx = cx + (q % 2 === 0 ? -16 : 16), lz = cz + (q < 2 ? -16 : 16);
      const dir = q < 2 ? -1 : 1;                        // door direction
      const dz = lz + dir * (10 + 2);                    // door marker z
      const dx = lx;
      if (kind === 'apt') {
        const h = 14 + Math.floor(rand() * 5) * 4; const v = variants[Math.floor(rand() * variants.length)];
        building(lx, lz, 24, 20, h, solid(v));
        door(dx, dz, dir, 0x8a5a3a, null);
        world.aptDoors.push({ x: dx, z: dz, name: `${Math.floor(rand() * 90 + 10)} nömrəli bina` });
      } else if (kind === 'cayxana') {
        building(lx, lz, 24, 20, 8, solid(variants[3]));
        door(dx, dz, dir, 0x2e7d32, 'ÇAYXANA', 'Qədim Bakı', 9);
        poi('cayxana', 'shop', dx, dz, 'Çayxana', 0x4cd964, '🍵');
        // outdoor tables
        for (let i = 0; i < 3; i++) { const t = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.9, 12), new THREE.MeshStandardMaterial({ color: 0x7a4a2a })); t.position.set(lx - 7 + i * 7, SIDEWALK_H + 0.45, dz - dir * -2.5 + dir * 3.6); t.castShadow = true; scene.add(t); }
      } else if (kind === 'market') {
        building(lx, lz, 24, 20, 8, solid(variants[1]));
        door(dx, dz, dir, 0xd32f2f, 'BAKI MARKET', '24 saat', 9);
        poi('market', 'shop', dx, dz, 'Market', 0xffb300, '🛒');
      } else if (kind === 'civic') {
        building(lx, lz, 26, 20, 14, solid(variants[4]));
        door(dx, dz, dir, 0x1565c0, 'VƏTƏNDAŞ XİDMƏTİ', 'Sənəd · Vəsiqə · İş', 11);
        flagPole(dx - 6, dz + dir * -0.5, 10); flagPole(dx + 9, dz + dir * -0.5, 10);
        poi('civic', 'service', dx, dz, 'Vətəndaş Xidməti', 0x42a5f5, '🏛');
      } else if (kind === 'bank') {
        building(lx, lz, 24, 20, 12, [glassMat, glassMat, roofMat, roofMat, glassMat, glassMat]);
        door(dx, dz, dir, 0x0d47a1, 'AZE BANK', 'ATM · Kart · Kredit', 9);
        poi('bank', 'service', dx, dz, 'Bank / ATM', 0x26c6da, '🏦');
      } else if (kind === 'hospital') {
        building(lx, lz, 24, 20, 16, solid(variants[4]));
        door(dx, dz, dir, 0xc62828, 'XƏSTƏXANA', 'Təcili yardım 103', 9);
        const cr = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 0.3), new THREE.MeshBasicMaterial({ color: 0xffffff }));
        const cr2 = new THREE.Mesh(new THREE.BoxGeometry(1.6, 4.2, 0.4), new THREE.MeshBasicMaterial({ color: 0xd32f2f }));
        const cr3 = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.6, 0.4), new THREE.MeshBasicMaterial({ color: 0xd32f2f }));
        const zf = lz + dir * 10.2; cr.position.set(lx - 7, 12, zf); cr2.position.set(lx - 7, 12, zf + dir * 0.05); cr3.position.set(lx - 7, 12, zf + dir * 0.05); scene.add(cr, cr2, cr3);
        poi('hospital', 'service', dx, dz, 'Xəstəxana', 0xef5350, '🏥');
      } else if (kind === 'taxi') {
        building(lx, lz, 24, 20, 7, solid(variants[0]));
        door(dx, dz, dir, 0xfbc02d, 'TAKSİ PARKI', 'Şirkət avtomobili', 9);
        poi('taxi', 'job', dx, dz, 'Taksi Parkı', 0xffd54f, '🚕');
        world.spawn.taxi = { x: dx + 8, z: dz + 1.5, h: 0 };
      } else if (kind === 'police') {
        building(lx, lz, 24, 20, 12, solid(variants[4]));
        door(dx, dz, dir, 0x1a3a6b, 'POLİS BÖLMƏSİ', 'LSPD · Bakı', 10);
        flagPole(dx - 8, dz + dir * -0.5, 9);
        poi('police', 'job', dx, dz, 'Polis Bölməsi', 0x3f6fd1, '🚔', 3.6);
      } else if (kind === 'news') {
        building(lx, lz, 24, 20, 14, [glassMat, glassMat, roofMat, roofMat, glassMat, glassMat]);
        door(dx, dz, dir, 0x7a1020, 'NEWS TV', 'Xəbər · Media', 9);
        poi('news', 'job', dx, dz, 'News Studiya', 0xe5484d, '📰', 3.6);
      } else if (kind === 'courier') {
        building(lx, lz, 24, 20, 8, solid(variants[2]));
        door(dx, dz, dir, 0xef6c00, 'KURYER ANBARI', 'Çatdırılma', 9);
        poi('courier', 'job', dx, dz, 'Kuryer Anbarı', 0xff9800, '📦');
      } else if (kind === 'home') {
        building(lx, lz, 24, 20, 9, solid(variants[5]));
        door(dx, dz, dir, 0x6a1b9a, 'EV', 'Sizin mənzil', 6);
        poi('home', 'home', dx, dz, 'Ev', 0xba68c8, '🏠');
        world.spawn.home = { x: dx, z: dz + dir * 2.5, h: dir < 0 ? Math.PI : 0 };
      } else if (kind === 'dealer') {
        if (q === 0) {
          const b = building(cx, lz, 54, 20, 9, [glassMat, glassMat, roofMat, roofMat, glassMat, glassMat]);
          door(cx, dz, dir, 0x212121, 'AVTOSALON', 'Yeni · İkinci əl', 11);
          poi('dealer', 'shop', cx, dz, 'Avtosalon', 0xe53935, '🚗');
        }
      } else if (kind === 'dlot') {
        if (q === 2) {
          const pad = new THREE.Mesh(new THREE.BoxGeometry(56, 0.04, 22), new THREE.MeshStandardMaterial({ map: plain, roughness: 0.9 }));
          pad.position.set(cx, SIDEWALK_H + 0.02, cz + 17); pad.receiveShadow = true; scene.add(pad);
          const disp = [['carModern', -14], ['carWedge', 14]];
          for (const [mk, ox] of disp) {
            const pod = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 0.35, 24), new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.4 }));
            pod.position.set(cx + ox, SIDEWALK_H + 0.2, cz + 14); pod.receiveShadow = true; scene.add(pod);
            world.displayCars = world.displayCars || [];
            world.displayCars.push({ key: mk, x: cx + ox, z: cz + 14, pod });
            addBox(cx + ox, cz + 14, 2.6, 5);
          }
          world.spawn.dealer = { x: cx, z: cz + 22, h: 0 };
        }
      } else if (kind === 'gas') {
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(24, 0.6, 12), new THREE.MeshStandardMaterial({ color: 0xe53935, roughness: 0.5 }));
        canopy.position.set(lx, SIDEWALK_H + 5.6, lz); canopy.castShadow = true; scene.add(canopy);
        const cp = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.2), new THREE.MeshBasicMaterial({ map: T.makeSign(t('YANACAQ'), '', '#b71c1c', '#ffffff') }));
        cp.position.set(lx, SIDEWALK_H + 5.6, lz + 6.05); scene.add(cp);
        const cp2 = cp.clone(); cp2.position.z = lz - 6.05; cp2.rotation.y = Math.PI; scene.add(cp2);
        for (const [ox, oz] of [[-11, -5], [11, -5], [-11, 5], [11, 5]]) {
          const c = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5.4, 0.6), new THREE.MeshStandardMaterial({ color: 0xeeeeee })); c.position.set(lx + ox, SIDEWALK_H + 2.7, lz + oz); c.castShadow = true; scene.add(c); addBox(lx + ox, lz + oz, 0.7, 0.7);
        }
        for (const ox of [-5, 5]) {
          const p = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.7, 0.7), new THREE.MeshStandardMaterial({ color: 0xf5f5f5 })); p.position.set(lx + ox, SIDEWALK_H + 0.85, lz); p.castShadow = true; scene.add(p);
          const pt = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.4, 0.75), new THREE.MeshStandardMaterial({ color: 0xe53935 })); pt.position.set(lx + ox, SIDEWALK_H + 1.5, lz); scene.add(pt);
          addBox(lx + ox, lz, 1, 0.8);
        }
        poi('gas', 'gas', lx, lz + 3.2, 'Yanacaq', 0xff7043, '⛽', 6);
      } else if (kind === 'park') {
        const gr = new THREE.Mesh(new THREE.BoxGeometry(26, 0.08, 26), new THREE.MeshStandardMaterial({ color: 0x4f8a3c, roughness: 1 }));
        gr.position.set(lx, SIDEWALK_H + 0.04, lz); gr.receiveShadow = true; scene.add(gr);
        for (let i = 0; i < 6; i++) treeSpots.push([lx - 9 + (i % 3) * 9, lz - 6 + Math.floor(i / 3) * 12, 0.9 + rand() * 0.5]);
        benchSpots.push([lx, lz + 2, 0]);
      } else if (kind === 'plaza') {
        // handled below once
      }
    }
  }

  // plaza: Maiden Tower + trees + benches (block 1,0)
  {
    const cx = 0, cz = -78;
    const stone = new THREE.MeshStandardMaterial({ color: 0xcdb78a, roughness: 0.95 });
    const tower = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 8.2, 24, 28), stone); body.position.y = 12; tower.add(body);
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 6.8, 7, 28), stone); upper.position.y = 27.5; tower.add(upper);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 5.4, 1.2, 28), stone); top.position.y = 31.6; tower.add(top);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.4, 4.5, 20), new THREE.MeshStandardMaterial({ color: 0x8d6e4a, roughness: 0.9 })); roof.position.y = 34.4; tower.add(roof);
    const but = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.8, 24, 16), stone); but.position.set(7.6, 12, 0); tower.add(but);
    for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2; const c = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.3, 1.2), stone); c.position.set(Math.cos(a) * 6.0, 32.5, Math.sin(a) * 6.0); tower.add(c); }
    // small windows (dark slits)
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + 0.4; const w = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.4, 0.5), new THREE.MeshBasicMaterial({ color: 0x2a2216 })); w.position.set(Math.cos(a) * 7.3, 15 + (i % 2) * 5, Math.sin(a) * 7.3); w.lookAt(0, w.position.y, 0); tower.add(w); }
    tower.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    tower.position.set(cx, SIDEWALK_H, cz); scene.add(tower);
    addBox(cx + 2.5, cz, 20, 17);
    const step = new THREE.Mesh(new THREE.CylinderGeometry(13, 14, 0.5, 40), new THREE.MeshStandardMaterial({ color: 0xbcae8c, roughness: 1 }));
    step.position.set(cx, SIDEWALK_H + 0.25, cz); step.receiveShadow = true; scene.add(step);
    // palms & benches around
    for (let a = 0; a < 10; a++) { const ang = a / 10 * Math.PI * 2; palmSpots.push([cx + Math.cos(ang) * 24, cz + Math.sin(ang) * 24]); }
    for (let a = 0; a < 6; a++) { const ang = a / 6 * Math.PI * 2 + 0.3; benchSpots.push([cx + Math.cos(ang) * 18, cz + Math.sin(ang) * 18, ang + Math.PI / 2]); }
    flagPole(cx - 22, cz + 24, 11);
    poi('tower', 'landmark', cx, cz + 17.5, 'Qız Qalası', 0xffd54f, '🏰', 3.5);
    const box = (w, h, d, color, x, y, z, ry = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color })); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = true; scene.add(m); return m; };
    [-75, -50, -25, 25, 50, 75].forEach((x, i) => {
      box(8, 4, 6, [0xd7a86e, 0x9fb7c9, 0xc9b1d9, 0xb8cfa0, 0xd99a8b, 0xe0d28a][i], x, 2, 122); box(9, 0.6, 7, 0x8b3a2f, x, 4.3, 122); box(1.4, 2.4, 0.2, 0x4a2f1b, x, 1.2, 118.9);
      addCol(x - 4, x + 4, 119, 125);
      poi(`house:${i + 1}`, 'home', x, 117, `Ev #${i + 1}`, 0xba68c8, '🏠', 2.5);
    });
    for (let i = 0; i < 5; i++) {
      box(1.6, 1.1, 1.4, 0x77706a, -133 + i * 1.6, 0.5, 103, i); // daşlar
      box(0.5, 3, 0.5, 0x6b4423, 126 + i * 2, 1.5, 104); box(1.8, 1.8, 1.8, 0x2f7d32, 126 + i * 2, 3.6, 104, i); // ağaclar
      box(0.6, 0.6, 5, 0xc9a227, -4 + i * 2, 0.3, 129); // əkin
    }
    box(3, 0.2, 6, 0x8b6b45, -70, 0.1, -139); // körpü taxtası
    poi('desk:loan', 'service', 20, -28, 'Kredit və maaş', 0x26c6da, '💼', 2.5);
    poi('desk:bail', 'service', 67, 50, 'Girov', 0x9e9e9e, '⚖', 2.5);
    for (const [id, x, z, label, color, icon] of [['fishing', -70, -136, 'Balıq ovu', 0x29b6f6, '🎣'], ['mining', -130, 100, 'Mədən', 0x8d6e63, '⛏'], ['lumber', 130, 100, 'Odun sahəsi', 0x66bb6a, '🪓'], ['farming', 0, 125, 'Ferma', 0xc0ca33, '🌾']]) poi(id, 'job', x, z, label, color, icon);
    for (const [job, icon, stops] of [['truck', '🚚', [[39, -117], [-39, 39], [39, 0]]], ['bus', '🚌', [[-39, -39], [0, -49], [-40, -128], [40, -128]]], ['garbage', '🗑', [[0, -128], [39, -117], [39, 0], [0, -49]]]]) stops.forEach(([x, z], i) => poi(`work:${job}:${i}`, 'job', x + i % 2, z + (job === 'bus' ? 2 : job === 'truck' ? -2 : 0), `${icon} Dayanacaq ${i + 1}`, 0xffffff, icon, 2.5));
    world.landmarkTower = { x: cx, z: cz };
  }

  // promenade palms & benches
  for (let x = -126; x <= 126; x += 14) palmSpots.push([x, -128.5]);
  for (let x = -120; x <= 120; x += 30) benchSpots.push([x, -143, Math.PI]);

  // ---------- instanced: trees, palms, benches, lamps ----------
  {
    const trunkG = new THREE.CylinderGeometry(0.18, 0.28, 2.4, 6); trunkG.translate(0, 1.2, 0);
    const crownG = new THREE.IcosahedronGeometry(1.7, 1); crownG.translate(0, 3.6, 0);
    const trunkM = new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 1 });
    const crownM = new THREE.MeshStandardMaterial({ color: 0x4d8a3a, roughness: 0.95, flatShading: true });
    const n = treeSpots.length;
    const it = new THREE.InstancedMesh(trunkG, trunkM, n), ic = new THREE.InstancedMesh(crownG, crownM, n);
    const m = new THREE.Matrix4(), col = new THREE.Color();
    treeSpots.forEach(([x, z, s], i) => {
      m.makeScale(s, s, s).setPosition(x, SIDEWALK_H, z); it.setMatrixAt(i, m); ic.setMatrixAt(i, m);
      ic.setColorAt(i, col.setHSL(0.27 + rand() * 0.06, 0.45, 0.3 + rand() * 0.1));
      addBox(x, z, 0.7, 0.7);
    });
    it.castShadow = ic.castShadow = true; scene.add(it, ic);

    const pt = new THREE.CylinderGeometry(0.2, 0.32, 7, 6); pt.translate(0, 3.5, 0);
    const pc = new THREE.ConeGeometry(2.8, 1.8, 7); pc.translate(0, 7.6, 0);
    const pc2 = new THREE.ConeGeometry(2.2, 1.4, 7); pc2.translate(0, 8.6, 0);
    const palmCrown = mergeGeometries([pc, pc2]);
    const ptI = new THREE.InstancedMesh(pt, trunkM, palmSpots.length), pcI = new THREE.InstancedMesh(palmCrown, new THREE.MeshStandardMaterial({ color: 0x3f7a33, roughness: 0.9, flatShading: true }), palmSpots.length);
    palmSpots.forEach(([x, z], i) => { m.makeScale(1, 0.9 + rand() * 0.25, 1).setPosition(x, SIDEWALK_H, z); ptI.setMatrixAt(i, m); pcI.setMatrixAt(i, m); addBox(x, z, 0.6, 0.6); });
    ptI.castShadow = pcI.castShadow = true; scene.add(ptI, pcI);

    const bg = mergeGeometries([new THREE.BoxGeometry(2.2, 0.12, 0.7).translate(0, 0.5, 0), new THREE.BoxGeometry(2.2, 0.6, 0.1).translate(0, 0.85, -0.32), new THREE.BoxGeometry(0.1, 0.5, 0.6).translate(-0.95, 0.25, 0), new THREE.BoxGeometry(0.1, 0.5, 0.6).translate(0.95, 0.25, 0)]);
    const bI = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ color: 0x6d4c33, roughness: 0.9 }), benchSpots.length);
    const q = new THREE.Quaternion(), p = new THREE.Vector3(), s1 = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    benchSpots.forEach(([x, z, r], i) => { q.setFromAxisAngle(up, r || 0); m.compose(p.set(x, SIDEWALK_H, z), q, s1); bI.setMatrixAt(i, m); });
    bI.castShadow = true; scene.add(bI);

    // lamps
    const lampSpots = [];
    for (const cx of CENTERS) for (const cz of CENTERS) for (const [ox, oz] of [[0, -29], [0, 29], [-29, 0], [29, 0], [-29, -29], [29, -29], [-29, 29], [29, 29]]) lampSpots.push([cx + ox, cz + oz]);
    for (let x = -120; x <= 120; x += 30) lampSpots.push([x, -140]);
    const poleG = new THREE.CylinderGeometry(0.1, 0.14, 7, 6); poleG.translate(0, 3.5, 0);
    const poleI = new THREE.InstancedMesh(poleG, new THREE.MeshStandardMaterial({ color: 0x2b3038, metalness: 0.5, roughness: 0.5 }), lampSpots.length);
    const headG = new THREE.SphereGeometry(0.5, 10, 8); headG.translate(0, 7.2, 0);
    env.lampMat = new THREE.MeshStandardMaterial({ color: 0xfff2cc, emissive: 0xffd88a, emissiveIntensity: 0 });
    const headI = new THREE.InstancedMesh(headG, env.lampMat, lampSpots.length);
    lampSpots.forEach(([x, z], i) => { m.makeTranslation(x, SIDEWALK_H, z); poleI.setMatrixAt(i, m); headI.setMatrixAt(i, m); });
    scene.add(poleI, headI);
  }

  // ---------- animated city traffic signals ----------
  // Compact instanced traffic lights add depth and recognizable street furniture
  // without creating hundreds of individual draw calls on mobile devices.
  {
    const positions = [];
    for (const x of R) for (const z of R) {
      for (const [dx, dz, rot] of [[-9, -9, 0], [9, -9, Math.PI / 2], [9, 9, Math.PI], [-9, 9, -Math.PI / 2]]) {
        positions.push([x + dx, z + dz, rot, x, z]);
      }
    }
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.14, 4.8, 8);
    poleGeo.translate(0, 2.4, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x303944, metalness: 0.65, roughness: 0.38 });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, positions.length);
    const caseGeo = new THREE.BoxGeometry(0.52, 1.55, 0.42);
    const caseMat = new THREE.MeshStandardMaterial({ color: 0x111820, metalness: 0.25, roughness: 0.55 });
    const cases = new THREE.InstancedMesh(caseGeo, caseMat, positions.length);
    const bulbGeo = new THREE.SphereGeometry(0.145, 10, 8);
    const bulbMats = [0xff2638, 0xffb52e, 0x35e477].map((color) =>
      new THREE.MeshStandardMaterial({ color: 0x20252b, emissive: color, emissiveIntensity: 0, roughness: 0.35 })
    );
    const bulbs = bulbMats.map((mat) => new THREE.InstancedMesh(bulbGeo, mat, positions.length));
    const dummy = new THREE.Object3D();
    positions.forEach(([x, z, rot], i) => {
      dummy.position.set(x, SIDEWALK_H, z); dummy.rotation.y = rot; dummy.updateMatrix(); poles.setMatrixAt(i, dummy.matrix);
      dummy.position.set(x, SIDEWALK_H + 4.25, z); dummy.updateMatrix(); cases.setMatrixAt(i, dummy.matrix);
      for (let c = 0; c < 3; c++) {
        dummy.position.set(x, SIDEWALK_H + 4.78 - c * 0.5, z + 0.23);
        dummy.updateMatrix(); bulbs[c].setMatrixAt(i, dummy.matrix);
      }
    });
    poles.castShadow = cases.castShadow = true;
    scene.add(poles, cases, ...bulbs);
    let lastTick = -1;
    world.animated.push((dt, t) => {
      const tick = Math.floor(t * 2);
      if (tick === lastTick) return;
      lastTick = tick;
      const phase = Math.floor(t * 0.5) % 8;
      const active = phase < 3 ? 0 : phase === 3 ? 1 : phase < 7 ? 2 : 1;
      bulbMats.forEach((mat, i) => { mat.emissiveIntensity = i === active ? 2.4 : 0.08; });
    });
  }

  // ---------- pedestrian graph (sidewalk ring per block) ----------
  let bid = 0;
  for (const cx of CENTERS) for (const cz of CENTERS) {
    const pts = [-29, -14.5, 0, 14.5, 29];
    const ring = [];
    for (const a of pts) ring.push([cx + a, cz - 29]);
    for (const a of pts.slice(1)) ring.push([cx + 29, cz + a]);
    for (const a of pts.slice(0, -1).reverse()) ring.push([cx + a, cz + 29]);
    for (const a of pts.slice(1, -1).reverse()) ring.push([cx - 29, cz + a]);
    ring.forEach(([x, z]) => world.pedNodes.push({ x, z, b: bid }));
    bid++;
  }

  // ---------- Flame Towers + hills + skyline ----------
  {
    const hill = new THREE.Mesh(new THREE.SphereGeometry(95, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8f8466, roughness: 1, flatShading: true }));
    hill.scale.set(1.3, 0.55, 1.3); hill.position.set(-250, -3, -30); scene.add(hill);
    world.flame = [];
    const mkFlame = (x, z, H, rad, phase) => {
      const pts = [];
      for (let i = 0; i <= 20; i++) { const u = i / 20; const r = rad * (0.85 + 0.35 * Math.sin(Math.min(u, 0.55) / 0.55 * Math.PI * 0.5)) * Math.pow(1 - Math.pow(u, 2.4), 0.8); pts.push(new THREE.Vector2(Math.max(r, 0.01), u * H)); }
      const g = new THREE.LatheGeometry(pts, 18);
      const pa = g.attributes.position;
      for (let i = 0; i < pa.count; i++) { const y = pa.getY(i), u = y / H; pa.setX(i, pa.getX(i) * 1.25 + Math.pow(u, 1.8) * 9); pa.setZ(i, pa.getZ(i) * 0.7); }
      g.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: 0x23364a, metalness: 0.8, roughness: 0.25, emissive: 0x00b5e2, emissiveIntensity: 0.2 });
      const mesh = new THREE.Mesh(g, mat); mesh.position.set(x, 28, z); mesh.rotation.y = 0.5; mesh.castShadow = true; scene.add(mesh);
      world.flame.push({ mat, phase });
    };
    mkFlame(-262, -48, 190, 16, 0); mkFlame(-240, -22, 170, 15, 2); mkFlame(-266, -10, 160, 14, 4);
    const FLAG = [new THREE.Color(0x00b5e2), new THREE.Color(0xef3340), new THREE.Color(0x509e2f)];
    world.animated.push((dt, t) => {
      for (const f of world.flame) {
        const k = ((t * 0.12 + f.phase / 6) % 1) * 3, i = Math.floor(k) % 3, fr = k - Math.floor(k);
        f.mat.emissive.copy(FLAG[i]).lerp(FLAG[(i + 1) % 3], fr);
        f.mat.emissiveIntensity = 0.12 + env.night * (1.1 + 0.25 * Math.sin(t * 2 + f.phase));
      }
    });
    // far skyline & hills ring
    const farMat = new THREE.MeshStandardMaterial({ color: 0xb9b2a2, roughness: 1 });
    const hillMat = new THREE.MeshStandardMaterial({ color: 0x9a8d6c, roughness: 1, flatShading: true });
    const r2 = rng(99);
    for (let i = 0; i < 44; i++) {
      const a = r2() * Math.PI * 2, dist = 230 + r2() * 120;
      const x = Math.cos(a) * dist, z = Math.sin(a) * dist;
      if (z < -150 && Math.abs(x) < 300) continue;       // keep the sea open
      if (x < -180 && Math.abs(z + 30) < 90) continue;   // keep Flame Towers visible
      if (r2() < 0.35) { const h = new THREE.Mesh(new THREE.ConeGeometry(50 + r2() * 60, 40 + r2() * 60, 6), hillMat); h.position.set(x, 10, z); scene.add(h); }
      else { const w = 18 + r2() * 24, h = 40 + r2() * 90; const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), farMat); b.position.set(x, h / 2, z); scene.add(b); }
    }
  }

  // ---------- helpers ----------
  world.groundHeight = (x, z) => {
    if (z < -124 && z > -147) return SIDEWALK_H;
    for (const b of world.rects.blocks) if (Math.abs(x - b.cx) < 32 && Math.abs(z - b.cz) < 32) return SIDEWALK_H;
    return 0;
  };
  world.resolveCircle = (x, z, r) => {
    let hit = false, nx = 0, nz = 0;
    for (const c of world.colliders) {
      const px = Math.max(c.x0, Math.min(x, c.x1)), pz = Math.max(c.z0, Math.min(z, c.z1));
      let dx = x - px, dz = z - pz; const d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        hit = true;
        if (d2 > 1e-8) { const d = Math.sqrt(d2); dx /= d; dz /= d; x = px + dx * r; z = pz + dz * r; nx += dx; nz += dz; }
        else { // centre inside box: push out the shortest way
          const l = x - c.x0, rr = c.x1 - x, t = z - c.z0, b = c.z1 - z; const m = Math.min(l, rr, t, b);
          if (m === l) { x = c.x0 - r; nx -= 1; } else if (m === rr) { x = c.x1 + r; nx += 1; } else if (m === t) { z = c.z0 - r; nz -= 1; } else { z = c.z1 + r; nz += 1; }
        }
      }
    }
    // world bounds
    if (x < BOUNDS.minX + r) { x = BOUNDS.minX + r; hit = true; nx += 1; }
    if (x > BOUNDS.maxX - r) { x = BOUNDS.maxX - r; hit = true; nx -= 1; }
    if (z < BOUNDS.minZ + r) { z = BOUNDS.minZ + r; hit = true; nz += 1; }
    if (z > BOUNDS.maxZ - r) { z = BOUNDS.maxZ - r; hit = true; nz -= 1; }
    return { x, z, hit, nx, nz };
  };
  world.pointBlocked = (x, z, pad = 0.6) => world.colliders.some((c) => x > c.x0 - pad && x < c.x1 + pad && z > c.z0 - pad && z < c.z1 + pad);
  world.streetAt = (x, z) => {
    if (z < -124) return t('Dənizkənarı Bulvar');
    let best = null, bd = 1e9;
    for (const r of R) { const dx = Math.abs(x - r), dz = Math.abs(z - r); if (dx < bd) { bd = dx; best = STREETS_X[r]; } if (dz < bd) { bd = dz; best = STREETS_Z[r]; } }
    return best;
  };
  world.update = (dt, t, playerPos) => {
    for (const f of world.animated) f(dt, t);
    for (const m of world.markers) {
      const d = Math.hypot(m.position.x - playerPos.x, m.position.z - playerPos.z);
      m.visible = m.userData.always || d < 70; if (m.visible) m.children[0].rotation.y = t * 1.5;
    }
  };

  // display cars (the real car models on podiums)
  for (const dc of world.displayCars || []) {
    const g = models[dc.key].scene.clone(true);
    const spec = dc.key === 'carModern' ? { s: 2.4, minY: -0.3077 } : { s: 2.3, minY: -0.2685 };
    g.scale.setScalar(spec.s); g.position.set(dc.x, SIDEWALK_H + 0.38 - spec.minY * spec.s, dc.z); g.rotation.y = dc.key === 'carModern' ? 0.6 : -0.6;
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    scene.add(g); dc.obj = g;
    world.animated.push((dt) => { g.rotation.y += dt * 0.3; });
  }

  return world;
}
