/** Tests for provider's ChangeNotifiers (and GetX controllers). */
import { parseType, unwrapFuture } from '../core/dartTypes';
import type { ClassInfo } from '../core/outline';
import type { MapItem } from '../core/projectMap';
import { assemble, type GeneratedTest } from './assemble';
import type { GenContext } from './context';
import { constructorCall, dependenciesOf, depCalls, stubAll } from './deps';
import { Doubles } from './doubles';
import { SampleBuilder } from './samples';

const SKIP = new Set(['dispose', 'addListener', 'removeListener', 'notifyListeners', 'onInit', 'onReady', 'onClose', 'toString', 'update']);

export function generateChangeNotifierTest(ctx: GenContext, item: MapItem, cls: ClassInfo): GeneratedTest {
  const doubles = new Doubles(ctx);
  const samples = new SampleBuilder(ctx, (t) => doubles.create(t));
  doubles.samples = samples;
  const located = ctx.classNamed(cls.name);
  if (located !== undefined) {
    ctx.importClassFile(located.file);
  }
  const isChangeNotifier = item.kind === 'changeNotifier';
  const deps = dependenciesOf(ctx, cls, { httpAware: false });
  const doubleDeps = deps.filter((d) => d.kind === 'double');
  const build = constructorCall(cls, deps, samples);
  const allCalls = depCalls(cls.methods.flatMap((m) => m.body.calls ?? []), deps);
  const instance = 'notifier';

  const lines: string[] = [];
  for (const d of doubleDeps) {
    lines.push(`late ${doubles.classFor(d.type)} ${d.variable};`);
  }
  const setUp = [...doubleDeps.map((d) => `${d.variable} = ${doubles.create(d.type)};`), ...stubAll(doubles, samples, allCalls, () => undefined)];
  const scenarios: string[] = [];
  const body: string[] = [`group('${cls.name}', () {`];
  const create = [`final ${instance} = ${build};`, ...(isChangeNotifier ? [`addTearDown(${instance}.dispose);`] : [])];

  body.push(`  test('can be created', () {`, ...create.map((l) => `    ${l}`), `    expect(${instance}, isA<${cls.name}>());`, '  });');
  scenarios.push(`${cls.name}: create`);

  for (const m of cls.methods) {
    if (m.name.startsWith('_') || m.isStatic || m.isGetter || m.isSetter || m.isAbstract || SKIP.has(m.name)) {
      continue;
    }
    const args = m.params
      .filter((p) => p.isRequired)
      .map((p) => {
        const v = samples.value(p.type === '' ? 'dynamic' : p.type, p.name);
        return p.isNamed ? `${p.name}: ${v}` : v;
      })
      .join(', ');
    const isFuture = unwrapFuture(parseType(m.returnType ?? 'void')).isFuture || m.isAsync;
    const call = `${instance}.${m.name}(${args})`;
    const calls = depCalls(m.body.calls ?? [], deps);
    const notifies = isChangeNotifier && (m.body.localCalls ?? []).includes('notifyListeners');
    body.push('', `  test('${m.name} ${notifies ? 'notifies listeners' : 'runs'}', () async {`, ...create.map((l) => `    ${l}`));
    if (notifies) {
      body.push('    var notifications = 0;', `    ${instance}.addListener(() => notifications++);`);
    }
    body.push(isFuture ? `    await ${call};` : `    ${call};`);
    if (notifies) {
      body.push('    expect(notifications, greaterThan(0));');
    }
    body.push(...calls.filter((c) => !c.call.conditional && c.call.region !== 'catch').map((c) => `    ${doubles.verifyCalled(c.dep.variable, c.shape)}`), '  });');
    scenarios.push(`${cls.name}: ${m.name}`);

    const failing = [...calls].filter((c) => !c.call.conditional && c.call.region !== 'catch').sort((a, b) => a.call.offset - b.call.offset)[0];
    if (failing !== undefined && isFuture) {
      const handled = m.body.hasTry === true && m.body.catchThrows !== true && failing.call.region === 'try';
      body.push(
        '',
        `  test('${m.name} ${handled ? 'handles' : 'reports'} an error from ${failing.dep.variable}', () async {`,
        `    ${doubles.stubFailure(failing.dep.variable, failing.shape, failing.decl?.returnType ?? null, "Exception('error')")}`,
        ...create.map((l) => `    ${l}`),
        handled ? `    await expectLater(${call}, completes);` : `    await expectLater(() => ${call}, throwsA(${m.body.catchThrows === true ? 'anything' : 'isA<Exception>()'}));`,
        '  });',
      );
      scenarios.push(`${cls.name}: ${m.name} error`);
    }
  }
  body.push('});');

  const fallbacks = doubles.fallbackRegistrations();
  if (lines.length > 0) {
    lines.push('');
  }
  if (fallbacks.length > 0) {
    lines.push('setUpAll(() {', ...fallbacks.map((f) => `  ${f}`), '});', '');
  }
  if (setUp.length > 0) {
    lines.push('setUp(() {', ...setUp.map((l) => `  ${l}`), '});', '');
  }
  return {
    path: item.testPath,
    content: assemble(ctx, doubles, { className: cls.name, kindLabel: isChangeNotifier ? 'ChangeNotifier' : 'GetX controller', mainBody: [...lines, ...body] }),
    devPackages: ctx.options.mock === 'mocktail' && doubleDeps.length > 0 ? ['mocktail'] : [],
    notes: [],
    scenarios,
  };
}
