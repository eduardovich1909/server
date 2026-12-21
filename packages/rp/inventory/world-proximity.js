'use strict';

function validDimension(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function readPoint(position, dimension) {
  if (!position || !validDimension(dimension)) return null;
  const { x, y, z } = position;
  if (![x, y, z].every(Number.isFinite)) return null;
  return { x, y, z, dimension };
}

// Only pass the native server-side player, never coordinates supplied by CEF.
function interactionOrigin(player) {
  try {
    if (!player || player.vehicle) return null;
    const health = player.health;
    if (!Number.isFinite(health) || health <= 0) return null;
    return readPoint(player.position, player.dimension);
  } catch (_) {
    return null; // The native entity may have disappeared during a previous await.
  }
}

function isWithin(origin, target, radius) {
  // A local item interaction isn't a long-range world query.
  if (!Number.isFinite(radius) || radius <= 0 || radius > 100 || !origin || !target) return false;
  const a = readPoint(origin, origin.dimension), b = readPoint(target, target.dimension);
  return Boolean(a && b && a.dimension === b.dimension &&
    (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2 <= radius ** 2);
}

module.exports = { interactionOrigin, isWithin };
