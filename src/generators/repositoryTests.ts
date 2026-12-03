/**
 * Tests for repositories, services and data sources. Three scenarios per
 * public async method: success, server/collaborator error and timeout.
 * - Dio: a fake `HttpClientAdapter` answers every request.
 * - package:http: `MockClient` from `package:http/testing.dart`.
 * - Other collaborators (e.g. a data source): mocks / fakes.
 */
import { parseType, simpleName, typeToString, unwrapFuture, type DartType } from '../core/dartTypes';
import type { BodyInfo, ClassInfo, MethodInfo } from '../core/outline';
import type { MapItem } from '../core/projectMap';
import { assemble, type GeneratedTest } from './assemble';
import { PACKAGES, type GenContext } from './context';
import { constructorCall, dependenciesOf, depCalls, stubAll, type DepCall, type Dependency } from './deps';
import { Doubles } from './doubles';
import { jsonToDart, SampleBuilder, type Json } from './samples';

const HTTP_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'fetch', 'request', 'send', 'download']);

type Outcome = 'returns' | 'throws' | 'throwsDio' | 'throwsTimeout';

export function publicAsyncMethods(cls: ClassInfo): MethodInfo[] {
  return cls.methods.filter((m) => {
    if (m.name.startsWith('_') || m.isStatic || m.isGetter || m.isSetter || m.isAbstract || m.name === 'toString' || m.name === 'dispose' || m.name === 'close') {
      return false;
    }
    const ret = parseType(m.returnType ?? 'dynamic');
    return unwrapFuture(ret).isFuture || m.isAsync;
  });
}

/** JSON the code under test reads for [method] (from `X.fromJson` + return type). */
export function payloadFor(ctx: GenContext, samples: SampleBuilder, method: MethodInfo): Json | undefined {
  const ret = unwrapFuture(parseType(method.returnType ?? 'dynamic')).inner;
  if (ret.name === 'void') {
    return null;
  }
  const model = (method.body.constructed ?? []).map((c) => /^([A-Z]\w*)\.fromJson$/.exec(c)?.[1]).find((c) => c !== undefined && ctx.classNamed(c) !== undefined);
  let payload: Json;
  const modelClass = model === undefined ? undefined : ctx.classNamed(model);
  if (modelClass !== undefined) {
    const shape = samples.json(modelClass.decl);
    const obj = shape?.value ?? {};
    payload = ret.name === 'List' || ret.name === 'Iterable' ? [obj] : obj;
  } else {
    payload = samples.jsonValue(ret, method.name, 0);
  }
  // `response.data['user']` / `body['items']`: wrap the payload in that key.
  const wrapper = (method.body.indexKeys ?? []).find((k) => k.cast === null || /List|Map/.test(k.cast));
  if (wrapper !== undefined && model !== undefined) {
    payload = { [wrapper.key]: payload };
  }
  return payload;
}

function failureOutcome(body: BodyInfo, kind: 'dio' | 'http' | 'double', failingInTry: boolean, timeout: boolean): Outcome | undefined {
  const handled = body.hasTry === true && body.catchThrows !== true && failingInTry;
  if (handled) {
    return 'returns';
  }
  if (body.hasTry === true && body.catchThrows === true && failingInTry) {
    return 'throws';
  }
  if (kind === 'dio') {
    return 'throwsDio';
  }
  if (timeout) {
    return 'throwsTimeout';
  }
  if (kind === 'http' && body.checksStatusCode !== true) {
    // Without a status check the error body is parsed; most models reject it.
    return 'throws';
  }
  return kind === 'double' ? 'throws' : 'throws';
}

function outcomeExpect(call: string, outcome: Outcome, exceptionMatcher: string): string {
  switch (outcome) {
    case 'returns':
      return `await expectLater(${call}, completes);`;
    case 'throwsDio':
      return `await expectLater(() => ${call}, throwsA(isA<DioException>()));`;
    case 'throwsTimeout':
      return `await expectLater(() => ${call}, throwsA(isA<TimeoutException>()));`;
    case 'throws':
      return `await expectLater(() => ${call}, throwsA(${exceptionMatcher}));`;
  }
}

function successExpect(call: string, ret: DartType, listFromJson: boolean): string[] {
  if (ret.name === 'void' || ret.name === 'Null') {
    return [`await expectLater(${call}, completes);`];
  }
  if (ret.name === 'dynamic' || ret.name === 'Object') {
    return [`final result = await ${call};`, 'expect(result, isNotNull);'];
  }
  const nonNull = typeToString({ ...ret, nullable: false });
  const lines = [`final result = await ${call};`, `expect(result, isA<${nonNull}>());`];
  if (listFromJson) {
    lines.push('expect(result, hasLength(1));');
  }
  return lines;
}

function args(samples: SampleBuilder, m: MethodInfo): string {
  return m.params
    .filter((p) => p.isRequired)
    .map((p) => {
      const v = samples.value(p.type === '' ? 'dynamic' : p.type, p.name);
      return p.isNamed ? `${p.name}: ${v}` : v;
    })
    .join(', ');
}

function httpPrefix(ctx: GenContext, cls: ClassInfo): string {
  const file = ctx.classNamed(cls.name)?.file;
  const imp = file?.imports?.find((i) => i.uri === PACKAGES.http);
  return imp?.prefix === null || imp?.prefix === undefined ? '' : `${imp.prefix}.`;
}

const DIO_ADAPTER = `/// Answers every Dio request with [statusCode] and [body], or throws [error].
class FakeHttpClientAdapter implements HttpClientAdapter {
  int statusCode = 200;
  Object? body;
  DioExceptionType? error;
  final requests = <RequestOptions>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    final error = this.error;
    if (error != null) {
      throw DioException(requestOptions: options, type: error, message: 'Simulated \${error.name}');
    }
    return ResponseBody.fromString(
      jsonEncode(body),
      statusCode,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}`;

export function generateRepositoryTest(ctx: GenContext, item: MapItem, cls: ClassInfo): GeneratedTest {
  const doubles = new Doubles(ctx);
  const samples = new SampleBuilder(ctx, (t) => doubles.create(t));
  doubles.samples = samples;
  const located = ctx.classNamed(cls.name);
  if (located !== undefined) {
    ctx.importClassFile(located.file);
  }
  const deps = dependenciesOf(ctx, cls, { httpAware: true });
  const dio = deps.find((d) => d.kind === 'dio');
  const http = deps.find((d) => d.kind === 'http');
  const doubleDeps = deps.filter((d) => d.kind === 'double');
  const topLevel: string[] = [];
  const lines: string[] = [];
  const setUp: string[] = [];
  const scenarios: string[] = [];
  const hp = httpPrefix(ctx, cls);

  if (dio !== undefined) {
    ctx.addImport(PACKAGES.dio);
    ctx.addImport(PACKAGES.convert);
    ctx.addImport('dart:typed_data');
    topLevel.push(DIO_ADAPTER);
    lines.push('late FakeHttpClientAdapter adapter;');
    setUp.push('adapter = FakeHttpClientAdapter();');
  }
  if (http !== undefined) {
    ctx.addImport(PACKAGES.convert);
    ctx.addImport(PACKAGES.async);
    ctx.addImport(PACKAGES.httpTesting);
    if (hp === '') {
      ctx.addImport(PACKAGES.http);
    }
    lines.push('var statusCode = 200;', 'Object? responseBody;', 'Object? failure;', `late List<${hp}Request> requests;`);
    setUp.push('statusCode = 200;', 'responseBody = null;', 'failure = null;', `requests = <${hp}Request>[];`);
  }
  for (const d of doubleDeps) {
    lines.push(`late ${doubles.classFor(d.type)} ${d.variable};`);
    setUp.push(`${d.variable} = ${doubles.create(d.type)};`);
  }
  const httpClientExpr = `MockClient((request) async {
    requests.add(request);
    final error = failure;
    if (error != null) {
      throw error;
    }
    return ${hp}Response(jsonEncode(responseBody), statusCode, headers: {'content-type': 'application/json'});
  })`;
  const build = constructorCall(cls, deps, samples, (d: Dependency) => {
    if (d.kind === 'dio') {
      return 'Dio()..httpClientAdapter = adapter';
    }
    if (d.kind === 'http') {
      return httpClientExpr;
    }
    if (d.kind === 'double') {
      return d.variable;
    }
    return undefined;
  });
  const instance = lowerName(cls.name);
  const methods = publicAsyncMethods(cls);
  const body: string[] = [];
  body.push(`group('${cls.name}', () {`);
  for (const m of methods) {
    const calls = depCalls(m.body.calls ?? [], deps);
    const httpCalls = (m.body.calls ?? []).filter((c) => {
      const target = c.target.replace(/^this\./, '');
      return (dio?.fields.includes(target) === true || http?.fields.includes(target) === true || target === dio?.param.name || target === http?.param.name) && HTTP_VERBS.has(c.method);
    });
    if (calls.length === 0 && httpCalls.length === 0) {
      continue;
    }
    const ret = unwrapFuture(parseType(m.returnType ?? 'dynamic')).inner;
    const payload = payloadFor(ctx, samples, m);
    const payloadDart = payload === undefined ? 'null' : jsonToDart(payload, '      ');
    const listFromJson = (m.body.constructed ?? []).some((c) => c.endsWith('.fromJson')) && (ret.name === 'List' || ret.name === 'Iterable');
    const call = `${instance}.${m.name}(${args(samples, m)})`;
    ctx.useType(ret);
    const exceptionMatcher = (m.body.constructed ?? []).some((c) => /(Exception|Failure)$/.test(c)) ? 'isA<Exception>()' : 'anything';
    const failing = [...calls].filter((c) => !c.call.conditional && c.call.region !== 'catch').sort((a, b) => a.call.offset - b.call.offset)[0];
    const firstHttp = [...httpCalls].sort((a, b) => a.offset - b.offset)[0];
    const failingInTry = (failing?.call.region ?? firstHttp?.region) === 'try';
    const kind: 'dio' | 'http' | 'double' = httpCalls.length > 0 ? (dio !== undefined ? 'dio' : 'http') : 'double';

    body.push(`  group('${m.name}', () {`);
    // Success
    const successSetup: string[] = [];
    if (kind === 'dio') {
      successSetup.push(`adapter.body = ${payloadDart};`);
    } else if (kind === 'http') {
      successSetup.push(`responseBody = ${payloadDart};`);
    }
    successSetup.push(...stubAll(doubles, samples, calls, () => (payload === undefined ? undefined : payloadDart)));
    const verbCheck = firstHttp === undefined || !['get', 'post', 'put', 'patch', 'delete', 'head'].includes(firstHttp.method) ? [] : [kind === 'dio' ? `expect(adapter.requests.first.method, '${firstHttp.method.toUpperCase()}');` : `expect(requests.first.method, '${firstHttp.method.toUpperCase()}');`];
    body.push(
      `    test('returns data when the request succeeds', () async {`,
      ...successSetup.map((l) => `      ${l}`),
      `      final ${instance} = ${build};`,
      ...successExpect(call, ret, listFromJson).map((l) => `      ${l}`),
      ...verbCheck.map((l) => `      ${l}`),
      ...calls.filter((c) => !c.call.conditional && c.call.region !== 'catch').map((c) => `      ${doubles.verifyCalled(c.dep.variable, c.shape)}`),
      '    });',
    );
    scenarios.push(`${cls.name}.${m.name}: success`);

    // Error
    const errorOutcome = failureOutcome(m.body, kind, failingInTry, false);
    if (errorOutcome !== undefined && (kind !== 'double' || failing !== undefined)) {
      const errorSetup = errorSetupLines(kind, doubles, samples, calls, failing, payloadDart, payload, "Exception('Server error')");
      body.push(
        '',
        `    test('${errorOutcome === 'returns' ? 'handles' : 'throws on'} a server error', () async {`,
        ...errorSetup.map((l) => `      ${l}`),
        `      final ${instance} = ${build};`,
        `      ${outcomeExpect(call, errorOutcome, kind === 'double' && errorOutcome === 'throws' && m.body.hasTry !== true ? 'isA<Exception>()' : exceptionMatcher)}`,
        '    });',
      );
      scenarios.push(`${cls.name}.${m.name}: server error`);
    }

    // Timeout
    const timeoutOutcome = failureOutcome(m.body, kind, failingInTry, true);
    if (timeoutOutcome !== undefined && (kind !== 'double' || failing !== undefined)) {
      ctx.addImport(PACKAGES.async);
      const timeoutSetup = timeoutSetupLines(kind, doubles, samples, calls, failing, payloadDart, payload);
      const outcome = kind === 'double' && timeoutOutcome === 'throws' && m.body.hasTry !== true ? 'throwsTimeout' : timeoutOutcome;
      body.push(
        '',
        `    test('${outcome === 'returns' ? 'handles' : 'throws on'} a timeout', () async {`,
        ...timeoutSetup.map((l) => `      ${l}`),
        `      final ${instance} = ${build};`,
        `      ${outcomeExpect(call, outcome, exceptionMatcher)}`,
        '    });',
      );
      scenarios.push(`${cls.name}.${m.name}: timeout`);
    }
    body.push('  });', '');
  }
  if (body[body.length - 1] === '') {
    body.pop();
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
  const notes: string[] = [];
  if (methods.length === 0) {
    notes.push('No public async methods found.');
  }
  return {
    path: item.testPath,
    content: assemble(ctx, doubles, { className: cls.name, kindLabel: 'Repository/Service', mainBody: [...lines, ...body], topLevel }),
    devPackages: ctx.options.mock === 'mocktail' && doubleDeps.length > 0 ? ['mocktail'] : [],
    notes,
    scenarios,
  };
}

function errorSetupLines(
  kind: 'dio' | 'http' | 'double',
  doubles: Doubles,
  samples: SampleBuilder,
  calls: readonly DepCall[],
  failing: DepCall | undefined,
  payloadDart: string,
  payload: Json | undefined,
  error: string,
): string[] {
  if (kind === 'dio') {
    return ['adapter', "  ..statusCode = 500", "  ..body = <String, dynamic>{'message': 'Server error'};"];
  }
  if (kind === 'http') {
    return ['statusCode = 500;', "responseBody = <String, dynamic>{'message': 'Server error'};"];
  }
  const lines = stubAll(doubles, samples, calls, () => (payload === undefined ? undefined : payloadDart));
  if (failing !== undefined) {
    lines.push(doubles.stubFailure(failing.dep.variable, failing.shape, failing.decl?.returnType ?? null, error));
  }
  return lines;
}

function timeoutSetupLines(
  kind: 'dio' | 'http' | 'double',
  doubles: Doubles,
  samples: SampleBuilder,
  calls: readonly DepCall[],
  failing: DepCall | undefined,
  payloadDart: string,
  payload: Json | undefined,
): string[] {
  if (kind === 'dio') {
    return ['adapter.error = DioExceptionType.connectionTimeout;'];
  }
  if (kind === 'http') {
    return ["failure = TimeoutException('Simulated timeout');"];
  }
  const lines = stubAll(doubles, samples, calls, () => (payload === undefined ? undefined : payloadDart));
  if (failing !== undefined) {
    lines.push(doubles.stubFailure(failing.dep.variable, failing.shape, failing.decl?.returnType ?? null, "TimeoutException('Simulated timeout')"));
  }
  return lines;
}

function lowerName(name: string): string {
  const base = simpleName(name);
  return base.charAt(0).toLowerCase() + base.slice(1);
}
