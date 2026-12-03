import * as assert from 'node:assert/strict';
import type { ClassInfo } from '../../src/core/outline';
import { isLiteral, isSelfContained } from '../../src/generators/assemble';
import { GenContext } from '../../src/generators/context';
import { defaultOptions, generateTest, missingDevPackages } from '../../src/generators';
import { Doubles } from '../../src/generators/doubles';
import { jsonToDart, renameKey, SampleBuilder } from '../../src/generators/samples';
import { item, loadMap, SAMPLES } from './helpers';

const MOCKTAIL = { mock: 'mocktail', blocTest: true } as const;
const FAKES = { mock: 'fakes', blocTest: false } as const;

function gen(sample: Parameters<typeof loadMap>[0], name: string, options: { mock: 'mocktail' | 'fakes'; blocTest: boolean } = MOCKTAIL): string {
  const map = loadMap(sample);
  return generateTest(map, item(map, name), options).content;
}

function decl(ctx: GenContext, name: string): ClassInfo {
  const found = ctx.classNamed(name);
  assert.ok(found, name);
  return found.decl;
}

function samplesFor(sample: Parameters<typeof loadMap>[0]): { ctx: GenContext; samples: SampleBuilder } {
  const ctx = new GenContext(loadMap(sample), MOCKTAIL);
  const doubles = new Doubles(ctx);
  const samples = new SampleBuilder(ctx, (t) => doubles.create(t));
  return { ctx, samples };
}

describe('sample values and JSON', () => {
  it('json_serializable: field rename, @JsonKey and @JsonValue', () => {
    const { ctx, samples } = samplesFor('bloc_clean_app');
    const shape = samples.json(decl(ctx, 'TodoModel'));
    assert.deepEqual(shape?.value, {
      id: 1,
      title: 'title',
      is_done: true,
      created_at: '2024-01-01T00:00:00.000Z',
      tags: ['tag'],
      priority: 'low',
      description: 'note',
    });
    assert.equal(shape?.generated, true);
  });

  it('manual fromJson: keys, casts and nested argument mapping', () => {
    const { ctx, samples } = samplesFor('plain_app');
    assert.deepEqual(samples.json(decl(ctx, 'Weather'))?.value, {
      city: 'city',
      temp: 1.5,
      condition: 'sunny',
      updated_at: '2024-01-01T00:00:00.000Z',
    });
    const user = samplesFor('bloc_clean_app');
    const shape = user.samples.json(decl(user.ctx, 'UserModel'));
    assert.deepEqual(Object.keys(shape?.value ?? {}), ['id', 'email', 'full_name', 'avatar_url']);
    assert.deepEqual(shape?.toJsonKeys, ['id', 'email', 'full_name', 'avatar_url']);
  });

  it('freezed: constructor params and @Default', () => {
    const { ctx, samples } = samplesFor('riverpod_app');
    assert.deepEqual(samples.json(decl(ctx, 'Product'))?.value, { id: 'id-1', name: 'name', price: 1.5, stock: 1, image_url: 'https://example.com/image.png' });
    assert.equal(samples.construct(decl(ctx, 'Product')), "Product(id: 'id-1', name: 'name', price: 1.5)");
  });

  it('builds Dart values for collections and project types', () => {
    const { samples } = samplesFor('bloc_clean_app');
    assert.equal(samples.value('List<Todo>', 'todos'), "<Todo>[Todo(id: 1, title: 'title')]");
    assert.equal(samples.value('Map<String, int>'), "<String, int>{'key': 1}");
    assert.equal(samples.value('String', 'email'), "'user@example.com'");
    assert.equal(samples.value('void Function(String)'), '(_) {}');
    assert.equal(samples.value('TodoPriority'), 'TodoPriority.values.first');
    assert.equal(samples.value('TodoRepository'), 'MockTodoRepository()');
  });

  it('renames keys and prints JSON as Dart', () => {
    assert.equal(renameKey('createdAt', 'snake'), 'created_at');
    assert.equal(renameKey('createdAt', 'kebab'), 'created-at');
    assert.equal(renameKey('createdAt', 'pascal'), 'CreatedAt');
    assert.equal(jsonToDart({ a: [1, 'x'], b: null }), "<String, dynamic>{\n  'a': <dynamic>[\n    1,\n    'x',\n  ],\n  'b': null,\n}");
  });

  it('recognises self-contained expressions and literals', () => {
    assert.ok(isSelfContained('const TodosState()'));
    assert.ok(isSelfContained('TodosState(status: TodosStatus.loading)'));
    assert.ok(!isSelfContained('AuthAuthenticated(user)'));
    assert.ok(isLiteral('TodosStatus.loading'));
    assert.ok(isLiteral("'x'"));
    assert.ok(!isLiteral('todos'));
  });
});

describe('Bloc / Cubit tests', () => {
  it('cubit: initial state, emitted states from emit() calls and error path', () => {
    const code = gen('bloc_clean_app', 'TodosCubit');
    assert.match(code, /expect\(cubit\.state, const TodosState\(\)\);/);
    assert.match(code, /blocTest<TodosCubit, TodosState>\(\n\s+'load\(\) succeeds'/);
    assert.match(code, /isA<TodosState>\(\)\.having\(\(s\) => s\.status, 'status', TodosStatus\.loading\),\n\s+isA<TodosState>\(\)\.having\(\(s\) => s\.status, 'status', TodosStatus\.success\)/);
    assert.match(code, /'load\(\) handles an error from repository'/);
    assert.match(code, /TodosStatus\.failure/);
    assert.match(code, /when\(\(\) => repository\.getTodos\(\)\)\.thenAnswer\(\(_\) async => <Todo>\[Todo\(id: 1, title: 'title'\)\]\);/);
    assert.match(code, /class MockTodoRepository extends Mock implements TodoRepository \{\}/);
    // remove() has no try/catch: the error escapes.
    assert.match(code, /'remove\(\) reports an error from repository'[\s\S]*?errors: \(\) => \[isA<Exception>\(\)\]/);
    assert.match(code, /import 'package:bloc_clean_app\/features\/todos\/presentation\/cubit\/todos_cubit.dart';/);
  });

  it('bloc: one scenario per event, named-argument matchers', () => {
    const code = gen('bloc_clean_app', 'AuthBloc');
    assert.match(code, /act: \(bloc\) => bloc\.add\(LoginRequested\(email: 'user@example\.com', password: 'secret123'\)\)/);
    assert.match(code, /const AuthLoading\(\),\n\s+isA<AuthAuthenticated>\(\),/);
    assert.match(code, /const AuthLoading\(\),\n\s+isA<AuthFailure>\(\),/);
    assert.match(code, /authRepository\.login\(email: any\(named: 'email'\), password: any\(named: 'password'\)\)/);
    assert.match(code, /LogoutRequested event succeeds/);
  });

  it('without bloc_test and mocktail: plain tests with fakes', () => {
    const code = gen('bloc_clean_app', 'TodosCubit', FAKES);
    assert.doesNotMatch(code, /bloc_test|mocktail/);
    assert.match(code, /class FakeTodoRepository implements TodoRepository/);
    assert.match(code, /repository\.answers\[#getTodos\] = \(\) => Future<List<Todo>>\.value/);
    assert.match(code, /runZonedGuarded/);
    assert.match(code, /expect\(repository\.calls, contains\(#getTodos\)\);/);
  });
});

describe('repository tests', () => {
  it('Dio: fake adapter with success, server error and timeout', () => {
    const code = gen('bloc_clean_app', 'AuthRepositoryImpl');
    assert.match(code, /class FakeHttpClientAdapter implements HttpClientAdapter/);
    assert.match(code, /adapter\.body = <String, dynamic>\{\n\s+'user': <String, dynamic>\{/);
    assert.match(code, /AuthRepositoryImpl\(dio: Dio\(\)\.\.httpClientAdapter = adapter\)/);
    assert.match(code, /expect\(adapter\.requests\.first\.method, 'POST'\);/);
    assert.match(code, /throwsA\(isA<DioException>\(\)\)/);
    assert.match(code, /adapter\.error = DioExceptionType\.connectionTimeout;/);
  });

  it('Dio with try/catch that rethrows a domain exception', () => {
    const code = gen('bloc_clean_app', 'TodoRemoteDataSource');
    assert.match(code, /group\('createTodo'[\s\S]*?throwsA\(isA<Exception>\(\)\)/);
    assert.match(code, /expect\(result, hasLength\(1\)\);/);
  });

  it('package:http: MockClient, wrapped payload, handled errors', () => {
    const code = gen('riverpod_app', 'ProductRepository');
    assert.match(code, /import 'package:http\/testing.dart';/);
    assert.match(code, /MockClient\(\(request\) async \{/);
    assert.match(code, /http\.Response\(jsonEncode\(responseBody\)/);
    assert.match(code, /responseBody = <String, dynamic>\{\n\s+'items': <dynamic>\[/);
    assert.match(code, /throwsA\(isA<TimeoutException>\(\)\)/);
    assert.match(code, /group\('findProduct'[\s\S]*?handles a server error/);
  });

  it('collaborator repositories: mocks, error and timeout', () => {
    const code = gen('bloc_clean_app', 'TodoRepositoryImpl');
    assert.match(code, /class MockTodoRemoteDataSource extends Mock implements TodoRemoteDataSource \{\}/);
    assert.match(code, /Future<List<TodoModel>>\.error\(TimeoutException\('Simulated timeout'\)\)/);
    const catalog = gen('provider_app', 'CatalogService');
    // getJson returns dynamic: the stub returns the JSON the caller parses.
    assert.match(catalog, /when\(\(\) => api\.getJson\(any\(\)\)\)\.thenAnswer\(\(_\) async => <dynamic>\[/);
  });
});

describe('model, notifier and widget tests', () => {
  it('model: fromJson fields and round trip', () => {
    const code = gen('bloc_clean_app', 'TodoModel');
    assert.match(code, /expect\(model\.isDone, true\);/);
    assert.match(code, /expect\(model\.priority, TodoPriority\.low\);/);
    assert.match(code, /expect\(model\.createdAt, DateTime\.parse\('2024-01-01T00:00:00\.000Z'\)\);/);
    assert.match(code, /expect\(encoded, equals\(json\)\);/);
    const entity = gen('bloc_clean_app', 'Todo');
    assert.match(entity, /expect\(a, b\);/);
    assert.match(entity, /isNot\(Todo\(id: 2, title: 'title'\)\)/);
  });

  it('riverpod: container with overrides and retry disabled', () => {
    const code = gen('riverpod_app', 'ProductsNotifier');
    assert.match(code, /ProviderContainer\(overrides: \[productRepositoryProvider\.overrideWithValue\(productRepository\)\], retry: \(_, __\) => null\)/);
    assert.match(code, /await container\.read\(productsProvider\.future\)/);
    assert.match(code, /build exposes the error when productRepository fails/);
    assert.match(code, /refresh exposes the error/);
    const cart = gen('riverpod_app', 'CartNotifier');
    assert.match(cart, /expect\(container\.read\(cartProvider\), equals\(const \[\]\)\);/);
  });

  it('widget: MockCubit + get_it registration for pages that create their cubit', () => {
    const code = gen('bloc_clean_app', 'TodosPage');
    assert.match(code, /class MockTodosCubit extends MockCubit<TodosState> implements TodosCubit \{\}/);
    assert.match(code, /whenListen\(todosCubit, Stream<TodosState>\.empty\(\), initialState: const TodosState\(\)\);/);
    assert.match(code, /GetIt\.instance\.registerFactory<TodosCubit>\(\(\) => todosCubit\);/);
    assert.match(code, /when\(\(\) => todosCubit\.load\(\)\)\.thenAnswer\(\(_\) async \{\}\);/);
    assert.match(code, /renders status failure/);
    const login = gen('bloc_clean_app', 'LoginPage');
    assert.match(login, /MockBloc<AuthEvent, AuthState>/);
    assert.match(login, /renders AuthFailure/);
  });

  it('widget: riverpod fake notifiers and provider ChangeNotifiers', () => {
    const products = gen('riverpod_app', 'ProductsScreen');
    assert.match(products, /class FakeProductsNotifier extends ProductsNotifier \{\n\s+@override\n\s+Future<List<Product>> build\(\) async =>/);
    assert.match(products, /ProviderScope\(overrides: \[productsProvider\.overrideWith\(\(\) => FakeProductsNotifier\(\)\)/);
    const catalog = gen('provider_app', 'CatalogPage');
    assert.match(catalog, /ChangeNotifierProvider<CatalogNotifier>\.value\(value: catalogNotifier\)/);
    assert.match(catalog, /ChangeNotifierProvider<CartNotifier>\.value\(value: cartNotifier\)/);
  });
});

describe('dev_dependencies', () => {
  it('lists the packages the generated tests need and the project lacks', () => {
    const map = loadMap('bloc_clean_app');
    const tests = map.items.map((i) => generateTest(map, i, defaultOptions(map)));
    assert.deepEqual(missingDevPackages(map, tests), ['bloc_test', 'mocktail']);
    const withPackages = loadMap('bloc_clean_app', [], ['bloc_test', 'mocktail']);
    assert.deepEqual(missingDevPackages(withPackages, tests), []);
    const fakes = map.items.map((i) => generateTest(map, i, FAKES));
    assert.deepEqual(missingDevPackages(map, fakes), []);
  });

  it('generates a test for every item of every sample', () => {
    for (const sample of SAMPLES) {
      const map = loadMap(sample);
      for (const i of map.items) {
        for (const options of [MOCKTAIL, FAKES]) {
          const t = generateTest(map, i, options);
          assert.ok(t.content.includes('void main() {'), `${sample} ${i.name}`);
          assert.ok(t.scenarios.length > 0, `${sample} ${i.name} has scenarios`);
          assert.equal(t.path, i.testPath);
        }
      }
    }
  });
});
