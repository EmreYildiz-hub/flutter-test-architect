/** Tests for data models (fromJson/toJson round trip) and value objects (equality). */
import { hasValueEquality, isFreezed } from '../core/classify';
import { parseType, simpleName } from '../core/dartTypes';
import type { ClassInfo } from '../core/outline';
import type { MapItem } from '../core/projectMap';
import { assemble, type GeneratedTest } from './assemble';
import { PACKAGES, type GenContext } from './context';
import { Doubles } from './doubles';
import { dartString, jsonToDart, mainConstructor, paramType, renameKey, SampleBuilder, usesGeneratedJson, type Json } from './samples';

/** Field name → JSON key, for fields whose value can be compared directly. */
function fieldKeys(cls: ClassInfo, json: Record<string, Json>): { field: string; key: string; type: string }[] {
  const result: { field: string; key: string; type: string }[] = [];
  if (usesGeneratedJson(cls)) {
    const ctor = mainConstructor(cls);
    const rename = /fieldRename:\s*FieldRename\.(\w+)/.exec(cls.annotations.find((a) => a.startsWith('JsonSerializable')) ?? '')?.[1] ?? 'none';
    for (const p of ctor?.params ?? []) {
      const ann = [...p.annotations, ...(cls.fields.find((f) => f.name === p.name)?.annotations ?? [])].find((a) => a.startsWith('JsonKey'));
      const key = (ann === undefined ? undefined : /name:\s*['"]([^'"]+)['"]/.exec(ann)?.[1]) ?? renameKey(p.name, rename);
      if (key in json) {
        result.push({ field: p.name, key, type: paramType(cls, p) });
      }
    }
    return result;
  }
  const fromJson = cls.constructors.find((k) => k.name === 'fromJson')?.body ?? cls.methods.find((m) => m.name === 'fromJson')?.body;
  for (const k of fromJson?.indexKeys ?? []) {
    if (k.arg === null || !(k.key in json) || result.some((r) => r.key === k.key)) {
      continue;
    }
    const field = cls.fields.find((f) => f.name === k.arg);
    if (field?.type !== null && field?.type !== undefined) {
      result.push({ field: k.arg, key: k.key, type: field.type });
    }
  }
  return result;
}

function expectedFieldValue(ctx: GenContext, type: string, value: Json): string | undefined {
  const t = parseType(type);
  const name = simpleName(t);
  if (value === null) {
    return undefined;
  }
  if ((name === 'String' && typeof value === 'string') || (['int', 'double', 'num'].includes(name) && typeof value === 'number') || (name === 'bool' && typeof value === 'boolean')) {
    return typeof value === 'string' ? dartString(value) : String(value);
  }
  if (name === 'DateTime' && typeof value === 'string') {
    return `DateTime.parse(${dartString(value)})`;
  }
  const en = ctx.index.enums.get(name);
  if (en !== undefined) {
    ctx.useName(name);
    const match = en.decl.values.find((v) => v.name === value || v.annotations.some((a) => a === `JsonValue('${String(value)}')` || a === `JsonValue("${String(value)}")` || a === `JsonValue(${String(value)})`));
    return match === undefined ? undefined : `${name}.${match.name}`;
  }
  if (name === 'List' && Array.isArray(value) && t.args[0] !== undefined && ['String', 'int', 'bool'].includes(simpleName(t.args[0]))) {
    return `[${value.map((v) => (typeof v === 'string' ? dartString(v) : String(v))).join(', ')}]`;
  }
  return undefined;
}

export function generateModelTest(ctx: GenContext, item: MapItem, cls: ClassInfo): GeneratedTest {
  const doubles = new Doubles(ctx);
  const samples = new SampleBuilder(ctx, (t) => doubles.create(t));
  doubles.samples = samples;
  const located = ctx.classNamed(cls.name);
  if (located !== undefined) {
    ctx.importClassFile(located.file);
  }
  const lines: string[] = [`group('${cls.name}', () {`];
  const scenarios: string[] = [];
  const notes: string[] = [];
  const shape = item.kind === 'model' ? samples.json(cls) : undefined;
  const hasToJson = cls.methods.some((m) => m.name === 'toJson') || usesGeneratedJson(cls);
  const equality = hasValueEquality(cls, ctx.index);

  if (shape !== undefined) {
    ctx.addImport(PACKAGES.convert);
    const json: Record<string, Json> = { ...shape.value };
    const unionCtors = cls.constructors.filter((k) => k.isFactory && k.name !== 'fromJson' && !k.name.startsWith('_'));
    if (isFreezed(cls) && unionCtors.length > 1) {
      json['runtimeType'] = unionCtors.find((k) => k.name === '')?.name === '' ? 'default' : (unionCtors[0]?.name ?? 'default');
    }
    lines.push(`  final json = ${jsonToDart(json, '  ')};`, '');
    const checks = fieldKeys(cls, json)
      .map((f) => ({ ...f, expected: expectedFieldValue(ctx, f.type, json[f.key] ?? null) }))
      .filter((f) => f.expected !== undefined);
    lines.push(`  test('fromJson reads the fields', () {`, `    final model = ${cls.name}.fromJson(json);`, `    expect(model, isA<${cls.name}>());`);
    for (const c of checks) {
      lines.push(`    expect(model.${c.field}, ${c.expected});`);
    }
    lines.push('  });');
    scenarios.push(`${cls.name}: fromJson`);
    if (hasToJson) {
      const jsonKeys = Object.keys(json);
      const toKeys = shape.generated ? jsonKeys : shape.toJsonKeys;
      const sameKeys = toKeys.length === jsonKeys.length && jsonKeys.every((k) => toKeys.includes(k));
      lines.push('', `  test('toJson writes what fromJson reads (round trip)', () {`, `    final model = ${cls.name}.fromJson(json);`, '    final encoded = jsonDecode(jsonEncode(model.toJson())) as Map<String, dynamic>;');
      if (sameKeys) {
        lines.push('    expect(encoded, equals(json));');
      } else {
        const common = jsonKeys.filter((k) => toKeys.includes(k));
        notes.push(`toJson writes different keys than fromJson reads; only ${common.join(', ') || 'no'} keys are compared.`);
        lines.push(`    for (final key in ${common.length === 0 ? '<String>[]' : `[${common.map(dartString).join(', ')}]`}) {`, '      expect(encoded[key], json[key], reason: key);', '    }');
      }
      lines.push('  });');
      scenarios.push(`${cls.name}: toJson round trip`);
      if (equality) {
        lines.push(
          '',
          `  test('fromJson(toJson()) equals the original', () {`,
          `    final model = ${cls.name}.fromJson(json);`,
          `    final copy = ${cls.name}.fromJson(jsonDecode(jsonEncode(model.toJson())) as Map<String, dynamic>);`,
          '    expect(copy, model);',
          '  });',
        );
        scenarios.push(`${cls.name}: equality after round trip`);
      }
    }
  } else if (item.kind === 'model') {
    notes.push('Could not work out the JSON keys; only construction is tested.');
  }

  if (item.kind === 'entity' || (shape === undefined && equality)) {
    const a = samples.construct(cls);
    if (a !== undefined) {
      lines.push(
        `  test('instances with the same values are equal', () {`,
        `    final a = ${a};`,
        `    final b = ${a};`,
        '    expect(a, b);',
        '    expect(a.hashCode, b.hashCode);',
        '  });',
      );
      scenarios.push(`${cls.name}: value equality`);
      const different = alternative(cls, ctx);
      if (different !== undefined) {
        const alt = samples.construct(different.cls)?.replace(different.from, different.to);
        if (alt !== undefined && alt !== a) {
          lines.push('', `  test('instances with different values are not equal', () {`, `    expect(${a}, isNot(${alt}));`, '  });');
          scenarios.push(`${cls.name}: inequality`);
        }
      }
    }
  }
  lines.push('});');
  return {
    path: item.testPath,
    content: assemble(ctx, doubles, { className: cls.name, kindLabel: item.kind === 'model' ? 'Model' : 'Value object', mainBody: lines }),
    devPackages: [],
    notes,
    scenarios,
  };
}

/** Text replacement giving another instance that differs in its first String/int/bool field. */
function alternative(cls: ClassInfo, ctx: GenContext): { cls: ClassInfo; from: string; to: string } | undefined {
  const ctor = mainConstructor(cls);
  for (const p of ctor?.params ?? []) {
    if (!p.isRequired) {
      continue;
    }
    const type = simpleName(parseType(paramType(cls, p, ctx)));
    const prefix = p.isNamed ? `${p.name}: ` : '';
    if (type === 'int') {
      return { cls, from: `${prefix}1`, to: `${prefix}2` };
    }
    if (type === 'bool') {
      return { cls, from: `${prefix}true`, to: `${prefix}false` };
    }
    if (type === 'String' && p.isNamed) {
      return { cls, from: `${prefix}'`, to: `${prefix}'other-` };
    }
  }
  return undefined;
}
