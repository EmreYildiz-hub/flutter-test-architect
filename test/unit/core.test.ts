import * as assert from 'node:assert/strict';
import { parseType, splitTopLevel, unwrapFuture } from '../../src/core/dartTypes';
import { detectLayout, featureOf } from '../../src/core/layout';
import { resolveRelative } from '../../src/core/outline';
import { snakeCase, testPathFor } from '../../src/core/projectMap';
import { majorVersion, parseLockVersions, parsePubspec } from '../../src/core/pubspec';
import { detectStack, parseFlutterArchitectConfig } from '../../src/core/stack';

const PUBSPEC = `
name: shop
dependencies:
  flutter:
    sdk: flutter
  flutter_bloc: ^9.1.0
  get_it: ^8.0.0
  injectable: ^2.5.0
  dio: ^5.8.0
  go_router: ^14.0.0
  freezed_annotation: ^3.0.0
  local_pkg:
    path: ../local
dev_dependencies:
  flutter_test:
    sdk: flutter
  mocktail: ^1.0.4
  patrol: ^3.0.0
`;

describe('pubspec and stack detection', () => {
  it('reads dependencies and sdk/path sources', () => {
    const p = parsePubspec(PUBSPEC);
    assert.equal(p.name, 'shop');
    assert.ok(p.isFlutter);
    assert.equal(p.dependencies.get('dio'), '^5.8.0');
    assert.equal(p.dependencies.get('local_pkg'), 'path');
    assert.equal(p.devDependencies.get('flutter_test'), 'sdk:flutter');
  });

  it('detects state, DI, network, routing, models and test tools', () => {
    const s = detectStack(parsePubspec(PUBSPEC));
    assert.deepEqual(s.state, ['bloc']);
    assert.equal(s.di, 'injectable');
    assert.deepEqual(s.network, ['dio']);
    assert.equal(s.routing, 'go_router');
    assert.deepEqual(s.models, ['freezed', 'manual']);
    assert.equal(s.testing.mocktail, true);
    assert.equal(s.testing.blocTest, false);
    assert.equal(s.testing.patrol, true);
    assert.equal(s.fromFlutterArchitect, false);
  });

  it('uses .flutter_architect/config.json when present', () => {
    const config = parseFlutterArchitectConfig('{"architecture":"clean","stateManagement":"cubit","network":"http","routing":"auto_route","modelGeneration":"json_serializable","dependencyInjection":"get_it"}');
    assert.ok(config);
    const s = detectStack(parsePubspec('name: x\ndependencies:\n  flutter:\n    sdk: flutter\n'), { config });
    assert.deepEqual(s.state, ['bloc']);
    assert.deepEqual(s.network, ['http']);
    assert.equal(s.routing, 'auto_route');
    assert.equal(s.di, 'get_it');
    assert.ok(s.models.includes('json_serializable'));
    assert.equal(s.fromFlutterArchitect, true);
    assert.equal(parseFlutterArchitectConfig('not json'), undefined);
  });

  it('reads riverpod major versions from the lock file', () => {
    const lock = parseLockVersions('packages:\n  riverpod:\n    version: "3.5.0"\n  flutter_riverpod:\n    version: "3.5.0"\n');
    const s = detectStack(parsePubspec('name: x\ndependencies:\n  flutter_riverpod: ^3.0.0\n'), { lockVersions: lock });
    assert.equal(s.riverpodMajor, 3);
    assert.equal(majorVersion('^2.6.1'), 2);
    assert.equal(majorVersion(undefined), undefined);
  });
});

describe('layout detection', () => {
  it('feature-first with clean layers', () => {
    const l = detectLayout(['lib/main.dart', 'lib/features/auth/data/a.dart', 'lib/features/auth/domain/b.dart', 'lib/features/auth/presentation/c.dart', 'lib/features/todos/presentation/d.dart']);
    assert.equal(l.structure, 'feature_first_clean');
    assert.deepEqual(l.features, ['auth', 'todos']);
    assert.equal(featureOf(l, 'lib/features/todos/presentation/d.dart'), 'todos');
    assert.equal(featureOf(l, 'lib/main.dart'), undefined);
  });

  it('feature-first without layers, modules folder', () => {
    const l = detectLayout(['lib/modules/cart/cart_page.dart', 'lib/modules/cart/cart_notifier.dart']);
    assert.equal(l.structure, 'feature_first');
    assert.deepEqual(l.featureRoots, ['lib/modules']);
  });

  it('clean layers at the root, layered by type and flat', () => {
    assert.equal(detectLayout(['lib/data/a.dart', 'lib/domain/b.dart', 'lib/presentation/c.dart']).structure, 'layered_clean');
    assert.equal(detectLayout(['lib/models/a.dart', 'lib/screens/b.dart']).structure, 'layered');
    assert.equal(detectLayout(['lib/main.dart', 'lib/home.dart']).structure, 'flat');
    assert.equal(detectLayout(['lib/features/a/x.dart'], 'clean').structure, 'feature_first_clean');
  });
});

describe('dart types', () => {
  it('parses generics, prefixes, nullability and functions', () => {
    const t = parseType('Future<List<Todo>>');
    assert.equal(t.name, 'Future');
    assert.equal(t.args[0]?.name, 'List');
    assert.equal(t.args[0]?.args[0]?.name, 'Todo');
    assert.equal(unwrapFuture(t).inner.name, 'List');
    const c = parseType('http.Client?');
    assert.equal(c.name, 'http.Client');
    assert.equal(c.nullable, true);
    assert.equal(parseType('void Function(String)').isFunction, true);
    assert.equal(parseType('Map<String, List<int>>').args[1]?.args[0]?.name, 'int');
    assert.deepEqual(splitTopLevel('A, B<C, D>, E'), ['A', 'B<C, D>', 'E']);
  });
});

describe('paths', () => {
  it('names test files after the class, mirroring lib/', () => {
    assert.equal(snakeCase('TodosCubit'), 'todos_cubit');
    assert.equal(snakeCase('HTTPClientAdapter'), 'http_client_adapter');
    assert.equal(testPathFor('lib/features/auth/bloc/auth_bloc.dart', 'AuthBloc'), 'test/features/auth/bloc/auth_bloc_test.dart');
    assert.equal(testPathFor('lib/main.dart', 'App'), 'test/app_test.dart');
    assert.equal(resolveRelative('lib/a/b/c.dart', '../d.g.dart'), 'lib/a/d.g.dart');
  });
});
