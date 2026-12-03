/** Tests for Riverpod notifiers (Notifier / AsyncNotifier, manual or @riverpod). */
import { stateTypeOf } from '../core/classify';
import { parseType, simpleName, typeToString, unwrapFuture } from '../core/dartTypes';
import { baseTypeName, type CallInfo, type ClassInfo, type MethodInfo } from '../core/outline';
import type { MapItem } from '../core/projectMap';
import { assemble, isLiteral, isSelfContained, type GeneratedTest } from './assemble';
import { PACKAGES, type GenContext } from './context';
import { findMethod, lowerFirst, needsDouble, successValue } from './deps';
import { callShape, Doubles, type CallShape } from './doubles';
import { SampleBuilder } from './samples';

const ASYNC_BASES = new Set(['AsyncNotifier', 'AutoDisposeAsyncNotifier', 'FamilyAsyncNotifier', 'AutoDisposeFamilyAsyncNotifier', 'StreamNotifier', 'AutoDisposeStreamNotifier']);

export interface ProviderDep {
  readonly provider: string;
  readonly type: string;
  readonly variable: string;
}

interface ProviderCall {
  readonly dep: ProviderDep;
  readonly call: CallInfo;
  readonly shape: CallShape;
  readonly decl?: MethodInfo;
}

/** Name of the provider that exposes [cls], e.g. `cartProvider`. */
export function providerNameFor(ctx: GenContext, cls: ClassInfo): string | undefined {
  for (const v of ctx.index.variables.values()) {
    const first = v.decl.call?.firstArg ?? '';
    if (first === `${cls.name}.new` || new RegExp(`\\b${cls.name}\\(`).test(first) || v.decl.call?.typeArgs[0] === cls.name) {
      if (/Provider/.test(v.decl.call?.callee ?? '')) {
        return v.decl.name;
      }
    }
  }
  if (cls.annotations.some((a) => /^[Rr]iverpod\b/.test(a))) {
    return `${lowerFirst(cls.name)}Provider`;
  }
  return undefined;
}

/** The value type a provider exposes: `Provider<ProductRepository>` or `@riverpod ProductRepository productRepository(Ref ref)`. */
export function providerValueType(ctx: GenContext, provider: string): string | undefined {
  const v = ctx.index.variables.get(provider);
  if (v?.decl.call !== null && v?.decl.call !== undefined) {
    const t = v.decl.call.typeArgs;
    if (t.length > 0) {
      return t[t.length === 1 ? 0 : 1];
    }
    const ctorType = v.decl.call.constructed.find((c) => /^[A-Z]/.test(c) && !/Provider/.test(c));
    return ctorType;
  }
  const fn = ctx.index.functions.get(provider.replace(/Provider$/, ''));
  if (fn !== undefined && fn.decl.annotations.some((a) => /^[Rr]iverpod\b/.test(a))) {
    return fn.decl.returnType ?? undefined;
  }
  return undefined;
}

const REF_TARGET = /^ref\.(?:watch|read)\((\w+)\)$/;

export function providerDeps(ctx: GenContext, refs: readonly string[], doubles: Doubles): ProviderDep[] {
  const deps: ProviderDep[] = [];
  for (const ref of new Set(refs)) {
    if (!/^\w+$/.test(ref) || deps.some((d) => d.provider === ref)) {
      continue;
    }
    const type = providerValueType(ctx, ref);
    if (type === undefined || !needsDouble(ctx, parseType(type))) {
      continue;
    }
    doubles.classFor(type);
    const file = ctx.index.variables.get(ref)?.file ?? ctx.index.functions.get(ref.replace(/Provider$/, ''))?.file;
    if (file !== undefined) {
      ctx.importFile(file);
    }
    deps.push({ provider: ref, type, variable: lowerFirst(ref.replace(/Provider$/, '')) });
  }
  return deps;
}

function providerCalls(ctx: GenContext, calls: readonly CallInfo[] | undefined, deps: readonly ProviderDep[]): ProviderCall[] {
  const result: ProviderCall[] = [];
  const seen = new Set<string>();
  for (const call of calls ?? []) {
    const provider = REF_TARGET.exec(call.target)?.[1];
    const dep = deps.find((d) => d.provider === provider);
    if (dep === undefined) {
      continue;
    }
    const decl = findMethod(ctx.classNamed(simpleName(parseType(dep.type))), call.method, ctx);
    const shape = callShape(call, decl);
    const key = `${dep.provider}.${call.method}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ dep, call, shape, ...(decl === undefined ? {} : { decl }) });
    }
  }
  return result;
}

export function generateNotifierTest(ctx: GenContext, item: MapItem, cls: ClassInfo): GeneratedTest {
  const doubles = new Doubles(ctx);
  const samples = new SampleBuilder(ctx, (t) => doubles.create(t));
  doubles.samples = samples;
  const located = ctx.classNamed(cls.name);
  if (located !== undefined) {
    ctx.importClassFile(located.file);
  }
  ctx.addImport(PACKAGES.riverpod);
  const provider = providerNameFor(ctx, cls) ?? `${lowerFirst(cls.name)}Provider`;
  const providerFile = ctx.index.variables.get(provider)?.file;
  if (providerFile !== undefined) {
    ctx.importFile(providerFile);
  }
  const build = cls.methods.find((m) => m.name === 'build');
  const base = cls.superclass === null ? '' : baseTypeName(cls.superclass);
  const buildRet = parseType(build?.returnType ?? 'dynamic');
  const isAsync = ASYNC_BASES.has(base) || unwrapFuture(buildRet).isFuture || unwrapFuture(buildRet).isStream;
  const stateType = stateTypeOf(cls)?.state ?? typeToString(unwrapFuture(buildRet).inner);
  ctx.useType(stateType);

  const refs = [...cls.methods.flatMap((m) => m.body.providerRefs ?? [])];
  const deps = providerDeps(ctx, refs, doubles);
  const allCalls = providerCalls(ctx, cls.methods.flatMap((m) => m.body.calls ?? []), deps);
  const stub = (c: ProviderCall): string => doubles.stubSuccess(c.dep.variable, c.shape, c.decl?.returnType ?? null, successValue(samples, c.decl, () => undefined));

  const riverpod3 = (ctx.stack.riverpodMajor ?? 2) >= 3;
  const overrides = deps.map((d) => `${d.provider}.overrideWithValue(${d.variable})`);
  const containerLines = [
    `final container = ProviderContainer(${[overrides.length > 0 ? `overrides: [${overrides.join(', ')}]` : '', riverpod3 ? 'retry: (_, __) => null' : ''].filter((s) => s !== '').join(', ')});`,
    'addTearDown(container.dispose);',
    `container.listen(${provider}, (_, __) {});`,
  ];

  const lines: string[] = [];
  for (const d of deps) {
    lines.push(`late ${doubles.classFor(d.type)} ${d.variable};`);
  }
  const setUp = [...deps.map((d) => `${d.variable} = ${doubles.create(d.type)};`), ...allCalls.map(stub)];
  const scenarios: string[] = [];
  const body: string[] = [`group('${cls.name}', () {`];

  // build()
  const buildCalls = providerCalls(ctx, build?.body.calls, deps);
  if (isAsync) {
    body.push(`  test('build loads the initial state', () async {`, ...containerLines.map((l) => `    ${l}`), `    final value = await container.read(${provider}.future);`, `    expect(value, isA<${stateType}>());`);
    body.push(...buildCalls.map((c) => `    ${doubles.verifyCalled(c.dep.variable, c.shape)}`), '  });');
    scenarios.push(`${cls.name}: build`);
    const failing = buildCalls.find((c) => !c.call.conditional);
    if (failing !== undefined) {
      body.push(
        '',
        `  test('build exposes the error when ${failing.dep.variable} fails', () async {`,
        `    ${doubles.stubFailure(failing.dep.variable, failing.shape, failing.decl?.returnType ?? null, "Exception('error')")}`,
        ...containerLines.map((l) => `    ${l}`),
        `    await expectLater(container.read(${provider}.future), throwsA(isA<Exception>()));`,
        `    expect(container.read(${provider}).hasError, isTrue);`,
        '  });',
      );
      scenarios.push(`${cls.name}: build error`);
    }
  } else {
    const ret = build?.body.returns?.[0];
    const matcher = ret !== undefined && build?.body.returns?.length === 1 && isSelfContained(ret) && (isLiteral(ret) || /^(const\s+)?[[{<]/.test(ret)) ? `equals(${ret})` : `isA<${stateType}>()`;
    if (ret !== undefined) {
      ctx.useExpression(ret);
    }
    body.push(`  test('initial state', () {`, ...containerLines.map((l) => `    ${l}`), `    expect(container.read(${provider}), ${matcher});`, '  });');
    scenarios.push(`${cls.name}: initial state`);
  }

  for (const m of cls.methods) {
    if (m.name.startsWith('_') || m.name === 'build' || m.isStatic || m.isGetter || m.isSetter || m.annotations.includes('override')) {
      continue;
    }
    const args = m.params
      .filter((p) => p.isRequired)
      .map((p) => {
        const v = samples.value(p.type === '' ? 'dynamic' : p.type, p.name);
        return p.isNamed ? `${p.name}: ${v}` : v;
      })
      .join(', ');
    const returnsFuture = unwrapFuture(parseType(m.returnType ?? 'void')).isFuture || m.isAsync;
    const call = `${returnsFuture ? 'await ' : ''}container.read(${provider}.notifier).${m.name}(${args});`;
    const calls = providerCalls(ctx, m.body.calls, deps);
    body.push('', `  test('${m.name} updates the state', () async {`, ...containerLines.map((l) => `    ${l}`));
    if (isAsync) {
      body.push(`    await container.read(${provider}.future);`);
    }
    body.push(`    ${call}`);
    body.push(isAsync ? `    expect(container.read(${provider}).hasValue, isTrue);` : `    expect(container.read(${provider}), isA<${stateType}>());`);
    const runsAlways = (m.body.constructed ?? []).includes('AsyncValue.guard');
    body.push(...calls.filter((c) => runsAlways || !c.call.conditional).map((c) => `    ${doubles.verifyCalled(c.dep.variable, c.shape)}`), '  });');
    scenarios.push(`${cls.name}: ${m.name}`);
    const guarded = (m.body.constructed ?? []).some((c) => c === 'AsyncValue.guard');
    // Calls inside `AsyncValue.guard(() => ...)` always run, although they sit in a closure.
    const failing = guarded ? calls[0] : calls.find((c) => !c.call.conditional);
    if (isAsync && guarded && failing !== undefined) {
      body.push(
        '',
        `  test('${m.name} exposes the error when ${failing.dep.variable} fails', () async {`,
        ...containerLines.map((l) => `    ${l}`),
        `    await container.read(${provider}.future);`,
        `    ${doubles.stubFailure(failing.dep.variable, failing.shape, failing.decl?.returnType ?? null, "Exception('error')")}`,
        `    ${call}`,
        `    expect(container.read(${provider}).hasError, isTrue);`,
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
    content: assemble(ctx, doubles, { className: cls.name, kindLabel: 'Riverpod notifier', mainBody: [...lines, ...body] }),
    devPackages: ctx.options.mock === 'mocktail' && deps.length > 0 ? ['mocktail'] : [],
    notes: providerNameFor(ctx, cls) === undefined ? [`Provider for ${cls.name} not found; assumed ${provider}.`] : [],
    scenarios,
  };
}
