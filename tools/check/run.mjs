import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const checks = {
  natureConstruction: 'tools/check/natureConstructionCheck.ts',
  balance: 'tools/check/balanceCheck.ts',
  alertRender: 'tools/check/alertRenderCheck.ts',
  alertsPollution: 'tools/check/alertsPollutionCheck.ts',
  dailyLife: 'tools/check/dailyLifeCheck.ts',
  metro: 'tools/check/metroCheck.ts',
  signalPolicy: 'tools/check/signalPolicyCheck.ts',
  movingPixel: 'tools/check/movingPixelCheck.ts',
  money: 'tools/check/moneyCheck.ts',
  minimapPointer: 'tools/check/minimapPointerCheck.ts',
  gameUi: 'tools/check/gameUiCheck.ts',
  facilityDetails: 'tools/check/facilityDetailsCheck.ts',
  footprints: 'tools/check/buildingFootprintCheck.mjs',
  vehicleScene: 'tools/check/vehicleSceneCheck.ts',
  terrainScene: 'tools/check/terrainSceneCheck.ts',
  pixel: 'tools/check/pixelArtCheck.ts',
  visual: 'tools/check/visualRegressionCheck.ts',
  advice: 'tools/check/cityAdviceCheck.ts',
  surface: 'tools/check/surfaceArtCheck.ts',
  candidate: 'tools/check/legacyBuildingCandidatesCheck.ts',
  variants: 'tools/check/buildingVariantCheck.ts',
  infrastructure: 'tools/check/terrainInfrastructureCheck.ts',
  policies: 'tools/check/policySanitationCheck.ts',
  power: 'tools/check/powerCheck.ts',
  water: 'tools/check/waterCheck.ts',
  progression: 'tools/check/progressionCheck.ts',
  placement: 'tools/check/placementCheck.ts',
  service: 'tools/check/serviceCheck.ts',
  serviceShare: 'tools/check/serviceShareCheck.ts',
  bridge: 'tools/check/bridgeCheck.ts',
  traffic: 'tools/check/trafficCheck.ts',
  lane: 'tools/check/laneCheck.ts',
  sim: 'tools/simcheck.ts',
  disaster: 'tools/check/disasterCheck.ts',
  atlas: 'tools/check/facilityAtlasCheck.ts',
  special: 'tools/check/specialFacilityCheck.ts',
  transport: 'tools/check/transportHubCheck.ts',
  structure: 'tools/check/structureCheck.ts',
  citygen: 'tools/check/cityGenCheck.ts',
  pick: 'tools/check/pickCheck.ts',
  continent: 'tools/check/continentCheck.ts',
  food: 'tools/check/foodCheck.ts',
  pace: 'tools/check/paceCheck.ts',
  economy: 'tools/check/economyCheck.ts',
  territory: 'tools/check/territoryCheck.ts',
  resources: 'tools/check/resourceCheck.ts',
  multiplayer: 'tools/check/multiplayerCheck.ts',
  military: 'tools/check/militaryCheck.ts',
  war: 'tools/check/warCheck.ts',
  warSession: 'tools/check/warSessionCheck.ts',
  military6: 'tools/check/military6Check.ts',
  multiFront: 'tools/check/multiFrontCheck.ts',
  coalition: 'tools/check/coalitionCheck.ts',
  inflow: 'tools/check/inflowCheck.ts',
  autoBuild: 'tools/check/autoBuildCheck.ts',
};
mkdirSync('.check', { recursive: true });
for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(checks)) {
  if (!checks[name]) throw new Error(`Unknown check: ${name}`);
  const outfile = resolve('.check', `${name}.mjs`);
  await build({
    entryPoints: [checks[name]],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    alias:
      name === 'alertRender'
        ? {}
        : name === 'warSession' || name === 'coalition' || name === 'multiFront'
          ? {
              'pixi.js': resolve('tools/check/stub-pixi.ts'),
              // 전쟁 연결 점검: Firestore 를 메모리 가짜로 바꿔 두 기기를 한 프로세스에서 돌린다.
              'firebase/app': resolve('tools/check/fakeFirebase.ts'),
              'firebase/auth': resolve('tools/check/fakeFirebase.ts'),
              'firebase/firestore': resolve('tools/check/fakeFirebase.ts'),
            }
          : { 'pixi.js': resolve('tools/check/stub-pixi.ts') },
    define:
      name === 'warSession' || name === 'coalition' || name === 'multiFront'
        ? {
            'import.meta.env': JSON.stringify({
              VITE_FIREBASE_API_KEY: 'x',
              VITE_FIREBASE_AUTH_DOMAIN: 'x',
              VITE_FIREBASE_PROJECT_ID: 'x',
              VITE_FIREBASE_APP_ID: 'x',
            }),
          }
        : {},
    external: ['@napi-rs/canvas', ...(name === 'alertRender' ? ['pixi.js'] : [])],
    logLevel: 'warning',
  });
  const result = spawnSync(process.execPath, [outfile], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
