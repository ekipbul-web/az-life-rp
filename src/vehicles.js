import * as THREE from 'three';
import { models } from './assets.js';
import * as T from './assets.js';
import { t } from './locale.js';

export const CAR_SPECS = {
  modern: { id: 'modern', key: 'carModern', name: 'Modern Sedan', desc: 'Rahat, sürətli, müasir.', s: 2.4, minY: -0.3077, price: 3500, maxSpeed: 42, accel: 10.5, brake: 24, wheelBase: 2.8, tank: 55, roofY: 1.48, roofZ: -0.5 },
  wedge: { id: 'wedge', key: 'carWedge', name: 'Klassik 80-ci il Coupe', desc: 'Alçaq, geniş, nostalji.', s: 2.3, minY: -0.2685, price: 2800, maxSpeed: 36, accel: 8.6, brake: 22, wheelBase: 2.6, tank: 45, roofY: 1.26, roofZ: -0.4 },
  police_lambo: { id: 'police_lambo', key: 'carPoliceLambo', name: 'Lamborghini Sesto Elemento Patrol', desc: 'LSPD xüsusi patrul avtomobili.', policeOnly: true, fit: 4.7, maxSpeed: 52, accel: 13, brake: 28, wheelBase: 2.75, tank: 65, roofY: 1.35, roofZ: -0.45 },
  police_shelby: { id: 'police_shelby', key: 'carPoliceShelby', name: 'Ford Shelby GT500 Patrol', desc: 'LSPD yüksək sürətli patrul avtomobili.', policeOnly: true, fit: 4.9, maxSpeed: 55, accel: 14, brake: 29, wheelBase: 2.8, tank: 70, roofY: 1.4, roofZ: -0.45 },
  police_gtr: { id: 'police_gtr', key: 'carPoliceGtr', name: 'Nissan GT-R Black Edition Patrol', desc: 'LSPD performans patrul avtomobili.', policeOnly: true, fit: 4.8, maxSpeed: 54, accel: 14, brake: 29, wheelBase: 2.78, tank: 68, roofY: 1.38, roofZ: -0.45 },
};

const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
export { wrap };

export class Car {
  constructor(specId, scene) {
    this.spec = CAR_SPECS[specId];
    this.id = specId;
    this.obj = new THREE.Group();
    this.inner = models[this.spec.key].scene.clone(true);
    if (this.spec.policeOnly) {
      const bounds = new THREE.Box3().setFromObject(this.inner);
      const size = bounds.getSize(new THREE.Vector3());
      const center = bounds.getCenter(new THREE.Vector3());
      const footprint = Math.max(size.x, size.z) || 1;
      const scale = this.spec.fit / footprint;
      this.inner.scale.setScalar(scale);
      this.inner.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale);
    } else {
      this.inner.scale.setScalar(this.spec.s);
      this.inner.position.y = -this.spec.minY * this.spec.s;
    }
    this.inner.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.obj.add(this.inner);
    scene.add(this.obj);
    this.pos = this.obj.position;
    this.h = 0; this.speed = 0; this.steer = 0; this.fuel = this.spec.tank; this.accel = 0;
    this.driven = false; this.owned = false; this.company = false; this.ai = false;
    this.roll = 0; this.pitch = 0; this.lastHit = 0; this.slip = 0;
  }
  place(x, z, h = 0) { this.pos.set(x, 0, z); this.h = h; this.obj.rotation.y = h; this.speed = 0; this.slip = 0; }
  addRoofSign(text) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.26, 0.34), new THREE.MeshBasicMaterial({ map: T.makeSign(t(text), '', '#f5c400', '#1a1a1a') }));
    m.position.set(0, this.spec.roofY + 0.15, this.spec.roofZ); this.obj.add(m);
    this.roofSign = m;
  }
  get forward() { return new THREE.Vector3(Math.sin(this.h), 0, Math.cos(this.h)); }

  // throttle -1..1 (negative = brake / reverse), steerIn -1..1 (positive = turn right)
  update(dt, throttle, steerIn, world, handbrake = false) {
    dt = Math.max(0, Math.min(0.05, Number(dt) || 0));
    const sp = this.spec;
    if (this.fuel <= 0) throttle = Math.min(0, throttle);
    let accel = 0;
    if (throttle > 0.05) {
      accel = this.speed < -0.5 ? sp.brake : throttle * sp.accel * Math.max(0.05, 1 - Math.max(0, this.speed) / sp.maxSpeed);
    } else if (throttle < -0.05) {
      accel = this.speed > 0.5 ? -sp.brake * -throttle : throttle * sp.accel * 0.55 * Math.max(0.05, 1 - Math.max(0, -this.speed) / 12);
    }
    this.accel = accel;
    this.speed += accel * dt;
    if (Math.abs(throttle) < 0.05) { const drag = 1.8 + 0.04 * Math.abs(this.speed); this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), drag * dt); }
    if (handbrake) this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), 22 * dt);
    this.speed = Math.max(-12, Math.min(sp.maxSpeed, this.speed));

    const target = -steerIn * 0.62 / (1 + Math.abs(this.speed) * 0.11);   // +steerIn = right = clockwise from above
    this.steer += (target - this.steer) * Math.min(1, dt * 7);
    this.h += this.speed / sp.wheelBase * Math.tan(this.steer) * dt * (handbrake ? 1.9 : 1);
    // Rear-wheel slip gives the handbrake a controllable drift instead of only slowing the car.
    if (handbrake && Math.abs(this.speed) > 4) {
      this.slip += steerIn * Math.abs(this.speed) * 0.95 * dt;
      this.slip = Math.max(-9, Math.min(9, this.slip));
    } else {
      this.slip *= Math.max(0, 1 - dt * 5.5);
    }
    const sideX = Math.cos(this.h), sideZ = -Math.sin(this.h);
    this.pos.x += (Math.sin(this.h) * this.speed + sideX * this.slip) * dt;
    this.pos.z += (Math.cos(this.h) * this.speed + sideZ * this.slip) * dt;

    if (!this.ai || world.__hitAI) this.fuel = Math.max(0, this.fuel - (Math.abs(this.speed) * 0.0035 + Math.max(0, throttle) * 0.002) * dt);

    // collisions (3 circles)
    let hit = 0;
    for (const off of [1.5, 0, -1.5]) {
      const cx = this.pos.x + Math.sin(this.h) * off, cz = this.pos.z + Math.cos(this.h) * off;
      const r = world.resolveCircle(cx, cz, 1.0);
      if (r.hit) { this.pos.x += r.x - cx; this.pos.z += r.z - cz; hit = Math.max(hit, Math.abs(this.speed)); }
    }
    if (hit > 2) { this.speed *= 0.45; this.slip *= 0.25; }
    this.lastHit = hit;

    // visuals
    const gh = world.groundHeight(this.pos.x, this.pos.z);
    this.pos.y += (gh - this.pos.y) * Math.min(1, dt * 12);
    this.obj.rotation.y = this.h;
    const rollT = Math.max(-0.07, Math.min(0.07, -this.steer * this.speed * 0.012));
    const pitchT = Math.max(-0.04, Math.min(0.04, -this.accel * 0.0035));
    this.roll += (rollT - this.roll) * Math.min(1, dt * 6); this.pitch += (pitchT - this.pitch) * Math.min(1, dt * 6);
    this.inner.rotation.z = this.roll; this.inner.rotation.x = this.pitch;
    return hit;
  }
}
