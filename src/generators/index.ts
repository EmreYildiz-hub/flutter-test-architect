/** Entry point: picks the generator for a project-map item. */
import type { MapItem, ProjectMap } from '../core/projectMap';
import type { GeneratedTest } from './assemble';
import { generateBlocTest } from './blocTests';
import { generateChangeNotifierTest } from './changeNotifierTests';
import { GenContext, type GenOptions, type MockStyle } from './context';
import { generateModelTest } from './modelTests';
import { generateNotifierTest } from './notifierTests';
import { generateRepositoryTest } from './repositoryTests';
import { generateWidgetTest } from './widgetTests';

export type { GeneratedTest } from './assemble';
export type { GenOptions, MockStyle } from './context';

export function generateTest(map: ProjectMap, item: MapItem, options: GenOptions): GeneratedTest {
  const located = map.index.classes.get(item.name);
  if (located === undefined) {
    throw new Error(`Class ${item.name} is not in the project outline`);
  }
  const ctx = new GenContext(map, options);
  const cls = located.decl;
  switch (item.kind) {
    case 'bloc':
    case 'cubit':
      return generateBlocTest(ctx, item, cls);
    case 'notifier':
      return generateNotifierTest(ctx, item, cls);
    case 'changeNotifier':
    case 'getxController':
      return generateChangeNotifierTest(ctx, item, cls);
    case 'repository':
      return generateRepositoryTest(ctx, item, cls);
    case 'model':
    case 'entity':
      return generateModelTest(ctx, item, cls);
    case 'page':
    case 'widget':
      return generateWidgetTest(ctx, item, cls);
  }
}

/**
 * Default options from what the project already uses. `mocktail` and
 * `bloc_test` are preferred; the caller asks before adding them.
 */
export function defaultOptions(map: ProjectMap, preferred: 'auto' | MockStyle = 'auto'): GenOptions {
  const mock: MockStyle = preferred === 'auto' ? 'mocktail' : preferred;
  return { mock, blocTest: map.stack.state.includes('bloc') };
}

/** Options that need no package the project lacks. */
export function packageFreeOptions(map: ProjectMap): GenOptions {
  return { mock: map.stack.testing.mocktail ? 'mocktail' : 'fakes', blocTest: map.stack.testing.blocTest };
}

/** Packages a set of generated tests needs that the project lacks. */
export function missingDevPackages(map: ProjectMap, tests: readonly GeneratedTest[]): string[] {
  const needed = new Set(tests.flatMap((t) => t.devPackages));
  const present = new Set<string>();
  if (map.stack.testing.mocktail) {
    present.add('mocktail');
  }
  if (map.stack.testing.blocTest) {
    present.add('bloc_test');
  }
  return [...needed].filter((p) => !present.has(p)).sort();
}
