import { parse } from 'yaml';

export interface Pubspec {
  readonly name: string;
  readonly dependencies: ReadonlyMap<string, string>;
  readonly devDependencies: ReadonlyMap<string, string>;
  readonly isFlutter: boolean;
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function constraintOf(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }
  if (isMap(value)) {
    if (typeof value['sdk'] === 'string') {
      return `sdk:${value['sdk']}`;
    }
    if ('path' in value) {
      return 'path';
    }
    if ('git' in value) {
      return 'git';
    }
    if (typeof value['version'] === 'string') {
      return value['version'];
    }
  }
  return 'any';
}

function deps(value: unknown): Map<string, string> {
  const result = new Map<string, string>();
  if (isMap(value)) {
    for (const [name, spec] of Object.entries(value)) {
      result.set(name, constraintOf(spec));
    }
  }
  return result;
}

export function parsePubspec(text: string): Pubspec {
  const doc: unknown = parse(text);
  if (!isMap(doc) || typeof doc['name'] !== 'string') {
    throw new Error('pubspec.yaml has no name');
  }
  const dependencies = deps(doc['dependencies']);
  return {
    name: doc['name'],
    dependencies,
    devDependencies: deps(doc['dev_dependencies']),
    isFlutter: dependencies.get('flutter') === 'sdk:flutter',
  };
}

/** Resolved package versions from `pubspec.lock` (name → version). */
export function parseLockVersions(text: string): Map<string, string> {
  const result = new Map<string, string>();
  const doc: unknown = parse(text);
  if (!isMap(doc) || !isMap(doc['packages'])) {
    return result;
  }
  for (const [name, entry] of Object.entries(doc['packages'])) {
    if (isMap(entry) && typeof entry['version'] === 'string') {
      result.set(name, entry['version']);
    }
  }
  return result;
}

/** Major version from a lock version (`3.5.0` → 3) or a constraint (`^2.6.1` → 2). */
export function majorVersion(version: string | undefined): number | undefined {
  if (version === undefined) {
    return undefined;
  }
  const m = /(\d+)\.(\d+)/.exec(version);
  if (!m) {
    return undefined;
  }
  const major = Number(m[1]);
  return major === 0 ? Number(m[2]) / 100 : major;
}
