/**
 * Stable API for companion extensions. Everything in and out is plain JSON.
 *
 * It is made for remote use, so it never opens a question on this computer and
 * never overwrites a file: existing tests are reported in `skipped`. Packages
 * are added only when `addPackages` is set; otherwise the tests are written
 * with hand-written fakes that need none.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ProjectMap } from '../core/projectMap';
import { parseTestReport, type TestFailure } from '../core/testReport';
import { defaultOptions, generateTest, missingDevPackages, packageFreeOptions, type GeneratedTest, type GenOptions, type MockStyle } from '../generators';
import { run } from '../helper/analyzerHelper';
import { addDevPackages } from '../vscode/commands';
import { kindLabel } from '../vscode/projectMapView';
import type { ProjectService, ProjectState } from '../vscode/projectService';

const TEST_TIME_LIMIT_MS = 15 * 60_000;
const MAX_FAILURES = 50;
const MAX_MESSAGE = 2000;

export interface FlutterTestArchitectV1 {
  readonly version: 1;
  projects(): Promise<ApiProject[]>;
  classes(projectId: string): Promise<ApiClass[]>;
  /** What `generate` would do. Writes nothing. */
  preview(projectId: string, target: ApiTarget): Promise<ApiPreview>;
  generate(projectId: string, target: ApiTarget, options?: { readonly addPackages?: boolean }): Promise<ApiGenerated>;
  /** Runs the tests of one class, or all tests when `classId` is left out. Can take minutes. */
  run(projectId: string, classId?: string): Promise<ApiRun>;
}

/** Class ids from `classes`, or every class without a test. */
export type ApiTarget = 'missing' | readonly string[];

export interface ApiProject {
  readonly id: string;
  readonly name: string;
  readonly total: number;
  readonly untested: number;
  /** Why the project could not be read, when that is the case. */
  readonly error?: string;
}

export interface ApiClass {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly feature?: string;
  readonly file: string;
  readonly tests: readonly string[];
}

export interface ApiPreview {
  readonly create: readonly string[];
  readonly skipped: readonly string[];
  /** Packages `addPackages` would add to dev_dependencies. */
  readonly missingPackages: readonly string[];
}

export interface ApiGenerated {
  readonly written: readonly string[];
  readonly scenarios: number;
  /** Files that already existed; they are untouched. */
  readonly skipped: readonly string[];
  readonly failed: readonly { readonly name: string; readonly message: string }[];
  readonly addedPackages: readonly string[];
  /** What to review in the written tests. */
  readonly notes: readonly string[];
}

export interface ApiRun {
  readonly ok: boolean;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly seconds: number;
  /** At most 50, with project-relative files. */
  readonly failures: readonly TestFailure[];
  /** Why there is no result, e.g. no tests, or the time limit. */
  readonly error?: string;
}

export type ApiErrorCode = 'projectMissing' | 'classMissing' | 'noTest' | 'busy';

/** `message` is localized and can be shown as is. */
export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface Batch {
  readonly tests: readonly GeneratedTest[];
  readonly failed: ApiGenerated['failed'];
}

export function createApiV1(service: ProjectService, ready: Promise<void>): FlutterTestArchitectV1 {
  const busy = new Set<string>();

  const find = async (id: string): Promise<ProjectState> => {
    await ready;
    const project = service.list().find((p) => p.root === id);
    if (project === undefined) {
      throw new ApiError('projectMissing', vscode.l10n.t('This Flutter project is not open any more.'));
    }
    return project;
  };

  /** Re-analyzes first, so the answer matches the files on disk. */
  const load = async (id: string): Promise<{ readonly root: string; readonly map: ProjectMap }> => {
    const project = (await service.refresh((await find(id)).root)) ?? (await find(id));
    if (project.error !== undefined || project.map === undefined) {
      throw new Error(project.error ?? vscode.l10n.t('The project map is not ready yet.'));
    }
    return { root: project.root, map: project.map };
  };

  /** One job per project at a time; a second request fails at once. */
  const exclusive = async <T>(id: string, action: () => Promise<T>): Promise<T> => {
    if (busy.has(id)) {
      throw new ApiError('busy', vscode.l10n.t('Another operation is still running in this project.'));
    }
    busy.add(id);
    try {
      return await action();
    } finally {
      busy.delete(id);
    }
  };

  const itemOf = (map: ProjectMap, classId: string) => {
    const item = map.items.find((i) => i.id === classId);
    if (item === undefined) {
      throw new ApiError('classMissing', vscode.l10n.t('This class is not in the project any more.'));
    }
    return item;
  };

  const build = (map: ProjectMap, target: ApiTarget, options: GenOptions): Batch => {
    const items = target === 'missing' ? map.items.filter((i) => i.tests.length === 0) : [...new Set(target)].map((id) => itemOf(map, id));
    const tests: GeneratedTest[] = [];
    const failed: { name: string; message: string }[] = [];
    for (const item of items) {
      try {
        tests.push(generateTest(map, item, options));
      } catch (e) {
        failed.push({ name: item.name, message: e instanceof Error ? e.message : String(e) });
      }
    }
    return { tests, failed };
  };

  const preferredOptions = (map: ProjectMap): GenOptions =>
    defaultOptions(map, vscode.workspace.getConfiguration('flutterTestArchitect').get<'auto' | MockStyle>('mockStyle') ?? 'auto');

  return {
    version: 1,
    projects: async () => {
      await ready;
      return service.list().map((p) => ({
        id: p.root,
        name: p.name,
        total: p.map?.items.length ?? 0,
        untested: p.map?.items.filter((i) => i.tests.length === 0).length ?? 0,
        ...(p.error !== undefined && { error: p.error }),
      }));
    },

    classes: async (id) => {
      const { map } = await load(id);
      return map.items.map((i) => ({
        id: i.id,
        name: i.name,
        kind: kindLabel(i.kind),
        ...(i.feature !== undefined && { feature: i.feature }),
        file: i.file,
        tests: i.tests,
      }));
    },

    preview: async (id, target) => {
      const { root, map } = await load(id);
      const { tests } = build(map, target, preferredOptions(map));
      const create: string[] = [];
      const skipped: string[] = [];
      for (const file of new Set(tests.map((t) => t.path))) {
        ((await exists(path.join(root, file))) ? skipped : create).push(file);
      }
      const pending = tests.filter((t) => create.includes(t.path));
      return { create, skipped, missingPackages: missingDevPackages(map, pending) };
    },

    generate: (id, target, options) =>
      exclusive(id, async () => {
        const { root, map } = await load(id);
        let batch = build(map, target, preferredOptions(map));
        const pending: GeneratedTest[] = [];
        for (const test of batch.tests) {
          if (!(await exists(path.join(root, test.path)))) {
            pending.push(test);
          }
        }
        const missing = missingDevPackages(map, pending);
        let addedPackages: readonly string[] = [];
        if (missing.length > 0) {
          if (options?.addPackages === true) {
            await addDevPackages(service, root, missing);
            addedPackages = missing;
          } else {
            batch = build(map, target, packageFreeOptions(map));
          }
        }
        const written: GeneratedTest[] = [];
        const skipped: string[] = [];
        const failed = [...batch.failed];
        for (const test of batch.tests) {
          const file = path.join(root, test.path);
          try {
            await fs.mkdir(path.dirname(file), { recursive: true });
            // 'wx' fails on an existing file, even one created a moment ago.
            await fs.writeFile(file, test.content, { encoding: 'utf8', flag: 'wx' });
            written.push(test);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
              skipped.push(test.path);
            } else {
              failed.push({ name: test.path, message: e instanceof Error ? e.message : String(e) });
            }
          }
        }
        service.log.appendLine(`api: wrote ${written.length} test file(s), kept ${skipped.length}, failed ${failed.length}`);
        await service.refresh(root);
        return {
          written: written.map((t) => t.path),
          scenarios: written.reduce((n, t) => n + t.scenarios.length, 0),
          skipped,
          failed,
          addedPackages,
          notes: [...new Set(written.flatMap((t) => t.notes))],
        };
      }),

    run: (id, classId) =>
      exclusive(id, async () => {
        const { root, map } = await load(id);
        const files = classId === undefined ? [] : itemOf(map, classId).tests;
        if (classId !== undefined && files.length === 0) {
          throw new ApiError('noTest', vscode.l10n.t('This class has no test yet.'));
        }
        const started = Date.now();
        const result = await run(service.sdkOrThrow().flutter, ['test', '--machine', ...files], root, TEST_TIME_LIMIT_MS);
        const seconds = Math.round((Date.now() - started) / 1000);
        const report = parseTestReport(result.stdout);
        service.log.appendLine(`api: flutter test ${files.join(' ')} → ${report.passed} passed, ${report.failed} failed (${seconds} s)`);
        const ok = report.ok && result.code === 0;
        // Flutter reports real paths; the project may be open through a symbolic link.
        const realRoot = await fs.realpath(root);
        return {
          ok,
          passed: report.passed,
          failed: report.failed,
          skipped: report.skipped,
          seconds,
          failures: report.failures.slice(0, MAX_FAILURES).map((f) => ({
            name: f.name,
            file: path.isAbsolute(f.file) ? path.relative(realRoot, f.file).split(path.sep).join('/') : f.file,
            message: f.message.slice(0, MAX_MESSAGE),
          })),
          ...(!ok && report.failed === 0 && { error: problem(result.stderr, report.finished, Date.now() - started >= TEST_TIME_LIMIT_MS) }),
        };
      }),
  };
}

async function exists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}

function problem(stderr: string, finished: boolean, timedOut: boolean): string {
  if (timedOut) {
    return vscode.l10n.t('The tests did not finish within 15 minutes.');
  }
  const detail = stderr.trim().split('\n').slice(-6).join('\n').slice(0, MAX_MESSAGE);
  if (detail !== '') {
    return detail;
  }
  return finished ? vscode.l10n.t('No tests were run.') : vscode.l10n.t('The test run stopped before it finished.');
}
