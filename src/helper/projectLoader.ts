/** Reads a Flutter project from disk and builds its project map. */
import { existsSync, promises as fs } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { ProjectOutline } from '../core/outline';
import { buildProjectMap, type ProjectMap, type TestFile } from '../core/projectMap';
import { parseLockVersions, parsePubspec } from '../core/pubspec';
import { detectStack, parseFlutterArchitectConfig, type FlutterArchitectConfig } from '../core/stack';

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await fs.readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

async function listDart(root: string, dir: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(join(root, dir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const rel = dir === '' ? e.name : `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (!e.name.startsWith('.') && e.name !== 'build') {
        await listDart(root, rel, out);
      }
    } else if (e.name.endsWith('.dart')) {
      out.push(rel);
    }
  }
}

export async function readTestFiles(root: string): Promise<TestFile[]> {
  const paths: string[] = [];
  for (const dir of ['test', 'integration_test', 'patrol_test']) {
    await listDart(root, dir, paths);
  }
  return Promise.all(paths.map(async (path) => ({ path, content: (await readOptional(join(root, path))) ?? '' })));
}

export function relativePath(root: string, file: string): string {
  return relative(root, file).split(sep).join('/');
}

export interface LoadedProject {
  readonly root: string;
  readonly map: ProjectMap;
  readonly config?: FlutterArchitectConfig;
}

export async function loadProject(root: string, analyze: (root: string) => Promise<ProjectOutline>): Promise<LoadedProject> {
  const pubspecText = await readOptional(join(root, 'pubspec.yaml'));
  if (pubspecText === undefined) {
    throw new Error(`No pubspec.yaml in ${root}`);
  }
  const pubspec = parsePubspec(pubspecText);
  const lockText = await readOptional(join(root, 'pubspec.lock'));
  const configText = await readOptional(join(root, '.flutter_architect', 'config.json'));
  const config = configText === undefined ? undefined : parseFlutterArchitectConfig(configText);
  const stack = detectStack(pubspec, {
    ...(lockText === undefined ? {} : { lockVersions: parseLockVersions(lockText) }),
    ...(config === undefined ? {} : { config }),
  });
  const [outline, tests] = await Promise.all([analyze(root), readTestFiles(root)]);
  const map = buildProjectMap(outline, stack, tests, config?.architecture);
  return { root, map, ...(config === undefined ? {} : { config }) };
}

export function hasPubspec(dir: string): boolean {
  return existsSync(join(dir, 'pubspec.yaml'));
}
