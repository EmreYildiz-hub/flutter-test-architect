import * as assert from 'node:assert/strict';
import { GENERATED_MARKER } from '../../src/core/projectMap';
import { item, loadMap } from './helpers';

function kinds(sample: Parameters<typeof loadMap>[0]): Record<string, string> {
  return Object.fromEntries(loadMap(sample).items.map((i) => [i.name, i.kind]));
}

describe('project map from real analyzer output', () => {
  it('bloc + clean architecture sample', () => {
    const map = loadMap('bloc_clean_app');
    assert.equal(map.layout.structure, 'feature_first_clean');
    assert.deepEqual(map.stack.state, ['bloc']);
    assert.equal(map.stack.di, 'get_it');
    assert.deepEqual(kinds('bloc_clean_app'), {
      UserModel: 'model',
      AuthRepositoryImpl: 'repository',
      AuthBloc: 'bloc',
      LoginPage: 'page',
      TodoRemoteDataSource: 'repository',
      TodoModel: 'model',
      TodoRepositoryImpl: 'repository',
      Todo: 'entity',
      TodosCubit: 'cubit',
      TodoDetailPage: 'page',
      TodosPage: 'page',
      TodosView: 'page',
      App: 'widget',
    });
    assert.equal(item(map, 'TodosCubit').feature, 'todos');
    assert.equal(item(map, 'TodosCubit').testPath, 'test/features/todos/presentation/cubit/todos_cubit_test.dart');
    assert.deepEqual(
      map.routes.map((r) => `${r.path}→${r.widget}`),
      ['/login→LoginPage', '/todos→TodosPage', '/todos/:id→TodoDetailPage'],
    );
    // Abstract repositories, states and events are not test targets.
    assert.ok(!map.items.some((i) => ['TodoRepository', 'AuthRepository', 'TodosState', 'AuthState', 'LoginRequested'].includes(i.name)));
  });

  it('riverpod sample', () => {
    const map = loadMap('riverpod_app');
    assert.equal(map.layout.structure, 'layered');
    assert.equal(map.stack.riverpodMajor, 3);
    assert.deepEqual(kinds('riverpod_app'), {
      ShopApp: 'widget',
      CartItem: 'model',
      Product: 'model',
      CartNotifier: 'notifier',
      ProductsNotifier: 'notifier',
      ProductRepository: 'repository',
      CartScreen: 'page',
      ProductsScreen: 'page',
    });
    assert.deepEqual(map.routes.map((r) => r.path), ['/', '/cart']);
  });

  it('provider sample (feature-first, no clean layers)', () => {
    const map = loadMap('provider_app');
    assert.equal(map.layout.structure, 'feature_first');
    assert.deepEqual(kinds('provider_app'), {
      ApiClient: 'repository',
      CartNotifier: 'changeNotifier',
      Book: 'model',
      CatalogNotifier: 'changeNotifier',
      CatalogPage: 'page',
      CatalogService: 'repository',
    });
    assert.equal(item(map, 'CatalogPage').feature, 'catalog');
  });

  it('plain sample (setState, no state library)', () => {
    const map = loadMap('plain_app');
    assert.deepEqual(map.stack.state, []);
    assert.deepEqual(kinds('plain_app'), {
      WeatherApp: 'widget',
      Weather: 'model',
      HomeScreen: 'page',
      SettingsScreen: 'page',
      WeatherService: 'repository',
      TemperatureLabel: 'widget',
    });
  });

  it('marks classes that already have tests', () => {
    const tests = [
      { path: 'test/features/todos/presentation/cubit/todos_cubit_test.dart', content: '// manual' },
      { path: 'test/something_test.dart', content: "import 'x';\nvoid main() { test('UserModel', () { UserModel.fromJson({}); }); }" },
      { path: 'test/page_test.dart', content: `// ${GENERATED_MARKER} TodosPage (Page).\nclass MockTodosCubit {}\n// uses TodosCubit and Todo` },
    ];
    const map = loadMap('bloc_clean_app', tests);
    assert.deepEqual(item(map, 'TodosCubit').tests, ['test/features/todos/presentation/cubit/todos_cubit_test.dart']);
    assert.deepEqual(item(map, 'UserModel').tests, ['test/something_test.dart']);
    assert.deepEqual(item(map, 'TodosPage').tests, ['test/page_test.dart']);
    // A generated test covers its own class only, not the mocks it declares.
    assert.deepEqual(item(map, 'Todo').tests, []);
  });
});
