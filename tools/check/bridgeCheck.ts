import { strict as assert } from 'node:assert';
import { CHUNK_SIZE } from '../../src/core/constants';
import { World } from '../../src/world/world';
import {
  Build,
  BRIDGE_COST_MUL,
  BRIDGE_MAX_SPAN,
  canConnectRoads,
  canPlaceRoad,
  isBridge,
  roadCostAt,
} from '../../src/world/build';
import { Terrain } from '../../src/world/terrain';
import { COST_ROAD } from '../../src/sim/config/macro';

/** 물 위 도로 = 다리: 놓기·높이·곧게만·폭 한도·철거·값. */
const world = new World(0);
const x0 = world.baseCx * CHUNK_SIZE + 4;
const y0 = world.baseCy * CHUNK_SIZE + 10;
// 평평한 땅을 만들고, 그 가운데 남북으로 흐르는 폭 5칸 강을 판다.
for (let y = y0 - 6; y <= y0 + 6; y++)
  for (let x = x0; x <= x0 + 16; x++) {
    world.setHeight(x, y, 2);
    world.setTile(x, y, Terrain.Grass);
  }
for (let y = y0 - 6; y <= y0 + 6; y++)
  for (let x = x0 + 6; x <= x0 + 10; x++) {
    world.setHeight(x, y, 1);
    world.setTile(x, y, Terrain.WaterShallow);
  }

assert.ok(canPlaceRoad(world, x0 + 7, y0).ok, '물 위에도 도로(다리)를 놓을 수 있다');
assert.equal(roadCostAt(world, x0 + 7, y0), COST_ROAD * BRIDGE_COST_MUL);
assert.equal(roadCostAt(world, x0 + 2, y0), COST_ROAD);

// 동서로 강을 건너는 도로
let prev: [number, number] | null = null;
for (let x = x0 + 2; x <= x0 + 14; x++) {
  assert.ok(canPlaceRoad(world, x, y0).ok, `place ${x}`);
  world.setBuild(x, y0, Build.Road);
  if (prev) {
    const r = canConnectRoads(world, prev[0], prev[1], x, y0);
    assert.ok(r.ok, `connect ${x}: ${r.reason}`);
    world.connectRoads(prev[0], prev[1], x, y0);
  }
  prev = [x, y0];
}
for (let x = x0 + 6; x <= x0 + 10; x++) {
  assert.ok(isBridge(world, x, y0));
  assert.equal(world.sampleHeight(x, y0), 2, '상판은 수면보다 한 단 높다(둑과 같은 높이)');
}
assert.ok(
  world.roadsConnected(x0 + 5, y0, x0 + 6, y0) && world.roadsConnected(x0 + 10, y0, x0 + 11, y0),
);

// 다리 위에서 꺾기 금지
world.setBuild(x0 + 8, y0 + 1, Build.Road);
const turn = canConnectRoads(world, x0 + 8, y0, x0 + 8, y0 + 1);
assert.ok(!turn.ok && /꺾/.test(turn.reason), turn.reason);
world.setBuild(x0 + 8, y0 + 1, Build.None);
assert.equal(world.sampleHeight(x0 + 8, y0 + 1), 1, '걷어 낸 다리 칸은 수면 높이로 돌아온다');

// 너무 넓은 물(바다)은 못 건넌다
const sx = x0 + 40;
for (let y = y0 - 2; y <= y0 + 2; y++)
  for (let x = sx - BRIDGE_MAX_SPAN; x <= sx + BRIDGE_MAX_SPAN; x++)
    world.setTile(x, y, Terrain.WaterDeep);
for (let x = sx - BRIDGE_MAX_SPAN; x <= sx + BRIDGE_MAX_SPAN; x++)
  for (let y = y0 - BRIDGE_MAX_SPAN; y <= y0 + BRIDGE_MAX_SPAN; y++)
    world.setTile(x, y, Terrain.WaterDeep);
const wide = canPlaceRoad(world, sx, y0);
assert.ok(!wide.ok && /폭/.test(wide.reason), wide.reason);

// 철거하면 원래 수면 높이
world.setBuild(x0 + 7, y0, Build.None);
assert.equal(world.sampleHeight(x0 + 7, y0), 1);
console.log(
  'Bridge passed: water roads become straight raised bridges, span limit, demolish restores water.',
);
