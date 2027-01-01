/* eslint-disable no-console */
/**
 * End-to-end check: for every sample project, build the project map with the
 * real Dart analyzer helper, generate a test for every item, add the missing
 * dev_dependencies and run `flutter test`. Runs in temporary copies.
 *
 *   npm run test:flutter                 # mocktail + bloc_test
 *   FTA_MODE=fakes npm run test:flutter  # hand-written fakes, no bloc_test
 *   FTA_SAMPLES=bloc_clean_app npm run test:flutter
 */
import { cpSync, existsSync, mkdtempSync, promises as fs, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { defaultOptions, generateTest, missingDevPackages, type GeneratedTest } from '../../src/generators';
import { findFlutterSdk, prepareHelper, run, runHelper } from '../../src/helper/analyzerHelper';
import { loadProject } from '../../src/helper/projectLoader';

const repo = resolve(__dirname, '..', '..', '..');
const samplesDir = join(repo, 'samples');

async function main(): Promise<void> {
  const sdk = findFlutterSdk(process.env['FLUTTER_ROOT']);
  if (sdk === undefined) {
    throw new Error('Flutter SDK not found');
  }
  const work = mkdtempSync(join(tmpdir(), 'fta-verify-'));
  const helper = await prepareHelper(join(repo, 'analyzer_helper'), join(work, 'storage'), sdk, console.log);
  const mode = process.env['FTA_MODE'] === 'fakes' ? 'fakes' : 'mocktail';
  const only = process.env['FTA_SAMPLES']?.split(',');
  const samples = (await fs.readdir(samplesDir)).filter((s) => existsSync(join(samplesDir, s, 'pubspec.yaml')) && (only === undefined || only.includes(s)));
  let failed = 0;
  for (const sample of samples) {
    const dir = join(work, sample);
    cpSync(join(samplesDir, sample), dir, { recursive: true, filter: (src) => !src.includes(`${sample}/build`) });
    const project = await loadProject(dir, (root) => runHelper(sdk, helper, root));
    const { map } = project;
    console.log(`\n=== ${sample}: ${map.layout.structure}; state=${map.stack.state.join('+') || 'none'}; network=${map.stack.network.join('+') || 'none'}; ${map.items.length} items, ${map.routes.length} routes`);
    for (const item of map.items) {
      console.log(`   ${item.kind.padEnd(14)} ${item.name.padEnd(24)} ${item.feature ?? '-'} ${item.tests.length > 0 ? 'tested' : 'no test'}`);
    }
    for (const r of map.routes) {
      console.log(`   route ${r.path} → ${r.widget ?? '?'}`);
    }
    const options = mode === 'fakes' ? { ...defaultOptions(map, 'fakes'), blocTest: false } : defaultOptions(map);
    const tests: GeneratedTest[] = [];
    for (const item of map.items) {
      try {
        const t = generateTest(map, item, options);
        tests.push(t);
        await fs.mkdir(dirname(join(dir, t.path)), { recursive: true });
        await fs.writeFile(join(dir, t.path), t.content);
      } catch (e) {
        failed++;
        console.error(`   ✘ generating ${item.name}: ${(e as Error).stack ?? String(e)}`);
      }
    }
    const missing = missingDevPackages(map, tests);
    if (missing.length > 0) {
      console.log(`   adding dev_dependencies: ${missing.join(', ')}`);
    }
    // The copy has no resolved packages yet and the tests run with --no-pub.
    const pub = await run(sdk.flutter, missing.length > 0 ? ['pub', 'add', '--dev', ...missing] : ['pub', 'get'], dir);
    if (pub.code !== 0) {
      throw new Error(pub.stderr || pub.stdout);
    }
    const result = await run(sdk.flutter, ['test', '--no-pub', '-r', 'expanded'], dir, 900_000);
    const summary = result.stdout.trim().split('\n').slice(-1)[0] ?? '';
    if (result.code === 0) {
      console.log(`   ✔ flutter test: ${summary}`);
    } else {
      failed++;
      console.log(`   ✘ flutter test failed:\n${result.stdout.split('\n').slice(-120).join('\n')}\n${result.stderr}`);
      console.log(`   (kept ${dir})`);
    }
  }
  if (failed === 0 && process.env['FTA_KEEP'] === undefined) {
    rmSync(work, { recursive: true, force: true });
  } else {
    console.log(`work dir: ${work}`);
  }
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
