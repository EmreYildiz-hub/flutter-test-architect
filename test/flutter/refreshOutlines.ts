/* eslint-disable no-console */
/** Regenerates test/fixtures/outlines/*.json from samples/ with the real analyzer helper. */
import { existsSync, mkdirSync, mkdtempSync, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findFlutterSdk, prepareHelper, runHelper } from '../../src/helper/analyzerHelper';

const repo = resolve(__dirname, '..', '..', '..');

async function main(): Promise<void> {
  const sdk = findFlutterSdk(process.env['FLUTTER_ROOT']);
  if (sdk === undefined) {
    throw new Error('Flutter SDK not found');
  }
  const helper = await prepareHelper(join(repo, 'analyzer_helper'), mkdtempSync(join(tmpdir(), 'fta-outlines-')), sdk, console.log);
  const out = join(repo, 'test', 'fixtures', 'outlines');
  mkdirSync(out, { recursive: true });
  for (const sample of await fs.readdir(join(repo, 'samples'))) {
    const dir = join(repo, 'samples', sample);
    if (!existsSync(join(dir, 'pubspec.yaml'))) {
      continue;
    }
    const outline = await runHelper(sdk, helper, dir);
    await fs.writeFile(join(out, `${sample}.json`), `${JSON.stringify(outline, null, 1)}\n`);
    await fs.copyFile(join(dir, 'pubspec.yaml'), join(out, `${sample}.pubspec.yaml`));
    console.log(`${sample}: ${outline.files.length} files`);
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
