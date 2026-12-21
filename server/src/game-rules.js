export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}
export function isMovementPlausible(previous, next, elapsedSeconds, maxSpeed) {
  if (!previous || !next || ![previous.x, previous.z, next.x, next.z, elapsedSeconds, maxSpeed].every(Number.isFinite)) return false;
  if (elapsedSeconds <= 0 || maxSpeed <= 0) return false;
  return Math.hypot(next.x - previous.x, next.z - previous.z) / elapsedSeconds <= maxSpeed;
}
export function isNearPosition(position, target, radius) {
  return Boolean(position && target && [position.x, position.z, target.x, target.z, radius].every(Number.isFinite) &&
    radius >= 0 && Math.hypot(position.x - target.x, position.z - target.z) <= radius);
}
export function missionPayout(progress) {
  return 100 + (Number(progress) === 2 ? 150 : 0);
}
