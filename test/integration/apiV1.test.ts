import * as assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { FlutterTestArchitectV1 } from '../../src/api/v1';
import type { ExtensionApi } from '../../src/extension';

describe('API v1', () => {
  let api: FlutterTestArchitectV1;
  let id: string;
  let pubspec: string;

  const rejects = (promise: Promise<unknown>, code: string) =>
    assert.rejects(promise, (e: Error & { code?: string }) => {
      assert.equal(e.code, code, e.message);
      return true;
    });
  const classId = async (name: string) => {
    const found = (await api.classes(id)).find((c) => c.name === name);
    assert.ok(found, name);
    return found.id;
  };

  before(async () => {
    const ext = vscode.extensions.getExtension<ExtensionApi>('EmreY.flutter-test-architect');
    assert.ok(ext);
    api = (await ext.activate()).v1;
    const project = (await api.projects()).find((p) => p.name === 'plain_app');
    assert.ok(project);
    assert.ok(project.total > 3);
    id = project.id;
    assert.ok(!existsSync(join(id, 'test')), 'the sample starts without tests');
    pubspec = readFileSync(join(id, 'pubspec.yaml'), 'utf8');
  });

  afterEach(async () => {
    rmSync(join(id, 'test'), { recursive: true, force: true });
    await api.classes(id);
  });

  it('previews, generates without packages or dialogs, and keeps existing tests', async () => {
    const label = await classId('TemperatureLabel');
    const preview = await api.preview(id, [label]);
    assert.deepEqual(preview.create, ['test/widgets/temperature_label_test.dart']);
    assert.ok(!existsSync(join(id, 'test')));

    const first = await api.generate(id, [label]);
    assert.deepEqual(first.written, preview.create);
    assert.ok(first.scenarios > 0);
    const file = join(id, 'test/widgets/temperature_label_test.dart');
    writeFileSync(file, '// mine\n');
    const second = await api.generate(id, [label]);
    assert.deepEqual(second.written, []);
    assert.deepEqual(second.skipped, preview.create);
    assert.equal(readFileSync(file, 'utf8'), '// mine\n');

    const all = await api.generate(id, 'missing');
    assert.ok(all.written.length > 1);
    assert.deepEqual(all.failed, []);
    assert.deepEqual(all.addedPackages, []);
    assert.equal(readFileSync(join(id, 'pubspec.yaml'), 'utf8'), pubspec);
  });

  it('runs tests and returns the result', async () => {
    const label = await classId('TemperatureLabel');
    await rejects(api.run(id, label), 'noTest');
    const none = await api.run(id);
    assert.equal(none.ok, false);
    assert.ok(none.error);

    await api.generate(id, [label]);
    const good = await api.run(id, label);
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.ok(good.passed > 0);

    writeFileSync(
      join(id, 'test/broken_test.dart'),
      "import 'package:flutter_test/flutter_test.dart';\nvoid main() {\n  test('adds', () => expect(1 + 1, 3));\n}\n",
    );
    const running = api.run(id);
    await rejects(api.run(id), 'busy');
    const bad = await running;
    assert.equal(bad.ok, false);
    assert.equal(bad.failed, 1);
    assert.equal(bad.failures[0]?.name, 'adds');
    assert.equal(bad.failures[0]?.file, 'test/broken_test.dart');
    assert.match(bad.failures[0]?.message ?? '', /Expected: <3>/);
  });

  it('rejects unknown projects and classes', async () => {
    await rejects(api.classes('/nowhere'), 'projectMissing');
    await rejects(api.generate(id, ['lib/x.dart#X']), 'classMissing');
  });
});
