import assert from 'node:assert/strict';
import { AssignmentTable } from '../../src/sim/assignment';
import { CongestionMap } from '../../src/sim/congestion';
import { MacroSim } from '../../src/sim/macro';
import { applyAutoBuild, planAutoBuild } from '../../src/sim/autoBuild';
import { CHUNK_SIZE } from '../../src/core/constants';
import { MS_PER_TICK } from '../../src/sim/simConstants';
import { Tools } from '../../src/ui/tools';
import { Build } from '../../src/world/build';
import { Terrain } from '../../src/world/terrain';
import { World } from '../../src/world/world';

/**
 * 자동 건설 점검: 빈 청크 2×2 를 고르면 기존 도로와 이어진 도로망·지구·기반시설이 깔리고,
 * 시설이 완공된 뒤 사람이 들어와 전기·물·하수·통근 문제 없이 돌아가는가.
 */
function setup(opts: { river?: boolean; hills?: boolean } = {}) {
  const world = new World();
  const dug = new Set<string>();
  world.setTile = (tx: number, ty: number) => void dug.add(`${tx},${ty}`);
  world.getTile = (tx: number, ty: number) =>
    dug.has(`${tx},${ty}`) || (opts.river && tx >= 300 && tx <= 301)
      ? Terrain.WaterShallow
      : Terrain.Grass;
  world.sampleHeight = (tx: number, ty: number) =>
    // 언덕: 실제 지형처럼 평평한 단(段)이 한 칸씩 오르내린다.
    opts.hills
      ? Math.abs((Math.floor(tx / 13) % 4) - 2) + Math.abs((Math.floor(ty / 17) % 4) - 2)
      : 0;
  world.getHeight = world.sampleHeight;
  world.isExplored = () => true;
  const macro: any = { money: 5_000_000, population: 0, tick: 0, tickedAt: 1000 };
  const sim = new MacroSim(world, macro);
  Object.defineProperty(sim, 'cityLevel', { get: () => 6, configurable: true });
  (sim.territory as any).isOwned = () => true;
  const tools = new Tools(world, { invalidateTile() {}, forceRedraw() {} } as any, sim);
  // 기존 도시에서 구역 테두리까지 오는 도로 한 줄.
  const x0 = 8 * CHUNK_SIZE;
  tools.setTool('road');
  tools.tapTile(x0 - 20, 8 * CHUNK_SIZE + 10);
  tools.tapTile(x0 - 1, 8 * CHUNK_SIZE + 10);
  tools.confirmPlacement();
  sim.attachTraffic(new CongestionMap(), new AssignmentTable());
  sim.primeCatchup(1000);
  return { world, sim, macro, tools };
}

{
  // 도구 경로: 청크 두 개를 찍으면 요약에 견적이 나오고, ✓ 로 짓는다.
  const { world, sim, macro, tools } = setup();
  tools.setTool('autoBuild');
  tools.tapTile(8 * CHUNK_SIZE + 5, 8 * CHUNK_SIZE + 5);
  tools.tapTile(9 * CHUNK_SIZE + 5, 8 * CHUNK_SIZE + 20);
  const sum = tools.summary();
  assert.ok(sum.active && sum.canConfirm, sum.detail);
  assert.ok(sum.title.includes('2청크'), sum.title);
  const before = macro.money;
  tools.confirmPlacement();
  assert.ok(macro.money < before, '돈이 나가야 합니다');
  assert.ok(sim.construction.jobs.length > 0, '시설 공사가 시작돼야 합니다');
  assert.equal(world.getBuild(8 * CHUNK_SIZE + 3, 8 * CHUNK_SIZE + 10), Build.Road);
  // 이미 지은 청크는 다시 못 고른다.
  tools.tapTile(8 * CHUNK_SIZE + 5, 8 * CHUNK_SIZE + 5);
  tools.tapTile(8 * CHUNK_SIZE + 6, 8 * CHUNK_SIZE + 6);
  assert.ok(!tools.summary().canConfirm);
  console.log(`  OK   도구: ${sum.title} · ${sum.detail}`);
  // 레벨이 모자라면 못 쓴다.
  Object.defineProperty(sim, 'cityLevel', { get: () => 5 });
  tools.tapTile(9 * CHUNK_SIZE + 5, 9 * CHUNK_SIZE + 5);
  tools.tapTile(9 * CHUNK_SIZE + 6, 9 * CHUNK_SIZE + 6);
  assert.ok(!tools.summary().canConfirm);
  tools.cancelPlacement();
}

{
  // 안정된 땅에서만: 최근 전쟁터(24시간)·전선(전쟁 중 적 부대·점령지·적 영토 근처)은 안 된다.
  const { world, sim } = setup();
  const rect = { cx0: 8, cy0: 8, cx1: 8, cy1: 8 };
  const now = Date.now();
  sim.state.warScars = { '10,9': now - 3_600_000 };
  let plan = planAutoBuild(world, sim, rect);
  assert.ok(!plan.ok && plan.chunks[0].problem.startsWith('최근 전쟁터'), plan.chunks[0].problem);
  assert.match(plan.chunks[0].problem, /23시간 뒤 안정/);
  sim.state.warScars = { '10,9': now - 25 * 3_600_000 };
  assert.ok(planAutoBuild(world, sim, rect).ok, '24시간 지난 전쟁터는 다시 안정');
  sim.state.warScars = { '14,14': now };
  assert.ok(planAutoBuild(world, sim, rect).ok, '멀리 떨어진 전쟁터는 상관없음');
  const war: any = {
    enemy: {
      uid: 'e',
      units: [],
      owned: new Set<string>(),
      capital: new Set(),
      trenches: new Set(),
      urban: new Set(),
    },
    occupied: new Map<string, string>(),
    capitalProtected: true,
    paused: false,
  };
  sim.army.war = war;
  assert.ok(planAutoBuild(world, sim, rect).ok, '전쟁 중이어도 전선에서 먼 땅은 된다');
  war.enemy.units.push({ id: 'x', type: 'infantry', cx: 11, cy: 8, path: [], state: 'idle' });
  plan = planAutoBuild(world, sim, rect);
  assert.equal(plan.chunks[0].problem, '전선(적 부대 근처)');
  war.enemy.units.length = 0;
  war.enemy.owned.add('5,8');
  assert.equal(planAutoBuild(world, sim, rect).chunks[0].problem, '전선(적 영토와 맞닿음)');
  war.enemy.owned.clear();
  war.occupied.set('9,9', 'e');
  assert.equal(planAutoBuild(world, sim, rect).chunks[0].problem, '전선(점령지 근처)');
  sim.army.war = null;
  // 전투 사건이 전쟁터로 기록된다.
  delete sim.state.warScars;
  const { recordScars } = await import('../../src/sim/military/stability');
  recordScars(
    sim.state,
    [
      { type: 'engaged', key: '8,8' },
      { type: 'trained', unit: 'u' },
    ],
    now,
  );
  assert.deepEqual(Object.keys(sim.state.warScars ?? {}), ['8,8']);
  assert.ok(!planAutoBuild(world, sim, rect).ok);
  console.log('  OK   안정도: 최근 전쟁터 24시간·전선 3청크는 자동 건설 불가');
}

for (const [river, hills] of [
  [false, false],
  [true, false],
  [false, true],
] as const) {
  const { world, sim, macro } = setup({ river, hills });
  const rect = { cx0: 8, cy0: 8, cx1: 9, cy1: 9 };
  const plan = planAutoBuild(world, sim, rect);
  if (!plan.ok)
    console.log(
      '     실패',
      plan.reason,
      '도로',
      plan.roads.length,
      '시설',
      plan.facilities.length,
    );
  assert.ok(plan.ok, plan.reason);
  const kinds = new Map<number, number>();
  for (const f of plan.facilities) kinds.set(f.kind, (kinds.get(f.kind) ?? 0) + 1);
  const before = macro.money;
  const result = applyAutoBuild(world, sim, plan);
  assert.ok(result.ok, result.message);
  console.log('     ' + result.message);
  assert.equal(
    Math.round(before - macro.money),
    Math.round(plan.cost),
    '견적과 실제 비용이 같아야 합니다',
  );
  // 공사 즉시 완료
  for (const j of sim.construction.jobs) j.doneMs = j.workMs;
  sim.construction.update(Date.now());
  assert.equal(sim.construction.jobs.length, 0);
  const DAYS = Number(process.env.AUTO_DAYS ?? 60);
  for (let t = 1; t <= 24 * DAYS; t++) {
    sim.update(MS_PER_TICK, 0);
    if (process.env.AUTO_DAYS && t % (24 * 30) === 0)
      console.log(
        `     ${t / 24}일: 인구 ${Math.round(sim.stats.population)} 일자리 ${Math.round(sim.stats.jobs)} 건물 ${sim.stats.buildings} 입주 ${(sim.stats.occupancy * 100).toFixed(0)}%`,
      );
  }
  const s = sim.stats;
  if (process.env.AUTO_DEBUG) {
    const tally = new Map<string, number>();
    let rb = 0;
    const lv = [0, 0, 0];
    for (const pcl of world.developedParcels()) {
      if (!pcl.bld) continue;
      for (let i = 0; i < pcl.bld.length; i++) {
        const tx = pcl.cx * CHUNK_SIZE + (i % CHUNK_SIZE),
          ty = pcl.cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE);
        const info = world.buildingCovering(tx, ty);
        if (!info || info.kind !== null || info.tx !== tx || info.ty !== ty) continue;
        if (info.zone !== 0) continue;
        rb++;
        lv[info.level - 1]++;
        for (const a of sim.buildingAlerts(tx, ty)) tally.set(a, (tally.get(a) ?? 0) + 1);
      }
    }
    console.log(
      '     주거 건물',
      rb,
      '레벨',
      lv,
      '경고',
      JSON.stringify(Object.fromEntries(tally)),
    );
    console.log(
      '     tiers',
      JSON.stringify(s.tiers),
      'water',
      JSON.stringify((sim.water as any).summary ?? {}),
    );
  }
  const p = sim.power.summary;
  let zoneR = 0;
  for (const [, , z] of plan.zones) if (z === Build.ZoneR) zoneR++;
  console.log(
    `  ${hills ? '언덕' : river ? '강가' : '내륙'}: 도로 ${plan.roads.length} · 지구 ${plan.zones.length}(주거 ${zoneR}) · 시설 ${JSON.stringify(Object.fromEntries(kinds))} · 비용 ${Math.round(plan.cost)}`,
  );
  console.log(
    `     60일 뒤: 인구 ${Math.round(s.population)} · 건물 ${s.buildings} · 입주 ${(s.occupancy * 100).toFixed(0)}% · 미연결 ${s.strandedBuildings} · 통근불가 ${s.noCommuteBuildings} · 전기없음 ${p.unpoweredBuildings} · 전력 ${Math.round(p.demand)}/${Math.round(p.capacity)} · 환경 ${(s.environment * 100).toFixed(0)}% · 수지 ${Math.round(s.dailyIncome)}-${Math.round(s.dailyUpkeep)}`,
  );
  assert.ok(s.population > 1000, '사람이 들어와야 합니다');
  assert.equal(s.strandedBuildings, 0, '길에 안 닿은 건물이 없어야 합니다');
  assert.equal(s.noCommuteBuildings, 0, '오갈 곳 없는 건물이 없어야 합니다');
  assert.equal(p.unpoweredBuildings, 0, '전기가 다 들어와야 합니다');
}
console.log('AutoBuild passed: roads joined to the city, utilities and services working.');
