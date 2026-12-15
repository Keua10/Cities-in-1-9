import assert from 'node:assert/strict';
import { AssignmentTable } from '../../src/sim/assignment';
import { CongestionMap } from '../../src/sim/congestion';
import { MacroSim } from '../../src/sim/macro';
import { FAC_SEPTIC, PIPE_SEWER } from '../../src/sim/config/water';
import { MS_PER_TICK, START_MONEY } from '../../src/sim/simConstants';
import { Tools } from '../../src/ui/tools';
import { Terrain } from '../../src/world/terrain';
import { World } from '../../src/world/world';

/**
 * 입주 점검: 튜토리얼과 같은 첫 동네(도로 12칸, 주거·상업 3줄, 공업, 풍력·펌프·상수관)에
 * 실제로 사람이 들어오는가.
 *
 * 예전에는 신축·재건축이 커서 하나를 나눠 써서, 도로에 닿은 주거 줄이 재건축 구간에
 * 걸리면 집이 한 채도 안 섰다(인구 0 고정).
 */
function town(septic = false) {
  const world = new World();
  world.getTile = () => Terrain.Grass;
  world.sampleHeight = () => 0;
  world.isExplored = () => true;
  const macro: any = { money: START_MONEY, population: 0, tick: 0, tickedAt: 1000 };
  const sim = new MacroSim(world, macro);
  const tools = new Tools(world, { invalidateTile() {}, forceRedraw() {} } as any, sim);
  const line = (tool: any, a: number[], b: number[]) => {
    tools.setTool(tool);
    tools.tapTile(a[0], a[1]);
    tools.tapTile(b[0], b[1]);
    tools.confirmPlacement();
  };
  const X = 40,
    Y = 40;
  line('road', [X, Y], [X + 11, Y]);
  line('zoneR', [X, Y - 3], [X + 5, Y - 1]);
  line('zoneC', [X + 6, Y - 3], [X + 11, Y - 1]);
  line('zoneI', [X + 8, Y + 1], [X + 11, Y + 3]);
  world.placeFacility(X, Y + 1, 11, 0);
  world.placeFacility(X + 3, Y + 1, 7, 0);
  line('waterPipe', [X, Y], [X + 11, Y]);
  if (septic) {
    // 강이 없는 땅: 정화조 + 도로 줄에 하수도관(상수관과 겹쳐 깐다).
    world.placeFacility(X + 12, Y - 1, FAC_SEPTIC, 0);
    line('sewerPipe', [X, Y], [X + 11, Y]);
  }
  sim.attachTraffic(new CongestionMap(), new AssignmentTable());
  sim.primeCatchup(1000);
  return sim;
}

{
  const sim = town();
  let firstDay = -1;
  for (let t = 1; t <= 24 * 40; t++) {
    sim.update(MS_PER_TICK, 0);
    if (firstDay < 0 && sim.stats.population > 0) firstDay = t / 24;
  }
  assert.ok(firstDay >= 0 && firstDay <= 3, `첫 주민이 3일 안에 와야 합니다 (실제 ${firstDay})`);
  assert.ok(sim.stats.population > 0, '유예가 끝난 뒤에도 사람이 남아야 합니다(하수 없음)');
  console.log(
    `  OK   첫 동네: ${firstDay.toFixed(2)}일째 첫 주민, 40일 뒤 ${Math.round(sim.stats.population)}명`,
  );
}
{
  const sim = town();
  sim.grantStartBoost();
  for (let t = 1; t <= 24; t++) sim.update(MS_PER_TICK, 0, MS_PER_TICK / 2);
  const boosted = sim.stats.buildings;
  const plain = town();
  for (let t = 1; t <= 24; t++) plain.update(MS_PER_TICK, 0, MS_PER_TICK / 2);
  assert.ok(boosted >= plain.stats.buildings, '버닝 중 신축이 더 빨라야 합니다');
  console.log(`  OK   첫날 건물: 버닝 ${boosted}채 / 기본 ${plain.stats.buildings}채`);
}
{
  // 정화조: 하천·전기 없이 돌고, 하수가 없을 때보다 사람이 더 찬다.
  const dry = town();
  const wet = town(true);
  for (let t = 1; t <= 24 * 40; t++) {
    dry.update(MS_PER_TICK, 0);
    wet.update(MS_PER_TICK, 0);
  }
  assert.ok(wet.water.hasActivePlant(PIPE_SEWER), '정화조가 하천 없이 가동돼야 합니다');
  assert.ok(
    wet.stats.population > dry.stats.population,
    `정화조가 있으면 더 차야 합니다 (${Math.round(wet.stats.population)} vs ${Math.round(dry.stats.population)})`,
  );
  console.log(
    `  OK   내륙 정화조: 40일 뒤 ${Math.round(wet.stats.population)}명 (하수 없음 ${Math.round(dry.stats.population)}명)`,
  );
}
console.log('Inflow passed: first residents arrive, start boost speeds up building.');
