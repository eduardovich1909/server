'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { interactionOrigin, isWithin } = require('../packages/rp/inventory/world-proximity');

test('interaction reads a plain server-side snapshot of a living player on foot', () => {
  const position = { x: 10, y: 20, z: 30 };
  const player = { health: 100, vehicle: null, dimension: 2, position };
  const origin = interactionOrigin(player);
  position.x = 999;
  assert.deepEqual(origin, { x: 10, y: 20, z: 30, dimension: 2 });
  for (const bad of [
    null, { ...player, vehicle: {} }, { ...player, health: 0 },
    { ...player, health: Infinity }, { ...player, dimension: -1 },
    { ...player, dimension: '2' }, { ...player, dimension: undefined },
    { ...player, position: { x: 1, y: 2, z: NaN } },
    { ...player, get position() { throw new Error('Entity gone'); } }
  ]) assert.equal(interactionOrigin(bad), null);
});

test('world proximity requires same dimension and true 3D range including boundary', () => {
  const origin = { x: 10, y: 20, z: 30, dimension: 2 };
  assert.equal(isWithin(origin, { ...origin, z: 33 }, 3), true);
  assert.equal(isWithin(origin, { ...origin, z: 33.01 }, 3), false);
  assert.equal(isWithin(origin, { ...origin, x: 12, y: 22, z: 32 }, 3), false);
  assert.equal(isWithin(origin, { ...origin, dimension: 1 }, 3), false);
  assert.equal(isWithin(origin, { x: 10, y: 20, z: 30 }, 3), false);
  for (const radius of [-3, Infinity, NaN, 0, '3', Number.MAX_VALUE])
    assert.equal(isWithin(origin, origin, radius), false);
  assert.equal(isWithin(null, origin, 3), false);
  assert.equal(isWithin(origin, { ...origin, z: NaN }, 3), false);
});
