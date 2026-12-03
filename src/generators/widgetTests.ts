/**
 * Widget tests for pages and widgets. State the page reads is replaced:
 * - flutter_bloc: a MockCubit/MockBloc (bloc_test) or a real one with mocked dependencies,
 * - Riverpod: notifiers overridden with fakes whose build() returns sample data,
 * - provider: the real ChangeNotifier with mocked dependencies,
 * - get_it lookups (`getIt<X>()`) are registered in `GetIt.instance`.
 */
import { classify, stateTypeOf } from '../core/classify';
import { parseType, simpleName, typeToString, unwrapFuture } from '../core/dartTypes';
import { baseTypeName, type BodyInfo, type ClassInfo } from '../core/outline';
import type { MapItem } from '../core/projectMap';
import { assemble, isSelfContained, type GeneratedTest } from './assemble';
import { mainCtorSuperArg } from './blocTests';
import { PACKAGES, type GenContext } from './context';
import { constructorCall, dependenciesOf, depCalls, lowerFirst, stubAll } from './deps';
import { Doubles, shapeFromDecl } from './doubles';
import { providerNameFor } from './notifierTests';
import { mainConstructor, paramType, SampleBuilder } from './samples';

const BLOC_WIDGETS = /^(BlocBuilder|BlocConsumer|BlocListener|BlocSelector|BlocProvider\.of|context\.(read|watch|select)|BlocProvider\.value)$/;
const PROVIDER_LOOKUPS = /^(context\.(read|watch|select)|Provider\.of|Consumer|Selector|Consumer2|Selector2)$/;
const DI_LOOKUPS = /^(getIt|sl|locator|injector|inject|serviceLocator|GetIt\.I|GetIt\.instance|getIt\.get|sl\.get|GetIt\.I\.get|GetIt\.instance\.get)$/;
const MAX_VARIANTS = 6;

function bodiesOf(ctx: GenContext, cls: ClassInfo): BodyInfo[] {
  const bodies: BodyInfo[] = [...cls.methods.map((m) => m.body), ...cls.constructors.map((k) => k.body)];
  // StatefulWidget: the build method lives in `State<ThisWidget>`.
  for (const entry of ctx.index.classes.values()) {
    if (entry.decl.superclass !== null && /^State<\s*(\w+)\s*>$/.exec(entry.decl.superclass)?.[1] === cls.name) {
      bodies.push(...entry.decl.methods.map((m) => m.body), ...entry.decl.fields.map(() => ({})));
    }
  }
  return bodies;
}

export function generateWidgetTest(ctx: GenContext, item: MapItem, cls: ClassInfo): GeneratedTest {
  const doubles = new Doubles(ctx);
  const samples = new SampleBuilder(ctx, (t) => doubles.create(t));
  doubles.samples = samples;
  const located = ctx.classNamed(cls.name);
  if (located !== undefined) {
    ctx.importClassFile(located.file);
  }
  ctx.addImport(PACKAGES.material);
  const bodies = bodiesOf(ctx, cls);
  const generic = bodies.flatMap((b) => b.genericCalls ?? []);
  const kindOf = (name: string): string | undefined => {
    const c = ctx.classNamed(name);
    return c === undefined ? undefined : classify(c.decl, c.file, ctx.index, new Set());
  };

  const blocTypes = new Set<string>();
  const providerTypes = new Set<string>();
  const diTypes = new Set<string>();
  for (const g of generic) {
    const first = g.typeArgs[0] === undefined ? undefined : simpleName(parseType(g.typeArgs[0]));
    if (first === undefined || g.callee === null) {
      continue;
    }
    const kind = kindOf(first);
    if (DI_LOOKUPS.test(g.callee)) {
      diTypes.add(first);
    }
    if ((kind === 'bloc' || kind === 'cubit') && (BLOC_WIDGETS.test(g.callee) || DI_LOOKUPS.test(g.callee) || g.callee === 'BlocProvider')) {
      blocTypes.add(first);
    } else if (kind !== undefined && PROVIDER_LOOKUPS.test(g.callee) && kind !== 'bloc' && kind !== 'cubit') {
      providerTypes.add(first);
    }
  }
  const providerRefs = new Set(bodies.flatMap((b) => b.providerRefs ?? []).map((r) => /^(\w+)/.exec(r)?.[1] ?? r));

  const lines: string[] = [];
  const setUp: string[] = [];
  const tearDown: string[] = [];
  const wrappers: string[] = [];
  const variants: { title: string; setUp: string[] }[] = [];
  const devPackages = new Set<string>();

  // --- flutter_bloc ----------------------------------------------------------
  if (blocTypes.size > 0) {
    ctx.addImport(PACKAGES.flutterBloc);
  }
  const blocProviders: string[] = [];
  for (const name of blocTypes) {
    const blocEntry = ctx.classNamed(name);
    if (blocEntry === undefined) {
      continue;
    }
    const bloc = blocEntry.decl;
    ctx.useName(name);
    const types = stateTypeOf(bloc);
    const stateType = types?.state ?? 'dynamic';
    ctx.useType(stateType);
    const variable = lowerFirst(name);
    const initial = initialState(ctx, samples, bloc, stateType);
    if (ctx.options.blocTest) {
      ctx.addImport(PACKAGES.blocTest);
      devPackages.add('bloc_test');
      const mockName = `Mock${name}`;
      const declaration =
        types?.event !== undefined
          ? `class ${mockName} extends MockBloc<${types.event}, ${stateType}> implements ${name} {}`
          : `class ${mockName} extends MockCubit<${stateType}> implements ${name} {}`;
      if (types?.event !== undefined) {
        ctx.useType(types.event);
      }
      doubles.declare(mockName, declaration);
      lines.push(`late ${mockName} ${variable};`);
      setUp.push(`${variable} = ${mockName}();`, `whenListen(${variable}, Stream<${stateType}>.empty(), initialState: ${initial});`);
      // Pages often call `..load()` on the cubit they create; answer every async method.
      for (const m of bloc.methods) {
        if (m.name.startsWith('_') || m.isStatic || m.isGetter || m.isSetter || m.annotations.includes('override')) {
          continue;
        }
        const ret = parseType(m.returnType ?? 'void');
        if (unwrapFuture(ret).isFuture && ['void', 'dynamic'].includes(unwrapFuture(ret).inner.name)) {
          setUp.push(stubWithMocktail(variable, m.name, m.params.filter((p) => p.isRequired && !p.isNamed).length, m.params.filter((p) => p.isRequired && p.isNamed).map((p) => p.name)));
        }
      }
      devPackages.add('mocktail');
      ctx.addImport(PACKAGES.mocktail);
      for (const v of stateVariants(ctx, samples, stateType).slice(0, MAX_VARIANTS)) {
        variants.push({ title: v.title, setUp: [`whenListen(${variable}, Stream<${stateType}>.empty(), initialState: ${v.expr});`] });
      }
    } else {
      // No bloc_test: a real instance whose dependencies are doubles.
      const deps = dependenciesOf(ctx, bloc, { httpAware: false });
      for (const d of deps.filter((x) => x.kind === 'double')) {
        lines.push(`late ${doubles.classFor(d.type)} ${variable}${capitalize(d.variable)};`);
        setUp.push(`${variable}${capitalize(d.variable)} = ${doubles.create(d.type)};`);
      }
      const renamed = deps.map((d) => (d.kind === 'double' ? { ...d, variable: `${variable}${capitalize(d.variable)}` } : d));
      const calls = depCalls([...bloc.methods.flatMap((m) => m.body.calls ?? []), ...bloc.constructors.flatMap((k) => k.body.calls ?? [])], renamed);
      setUp.push(...stubAll(doubles, samples, calls, () => undefined));
      lines.push(`late ${name} ${variable};`);
      setUp.push(`${variable} = ${constructorCall(bloc, renamed, samples)};`);
      // Not closed in tearDown: awaiting close() inside testWidgets' fake async zone hangs.
      if (ctx.options.mock === 'mocktail' && deps.some((d) => d.kind === 'double')) {
        devPackages.add('mocktail');
      }
    }
    blocProviders.push(`BlocProvider<${name}>.value(value: ${variable})`);
    if (diTypes.has(name)) {
      ctx.addImport(PACKAGES.getIt);
      setUp.push(`GetIt.instance.registerFactory<${name}>(() => ${variable});`);
    }
  }
  const [onlyBloc] = blocProviders;
  if (blocProviders.length === 1 && onlyBloc !== undefined) {
    wrappers.push(`${onlyBloc.replace(/\)$/, '')}, child: CHILD)`);
  } else if (blocProviders.length > 1) {
    wrappers.push(`MultiBlocProvider(providers: [${blocProviders.join(', ')}], child: CHILD)`);
  }

  // --- provider (ChangeNotifier) --------------------------------------------
  const notifierProviders: string[] = [];
  for (const name of providerTypes) {
    const targetEntry = ctx.classNamed(name);
    if (targetEntry === undefined) {
      continue;
    }
    const target = targetEntry.decl;
    if (ctx.stack.state.includes('riverpod') && !ctx.stack.state.includes('provider')) {
      continue;
    }
    ctx.addImport(PACKAGES.provider);
    ctx.useName(name);
    const variable = lowerFirst(name);
    const deps = dependenciesOf(ctx, target, { httpAware: false });
    const renamed = deps.map((d) => (d.kind === 'double' ? { ...d, variable: `${variable}${capitalize(d.variable)}` } : d));
    for (const d of renamed.filter((x) => x.kind === 'double')) {
      lines.push(`late ${doubles.classFor(d.type)} ${d.variable};`);
      setUp.push(`${d.variable} = ${doubles.create(d.type)};`);
      if (ctx.options.mock === 'mocktail') {
        devPackages.add('mocktail');
      }
    }
    setUp.push(...stubAll(doubles, samples, depCalls(target.methods.flatMap((m) => m.body.calls ?? []), renamed), () => undefined));
    const isNotifier = classify(target, targetEntry.file, ctx.index, new Set()) === 'changeNotifier';
    lines.push(`late ${name} ${variable};`);
    setUp.push(`${variable} = ${constructorCall(target, renamed, samples)};`);
    notifierProviders.push(isNotifier ? `ChangeNotifierProvider<${name}>.value(value: ${variable})` : `Provider<${name}>.value(value: ${variable})`);
    if (diTypes.has(name)) {
      ctx.addImport(PACKAGES.getIt);
      setUp.push(`GetIt.instance.registerFactory<${name}>(() => ${variable});`);
    }
  }
  if (notifierProviders.length > 0) {
    wrappers.push(`MultiProvider(providers: [${notifierProviders.join(', ')}], child: CHILD)`);
  }

  // --- Riverpod -----------------------------------------------------------------
  const isConsumer = cls.superclass !== null && /Consumer|Hook/.test(baseTypeName(cls.superclass));
  const overrides: string[] = [];
  const topLevel: string[] = [];
  // Riverpod: every widget below the app may read providers, so always add a ProviderScope.
  {
    if (ctx.stack.state.includes('riverpod')) {
      ctx.addImport(PACKAGES.riverpod);
      for (const ref of providerRefs) {
        const notifier = notifierForProvider(ctx, ref);
        if (notifier === undefined) {
          continue;
        }
        const { cls: n, isAsync, stateType } = notifier;
        ctx.useName(n.name);
        ctx.useType(stateType);
        const file = ctx.index.variables.get(ref)?.file;
        if (file !== undefined) {
          ctx.importFile(file);
        }
        const fake = `Fake${n.name}`;
        const value = samples.value(stateType, lowerFirst(n.name));
        topLevel.push(
          isAsync
            ? `class ${fake} extends ${n.name} {\n  @override\n  Future<${stateType}> build() async => ${value};\n}`
            : `class ${fake} extends ${n.name} {\n  @override\n  ${stateType} build() => ${value};\n}`,
        );
        overrides.push(`${ref}.overrideWith(() => ${fake}())`);
      }
      wrappers.push(`ProviderScope(overrides: [${overrides.join(', ')}], child: CHILD)`);
    }
  }

  // --- the widget itself -------------------------------------------------------
  const widgetExpr = buildWidget(ctx, samples, cls);
  const isApp = bodies.some((b) => (b.constructed ?? []).some((c) => /^(MaterialApp|CupertinoApp|GetMaterialApp|WidgetsApp)(\.router)?$/.test(c)));
  let tree = isApp ? widgetExpr : `MaterialApp(home: ${isScreenLike(item, cls) ? widgetExpr : `Scaffold(body: ${widgetExpr})`})`;
  for (const w of wrappers.reverse()) {
    tree = w.replace('CHILD', tree);
  }
  if (diTypes.size > 0) {
    tearDown.push('await GetIt.instance.reset();');
  }

  const body: string[] = [];
  if (lines.length > 0) {
    body.push(...lines, '');
  }
  const fallbacks = doubles.fallbackRegistrations();
  if (fallbacks.length > 0) {
    body.push('setUpAll(() {', ...fallbacks.map((f) => `  ${f}`), '});', '');
  }
  if (setUp.length > 0) {
    body.push('setUp(() {', ...setUp.map((l) => `  ${l}`), '});', '');
  }
  if (tearDown.length > 0) {
    body.push('tearDown(() async {', ...tearDown.map((l) => `  ${l}`), '});', '');
  }
  body.push(`Widget buildSubject() => ${tree};`, '');
  body.push(`group('${cls.name}', () {`);
  body.push(
    `  testWidgets('renders', (tester) async {`,
    '    await tester.pumpWidget(buildSubject());',
    '    await tester.pump();',
    `    expect(find.byType(${cls.name}), findsOneWidget);`,
    '    expect(tester.takeException(), isNull);',
    '  });',
  );
  const scenarios = [`${cls.name}: renders`];
  for (const v of variants) {
    body.push(
      '',
      `  testWidgets('renders ${v.title}', (tester) async {`,
      ...v.setUp.map((l) => `    ${l}`),
      '    await tester.pumpWidget(buildSubject());',
      '    await tester.pump();',
      `    expect(find.byType(${cls.name}), findsOneWidget);`,
      '    expect(tester.takeException(), isNull);',
      '  });',
    );
    scenarios.push(`${cls.name}: renders ${v.title}`);
  }
  body.push('});');
  if (ctx.options.mock === 'mocktail' && doubles.declarations().includes('extends Mock')) {
    devPackages.add('mocktail');
  }
  const notes: string[] = [];
  if (isConsumer && !ctx.stack.state.includes('riverpod')) {
    notes.push('Consumer widget found but Riverpod is not in pubspec.yaml.');
  }
  return {
    path: item.testPath,
    content: assemble(ctx, doubles, { className: cls.name, kindLabel: item.kind === 'page' ? 'Page' : 'Widget', mainBody: body, topLevel }),
    devPackages: [...devPackages],
    notes,
    scenarios,
  };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function isScreenLike(item: MapItem, cls: ClassInfo): boolean {
  return item.kind === 'page' || /(Page|Screen|View)$/.test(cls.name);
}

function stubWithMocktail(variable: string, method: string, positional: number, named: readonly string[]): string {
  const args = [...Array.from({ length: positional }, () => 'any()'), ...named.map((n) => `${n}: any(named: '${n}')`)];
  return `when(() => ${variable}.${method}(${args.join(', ')})).thenAnswer((_) async {});`;
}

function buildWidget(ctx: GenContext, samples: SampleBuilder, cls: ClassInfo): string {
  const ctor = mainConstructor(cls);
  const args: string[] = [];
  for (const p of ctor?.params ?? []) {
    if (!p.isRequired || p.name === 'key') {
      continue;
    }
    const type = paramType(cls, p, ctx);
    const v = samples.value(type === '' ? 'dynamic' : type, p.name);
    args.push(p.isNamed ? `${p.name}: ${v}` : v);
  }
  return `${ctor === undefined || ctor.name === '' ? cls.name : `${cls.name}.${ctor.name}`}(${args.join(', ')})`;
}

function initialState(ctx: GenContext, samples: SampleBuilder, bloc: ClassInfo, stateType: string): string {
  const init = mainCtorSuperArg(bloc);
  if (init !== undefined && isSelfContained(init)) {
    ctx.useExpression(init);
    return init;
  }
  return samples.value(stateType, 'state');
}

/** Other states worth rendering: sealed subclasses, or each value of an enum `status` field. */
function stateVariants(ctx: GenContext, samples: SampleBuilder, stateType: string): { title: string; expr: string }[] {
  const state = ctx.classNamed(baseTypeName(stateType));
  if (state === undefined) {
    return [];
  }
  if (state.decl.isSealed || state.decl.isAbstract) {
    return ctx.index
      .subclassesOf(state.decl.name)
      .filter((s) => !s.decl.isAbstract)
      .map((s) => ({ title: s.decl.name, expr: samples.construct(s.decl) ?? `${s.decl.name}()` }));
  }
  const ctor = mainConstructor(state.decl);
  for (const p of ctor?.params ?? []) {
    const type = simpleName(parseType(paramType(state.decl, p, ctx)));
    const en = ctx.index.enums.get(type);
    if (en !== undefined && p.isNamed) {
      ctx.useName(type);
      return en.decl.values.map((v) => ({ title: `${p.name} ${v.name}`, expr: `${state.decl.name}(${p.name}: ${type}.${v.name})` }));
    }
  }
  return [];
}

function notifierForProvider(ctx: GenContext, provider: string): { cls: ClassInfo; isAsync: boolean; stateType: string } | undefined {
  for (const entry of ctx.index.classes.values()) {
    const c = entry.decl;
    if (classify(c, entry.file, ctx.index, new Set()) !== 'notifier') {
      continue;
    }
    if (providerNameFor(ctx, c) !== provider) {
      continue;
    }
    if ((mainConstructor(c)?.params.length ?? 0) > 0) {
      return undefined;
    }
    const build = c.methods.find((m) => m.name === 'build');
    if (build === undefined || build.params.length > 0) {
      return undefined;
    }
    const ret = parseType(build.returnType ?? 'dynamic');
    const unwrapped = unwrapFuture(ret);
    const isAsync = unwrapped.isFuture;
    if (unwrapped.isStream) {
      return undefined;
    }
    const stateType = stateTypeOf(c)?.state ?? typeToString(unwrapped.inner);
    return { cls: c, isAsync, stateType };
  }
  return undefined;
}

export { shapeFromDecl };
