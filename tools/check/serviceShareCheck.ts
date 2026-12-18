import { strict as assert } from 'node:assert';
import { CHUNK_SIZE } from '../../src/core/constants';
import { World } from '../../src/world/world';
import { Build } from '../../src/world/build';
import { ServiceField } from '../../src/sim/services';
import { FAC_FIRE, FACILITY_SPECS } from '../../src/sim/facilities';
import { FAC_INCINERATOR } from '../../src/sim/config/sanitation';

/**
 * 2026-12-17 버그: 소방서 두 채를 붙여 지으면 한 채만 일했다.
 * 담당을 "가장 가까운 시설 하나"로 정하고 동률은 먼저 지은 쪽이 다 가져갔기 때문.
 * 이제 범위가 겹치는 시설(최대 3곳)이 정원에 비례해 나눠 맡는다.
 */
const world = new World(0);
const x = world.baseCx * CHUNK_SIZE + 4;
const y = world.baseCy * CHUNK_SIZE + 12;
for (let dx = 0; dx <= 24; dx++) world.setBuild(x + dx, y, Build.Road, false);
const span = FACILITY_SPECS[FAC_FIRE].span;
world.placeFacility(x, y + 1, FAC_FIRE, 0);
world.placeFacility(x + span, y + 1, FAC_FIRE, 0); // 바로 옆에 붙임
const s = new ServiceField();
s.rebuild(world);
const fires = s.facilityList().filter((f) => f.kind === FAC_FIRE);
assert.equal(fires.length, 2);

// 길 건너편 건물 20채(소방은 건물 수로 센다)
const settle = () => {
  for (let i = 0; i < 80; i++) {
    for (let dx = 0; dx < 20; dx++) s.accrueLoad(x + dx, y - 1, 1, 10);
    s.settleLoads();
  }
};
settle();
const [a, b] = fires.map((f) => s.loadOf(f.index));
console.log(`  붙은 소방서 두 채 부하: ${a.toFixed(1)} / ${b.toFixed(1)}`);
assert.ok(Math.abs(a + b - 20) < 0.5, '전체 부하 보존');
assert.ok(a > 8 && b > 8, '두 채가 모두 일한다');
assert.ok(s.sharesFor(x + 3, y - 1, 1, FAC_FIRE).length === 2);

// 한 채 정전 → 남은 한 채가 다 맡는다
s.power = { supplyAt: (tx) => (tx === fires[1].tx ? 0 : 1) };
settle();
assert.ok(s.loadOf(fires[0].index) > 19.5 && s.loadOf(fires[1].index) < 0.5, '정전 시설은 몫 0');
s.power = null;

// 범위 밖 건물은 여전히 커버 안 됨
assert.equal(s.sharesFor(x + 200, y - 1, 1, FAC_FIRE).length, 0);
// 쓰레기: 거리와 상관없이 도로로 이어지기만 하면 맡는다(테오타운 방식).
const w2 = new World(0);
const ax = w2.baseCx * CHUNK_SIZE + 2;
const ay = w2.baseCy * CHUNK_SIZE + 40;
for (let dx = 0; dx <= 110; dx++) w2.setBuild(ax + dx, ay, Build.Road, false);
w2.placeFacility(ax, ay + 1, FAC_INCINERATOR, 0);
const s2 = new ServiceField();
s2.rebuild(w2);
const far = ax + 100; // 시설 반경(64칸)보다 훨씬 멀다
assert.ok(100 > FACILITY_SPECS[FAC_INCINERATOR].range);
assert.equal(
  s2.sharesFor(far, ay - 1, 1, FAC_INCINERATOR).length,
  1,
  '멀어도 이어져 있으면 쓰레기 수거',
);
assert.equal(s2.sharesFor(far, ay - 1, 1, FAC_FIRE).length, 0, '소방은 여전히 거리 제한');
w2.setBuild(ax + 50, ay, Build.None, false);
s2.rebuild(w2);
assert.equal(s2.sharesFor(far, ay - 1, 1, FAC_INCINERATOR).length, 0, '도로가 끊기면 수거 안 됨');
console.log('  쓰레기: 100칸 떨어져도 도로로 이어지면 수거, 끊기면 안 됨');
console.log('Service share passed: adjacent stations split load, outage shifts load, range kept.');
