// Sümükləri personajın öz koordinatlarında istiqamətləndirən pozalar (+Z irəli, +X sol).
import * as THREE from 'three';

export const POSES = ['sit', 'lie', 'hands', 'dance', 'smoke'];
const a = new THREE.Vector3(), b = new THREE.Vector3();
const delta = new THREE.Quaternion(), world = new THREE.Quaternion(), parent = new THREE.Quaternion(), rootQ = new THREE.Quaternion();

export function applyPose(c, t) {
  const B = c.bones, saved = [];
  const keep = (bone) => saved.push([bone, bone.quaternion.clone(), bone.position.clone()]);
  c.root.updateMatrixWorld(true);
  c.root.getWorldQuaternion(rootQ);
  const aim = (name, child, x, y, z) => {
    const bone = B[name]; keep(bone);
    bone.getWorldPosition(a); B[child].getWorldPosition(b);
    b.sub(a).normalize(); a.set(x, y, z).normalize().applyQuaternion(rootQ);
    delta.setFromUnitVectors(b, a); bone.getWorldQuaternion(world); bone.parent.getWorldQuaternion(parent);
    bone.quaternion.copy(parent.invert().multiply(delta).multiply(world));
    bone.updateMatrixWorld(true);
  };
  const drop = (meters) => {
    keep(B.Hips); B.Hips.getWorldPosition(a); a.y -= meters;
    B.Hips.position.copy(B.Hips.parent.worldToLocal(a)); B.Hips.updateMatrixWorld(true);
  };
  const sides = [['Left', 1], ['Right', -1]];
  if (c.pose === 'sit') {
    drop(0.75);
    for (const [n, s] of sides) { aim(n + 'UpLeg', n + 'Leg', s * 0.25, 0.1, 1); aim(n + 'Leg', n + 'Foot', 0, -0.25, 1); }
  } else if (c.pose === 'lie') {
    drop(0.85); aim('Hips', 'Spine', 0, 0, -1);
  } else if (c.pose === 'hands') {
    for (const [n, s] of sides) { aim(n + 'Arm', n + 'ForeArm', s * 0.6, 0.8, 0); aim(n + 'ForeArm', n + 'Hand', 0, 1, 0.05); }
  } else if (c.pose === 'dance') {
    drop(Math.abs(Math.sin(t * 6)) * 0.08);
    for (const [n, s] of sides) { aim(n + 'Arm', n + 'ForeArm', s, Math.sin(t * 6 + s) * 0.5, 0.2); aim(n + 'ForeArm', n + 'Hand', s * 0.2, 1, Math.sin(t * 6) * 0.6); }
  } else if (c.pose === 'smoke') {
    const up = Math.max(0, Math.sin(t * 1.5));
    aim('RightArm', 'RightForeArm', -0.3, -1, 0.35);
    aim('RightForeArm', 'RightHand', 0.35 * up, -0.2 + up, 0.7 - 0.3 * up);
  }
  return saved;
}
