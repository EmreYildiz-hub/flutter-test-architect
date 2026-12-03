import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ProjectOutline } from '../../src/core/outline';
import { buildProjectMap, type MapItem, type ProjectMap, type TestFile } from '../../src/core/projectMap';
import { parsePubspec } from '../../src/core/pubspec';
import { detectStack } from '../../src/core/stack';

export const SAMPLES = ['bloc_clean_app', 'riverpod_app', 'provider_app', 'plain_app'] as const;
export type Sample = (typeof SAMPLES)[number];

const fixtures = resolve(__dirname, '..', '..', '..', 'test', 'fixtures', 'outlines');

export function loadOutline(sample: Sample): ProjectOutline {
  return JSON.parse(readFileSync(join(fixtures, `${sample}.json`), 'utf8')) as ProjectOutline;
}

export function loadMap(sample: Sample, tests: readonly TestFile[] = [], devPackages: readonly string[] = []): ProjectMap {
  let pubspecText = readFileSync(join(fixtures, `${sample}.pubspec.yaml`), 'utf8').replace(/\r\n/g, '\n');
  for (const p of devPackages) {
    pubspecText = pubspecText.replace('dev_dependencies:\n', `dev_dependencies:\n  ${p}: any\n`);
  }
  const stack = detectStack(parsePubspec(pubspecText), { lockVersions: new Map(sample === 'riverpod_app' ? [['riverpod', '3.5.0']] : []) });
  return buildProjectMap(loadOutline(sample), stack, tests);
}

export function item(map: ProjectMap, name: string): MapItem {
  const found = map.items.find((i) => i.name === name);
  if (found === undefined) {
    throw new Error(`${name} not in map: ${map.items.map((i) => i.name).join(', ')}`);
  }
  return found;
}
