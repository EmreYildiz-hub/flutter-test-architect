/** Tests for Cubits and Blocs: bloc_test + mocks, or plain `test` without bloc_test. */
import { stateTypeOf } from '../core/classify';
import { parseType, simpleName, splitTopLevel } from '../core/dartTypes';
import { baseTypeName, type BodyInfo, type ClassInfo, type EmitInfo, type MethodInfo } from '../core/outline';
import type { MapItem } from '../core/projectMap';
import { assemble, isLiteral, isSelfContained, type GeneratedTest } from './assemble';
import { PACKAGES, type GenContext } from './context';
import { constructorCall, dependenciesOf, depCalls, stubAll, type DepCall, type Dependency } from './deps';
import { Doubles } from './doubles';
import { SampleBuilder } from './samples';
import { hasValueEquality } from '../core/classify';

const LIFECYCLE = new Set(['close', 'onChange', 'onError', 'onEvent', 'onTransition', 'emit', 'toString', 'addError', 'fromJson', 'toJson']);

interface Scenario {
  readonly title: string;
  readonly act: string;
  readonly calls: readonly DepCall[];
  readonly body: BodyInfo | undefined;
  readonly failing: DepCall | undefined;
}

export interface EmitContext {
  readonly stateType: string;
  readonly stateHasEquality: boolean;
  readonly initial: string | undefined;
  readonly ctx: GenContext;
}

/** Matchers for the states a method emits on one path, or undefined when unsure. */
export function expectedStates(body: BodyInfo | undefined, path: 'success' | 'failure', failing: DepCall | undefined, ec: EmitContext): string[] | undefined {
  const emits = body?.emits ?? [];
  if (emits.length === 0) {
    return path === 'success' && body !== undefined && (body.hasTry !== true) ? [] : undefined;
  }
  if (emits.some((e) => e.conditional)) {
    return undefined;
  }
  let chosen: EmitInfo[];
  if (path === 'success') {
    chosen = emits.filter((e) => e.region !== 'catch');
  } else {
    if (failing === undefined) {
      return undefined;
    }
    const failAt = failing.call.offset;
    chosen = emits.filter((e) => (e.region !== 'catch' && e.region !== 'finally' && e.offset < failAt) || e.region === 'catch' || e.region === 'finally');
    if (body?.hasTry !== true) {
      chosen = emits.filter((e) => e.offset < failAt);
    }
  }
  chosen = [...chosen].sort((a, b) => a.offset - b.offset);
  const matchers: string[] = [];
  let previous: { type: string; fields: Map<string, string>; source: string } | undefined =
    ec.initial === undefined ? undefined : { type: initialType(ec), fields: new Map(), source: ec.initial };
  for (const e of chosen) {
    const m = emitMatcher(e, previous, ec);
    if (m === undefined) {
      return undefined;
    }
    matchers.push(m.matcher);
    previous = m.next;
  }
  return matchers;
}

function initialType(ec: EmitContext): string {
  const t = ec.initial === undefined ? undefined : /^(?:const\s+)?([A-Z]\w*)/.exec(ec.initial)?.[1];
  return t ?? baseTypeName(ec.stateType);
}

function emitMatcher(
  e: EmitInfo,
  previous: { type: string; fields: Map<string, string>; source: string } | undefined,
  ec: EmitContext,
): { matcher: string; next: { type: string; fields: Map<string, string>; source: string } } | undefined {
  const source = e.source.trim();
  const stateBase = baseTypeName(ec.stateType);
  const copy = /^state\.copyWith\(([\s\S]*)\)$/.exec(source);
  if (copy !== null) {
    const fields = new Map(previous?.type === stateBase ? previous.fields : []);
    const havings: string[] = [];
    let distinguishing = false;
    for (const arg of splitTopLevel(copy[1] ?? '')) {
      const m = /^(\w+)\s*:\s*([\s\S]+)$/.exec(arg);
      if (m === null || m[1] === undefined || m[2] === undefined) {
        continue;
      }
      const [, field, value] = m;
      if (isLiteral(value)) {
        ec.ctx.useExpression(value);
        havings.push(`.having((s) => s.${field}, '${field}', ${value})`);
        if (fields.get(field) !== value) {
          distinguishing = true;
        }
        fields.set(field, value);
      }
    }
    if (!distinguishing || havings.length === 0) {
      return undefined;
    }
    ec.ctx.useType(ec.stateType);
    return { matcher: `isA<${ec.stateType}>()${havings.join('')}`, next: { type: stateBase, fields, source } };
  }
  const ctor = /^(?:const\s+)?([A-Z]\w*)(?:\.\w+)?\(/.exec(source)?.[1];
  if (ctor === undefined) {
    return undefined;
  }
  const changesType = previous === undefined || previous.type !== ctor;
  const exact = isSelfContained(source) && ec.stateHasEquality;
  if (!changesType && !(exact && previous?.source !== source)) {
    return undefined;
  }
  ec.ctx.useExpression(source);
  return { matcher: exact ? source : `isA<${ctor}>()`, next: { type: ctor, fields: new Map(), source } };
}

function publicMethods(cls: ClassInfo): MethodInfo[] {
  return cls.methods.filter(
    (m) => !m.name.startsWith('_') && !m.isStatic && !m.isGetter && !m.isSetter && !m.isAbstract && !LIFECYCLE.has(m.name) && !m.annotations.includes('override'),
  );
}

export function generateBlocTest(ctx: GenContext, item: MapItem, cls: ClassInfo): GeneratedTest {
  const doubles = new Doubles(ctx);
  const samples = new SampleBuilder(ctx, (t) => doubles.create(t));
  doubles.samples = samples;
  const located = ctx.classNamed(cls.name);
  if (located !== undefined) {
    ctx.importClassFile(located.file);
  }
  const types = stateTypeOf(cls);
  const stateType = types?.state ?? 'dynamic';
  ctx.useType(stateType);
  const isBloc = item.kind === 'bloc';
  const useBlocTest = ctx.options.blocTest;
  if (useBlocTest) {
    ctx.addImport(PACKAGES.blocTest);
  }
  const deps = dependenciesOf(ctx, cls, { httpAware: false });
  const doubleDeps = deps.filter((d) => d.kind === 'double');
  const stateCls = ctx.classNamed(baseTypeName(stateType));
  const initialExpr = mainCtorSuperArg(cls);
  const ec: EmitContext = {
    stateType,
    stateHasEquality: stateCls === undefined ? isLiteral(initialExpr ?? '') : hasValueEquality(stateCls.decl, ctx.index),
    initial: initialExpr,
    ctx,
  };
  const build = constructorCall(cls, deps, samples);
  const allCalls = depCalls([...cls.methods.flatMap((m) => m.body.calls ?? []), ...cls.constructors.flatMap((k) => k.body.calls ?? [])], deps);
  const payload = (): string | undefined => undefined;

  const scenarios: Scenario[] = [];
  if (isBloc) {
    for (const handler of cls.constructors.flatMap((k) => k.body.eventHandlers ?? [])) {
      const method = cls.methods.find((m) => m.name === handler.handler);
      const eventClasses = eventClassesFor(ctx, handler.event);
      for (const ev of eventClasses) {
        const sample = samples.construct(ev) ?? `${ev.name}()`;
        const body = method?.body;
        const calls = depCalls(body?.calls ?? [], deps);
        scenarios.push({ title: ev.name, act: `bloc.add(${sample})`, calls, body, failing: firstFailing(calls) });
      }
    }
  } else {
    for (const m of publicMethods(cls)) {
      const args = m.params
        .filter((p) => p.isRequired)
        .map((p) => {
          const v = samples.value(p.type === '' ? 'dynamic' : p.type, p.name);
          return p.isNamed ? `${p.name}: ${v}` : v;
        });
      const calls = depCalls(m.body.calls ?? [], deps);
      scenarios.push({ title: m.name, act: `cubit.${m.name}(${args.join(', ')})`, calls, body: m.body, failing: firstFailing(calls) });
    }
  }

  const unit = isBloc ? 'bloc' : 'cubit';
  const lines: string[] = [];
  const scenarioTitles: string[] = [];
  for (const d of doubleDeps) {
    lines.push(`late ${doubles.classFor(d.type)} ${d.variable};`);
  }
  if (doubleDeps.length > 0) {
    lines.push('');
  }
  const setUpLines = [...doubleDeps.map((d) => `${d.variable} = ${doubles.create(d.type)};`), ...stubAll(doubles, samples, allCalls, payload)];
  const fallbacks = doubles.fallbackRegistrations();
  if (fallbacks.length > 0) {
    lines.push('setUpAll(() {', ...fallbacks.map((f) => `  ${f}`), '});', '');
  }
  if (setUpLines.length > 0) {
    lines.push('setUp(() {', ...setUpLines.map((l) => `  ${l}`), '});', '');
  }
  lines.push(`group('${cls.name}', () {`);

  // Initial state
  const initialMatcher = initialStateMatcher(ec);
  lines.push(`  test('initial state', () {`, `    final ${unit} = ${build};`, `    expect(${unit}.state, ${initialMatcher});`, `    ${unit}.close();`, '  });');
  scenarioTitles.push(`${cls.name}: initial state`);

  for (const s of scenarios) {
    const verbs = isBloc ? `${s.title} event` : `${s.title}()`;
    const success = expectedStates(s.body, 'success', s.failing, ec);
    const verifyLines = s.calls.filter((c) => !c.call.conditional && c.call.region !== 'catch').map((c) => doubles.verifyCalled(c.dep.variable, c.shape));
    lines.push('');
    lines.push(
      ...scenarioTest(ctx, {
        title: `${verbs} succeeds`,
        unit,
        stateType,
        className: cls.name,
        build,
        act: s.act,
        setUp: [],
        expect: success,
        errors: 'isEmpty',
        verify: verifyLines,
        useBlocTest,
        isBloc,
      }),
    );
    scenarioTitles.push(`${cls.name}: ${verbs} succeeds`);
    if (s.failing !== undefined) {
      const handled = s.body?.hasTry === true && s.body.catchThrows !== true && s.failing.call.region === 'try';
      const failure = expectedStates(s.body, 'failure', s.failing, ec);
      const failStub = doubles.stubFailure(s.failing.dep.variable, s.failing.shape, s.failing.decl?.returnType ?? null, "Exception('error')");
      lines.push('');
      lines.push(
        ...scenarioTest(ctx, {
          title: `${verbs} ${handled ? 'handles' : 'reports'} an error from ${s.failing.dep.variable}`,
          unit,
          stateType,
          className: cls.name,
          build,
          act: s.act,
          setUp: [failStub],
          expect: failure,
          errors: handled ? 'isEmpty' : s.body?.catchThrows === true ? 'isNotEmpty' : '[isA<Exception>()]',
          verify: [doubles.verifyCalled(s.failing.dep.variable, s.failing.shape)],
          useBlocTest,
          isBloc,
        }),
      );
      scenarioTitles.push(`${cls.name}: ${verbs} error`);
    }
  }
  lines.push('});');

  const notes: string[] = [];
  if (scenarios.length === 0) {
    notes.push('No public methods / event handlers found; only the initial state is tested.');
  }
  const devPackages = [...(useBlocTest ? ['bloc_test'] : []), ...(ctx.options.mock === 'mocktail' && doubleDeps.length > 0 ? ['mocktail'] : [])];
  return {
    path: item.testPath,
    content: assemble(ctx, doubles, { className: cls.name, kindLabel: isBloc ? 'Bloc' : 'Cubit', mainBody: lines }),
    devPackages,
    notes,
    scenarios: scenarioTitles,
  };
}

function firstFailing(calls: readonly DepCall[]): DepCall | undefined {
  return [...calls].filter((c) => c.call.region !== 'catch' && !c.call.conditional).sort((a, b) => a.call.offset - b.call.offset)[0];
}

function eventClassesFor(ctx: GenContext, event: string): ClassInfo[] {
  const cls = ctx.classNamed(simpleName(parseType(event)));
  if (cls === undefined) {
    return [];
  }
  if (!cls.decl.isAbstract && !cls.decl.isSealed) {
    return [cls.decl];
  }
  return ctx.index.subclassesOf(cls.decl.name).map((s) => s.decl).filter((c) => !c.isAbstract);
}

export function mainCtorSuperArg(cls: ClassInfo): string | undefined {
  for (const k of cls.constructors) {
    const first = k.superArgs[0];
    if (first !== undefined && !/^\w+\s*:/.test(first)) {
      return first;
    }
  }
  return undefined;
}

function initialStateMatcher(ec: EmitContext): string {
  const init = ec.initial;
  if (init !== undefined && isSelfContained(init) && (ec.stateHasEquality || isLiteral(init) || /^(const\s+)?(\[|\{|<)/.test(init))) {
    ec.ctx.useExpression(init);
    return /^(\[|\{|<|const\s+[[{<])/.test(init) ? `equals(${init})` : init;
  }
  const ctor = init === undefined ? undefined : /^(?:const\s+)?([A-Z]\w*)/.exec(init)?.[1];
  if (ctor !== undefined) {
    ec.ctx.useName(ctor);
    return `isA<${ctor}>()`;
  }
  return `isA<${ec.stateType}>()`;
}

interface ScenarioSpec {
  readonly title: string;
  readonly unit: string;
  readonly stateType: string;
  readonly className: string;
  readonly build: string;
  readonly act: string;
  readonly setUp: readonly string[];
  readonly expect: readonly string[] | undefined;
  readonly errors: string;
  readonly verify: readonly string[];
  readonly useBlocTest: boolean;
  readonly isBloc: boolean;
}

function scenarioTest(ctx: GenContext, s: ScenarioSpec): string[] {
  const out: string[] = [];
  const todo = s.expect === undefined ? ['    // TODO: the emitted states depend on runtime values; add `expect: () => [...]`.'] : [];
  if (s.useBlocTest) {
    out.push(`  blocTest<${s.className}, ${s.stateType}>(`, `    '${s.title}',`);
    if (s.setUp.length > 0) {
      out.push('    setUp: () {', ...s.setUp.map((l) => `      ${l}`), '    },');
    }
    out.push(`    build: () => ${s.build},`);
    out.push(`    act: (${s.unit}) => ${s.act},`);
    if (s.expect !== undefined) {
      out.push(s.expect.length === 0 ? '    expect: () => isEmpty,' : `    expect: () => [\n${s.expect.map((m) => `      ${m},`).join('\n')}\n    ],`);
    }
    out.push(...todo);
    out.push(`    errors: () => ${s.errors},`);
    if (s.verify.length > 0) {
      out.push('    verify: (_) {', ...s.verify.map((v) => `      ${v}`), '    },');
    }
    out.push('  );');
    return out;
  }
  // Plain flutter_test version (no bloc_test). Everything runs in a guarded
  // zone so errors thrown by event handlers are collected, not fatal.
  ctx.addImport(PACKAGES.async);
  out.push(`  test('${s.title}', () async {`);
  out.push(...s.setUp.map((l) => `    ${l}`));
  out.push(`    final states = <${s.stateType}>[];`);
  out.push(`    final errors = <Object>[];`);
  out.push(`    final done = Completer<void>();`);
  out.push(`    late ${s.className} ${s.unit};`);
  out.push(`    runZonedGuarded(() async {`);
  out.push(`      ${s.unit} = ${s.build};`);
  out.push(`      final subscription = ${s.unit}.stream.listen(states.add);`);
  out.push(s.isBloc ? `      ${s.act};` : `      try {\n        await ${s.act};\n      } catch (error) {\n        errors.add(error);\n      }`);
  out.push(`      for (var i = 0; i < 10; i++) {`);
  out.push(`        await Future<void>.delayed(Duration.zero);`);
  out.push(`      }`);
  out.push(`      await subscription.cancel();`);
  out.push(`      done.complete();`);
  out.push(`    }, (error, _) => errors.add(error));`);
  out.push(`    await done.future;`);
  if (s.expect !== undefined) {
    out.push(s.expect.length === 0 ? '    expect(states, isEmpty);' : `    expect(states, [\n${s.expect.map((m) => `      ${m},`).join('\n')}\n    ]);`);
  }
  out.push(...todo.map((t) => t.replace('add `expect: () => [...]`', 'add `expect(states, [...])`')));
  out.push(`    expect(errors, ${s.errors});`);
  out.push(...s.verify.map((v) => `    ${v}`));
  out.push(`    await ${s.unit}.close();`);
  out.push('  });');
  return out;
}

export type { Dependency };
