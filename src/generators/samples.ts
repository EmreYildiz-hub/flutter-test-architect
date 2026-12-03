/**
 * Sample values for generated tests: Dart expressions for constructor
 * arguments and JSON payloads that a model's `fromJson` accepts.
 */
import { isFreezed } from '../core/classify';
import { parseType, simpleName, splitTopLevel, typeToString, unwrapFuture, type DartType } from '../core/dartTypes';
import { baseTypeName, type ClassInfo, type ConstructorInfo, type ParamInfo } from '../core/outline';
import type { GenContext } from './context';

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

const MAX_DEPTH = 4;
export const SAMPLE_DATE_ISO = '2024-01-01T00:00:00.000Z';

export function dartString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$').replace(/\n/g, '\\n')}'`;
}

function stringFor(hint: string): string {
  const h = hint.toLowerCase();
  if (h.includes('email')) {
    return 'user@example.com';
  }
  if (h.includes('password')) {
    return 'secret123';
  }
  if (/(url|link|image|avatar|photo|uri)/.test(h)) {
    return 'https://example.com/image.png';
  }
  if (h.includes('phone')) {
    return '+905551112233';
  }
  if (/(^id|Id|ID)$/.test(hint) || h === 'isbn') {
    return 'id-1';
  }
  if (h.includes('date') || /[a-z]At$/.test(hint)) {
    return SAMPLE_DATE_ISO;
  }
  return hint === '' ? 'value' : hint;
}

/** Test doubles requested while building samples (abstract or external types). */
export interface DoubleRequester {
  (type: DartType): string;
}

/** Resolves the declared type of a constructor parameter (`this.x` → field type). */
export function paramType(cls: ClassInfo, p: ParamInfo, ctx?: GenContext): string {
  if (p.type !== '') {
    return p.type;
  }
  const field = cls.fields.find((f) => f.name === p.name);
  if (field?.type !== null && field?.type !== undefined) {
    return field.type;
  }
  if (p.isSuperFormal && ctx !== undefined && cls.superclass !== null) {
    const parent = ctx.classNamed(baseTypeName(cls.superclass));
    if (parent !== undefined) {
      for (const k of parent.decl.constructors) {
        const pp = k.params.find((x) => x.name === p.name);
        if (pp !== undefined) {
          return paramType(parent.decl, pp, ctx);
        }
      }
    }
  }
  return '';
}

/** The constructor tests use to build an instance (unnamed first, no fromJson). */
export function mainConstructor(cls: ClassInfo): ConstructorInfo | undefined {
  const usable = cls.constructors.filter((k) => !k.name.startsWith('_') && k.name !== 'fromJson' && k.name !== 'fromMap');
  return usable.find((k) => k.name === '') ?? usable.find((k) => !k.isFactory) ?? usable[0];
}

export class SampleBuilder {
  constructor(
    private readonly ctx: GenContext,
    private readonly requestDouble: DoubleRequester,
  ) {}

  /** A Dart expression of [typeSource]; [hint] is the parameter/field name. */
  value(typeSource: string | DartType, hint = '', depth = 0): string {
    const type = typeof typeSource === 'string' ? parseType(typeSource) : typeSource;
    if (type.nullable && depth >= 2) {
      return 'null';
    }
    if (type.isFunction) {
      return functionSample(type);
    }
    if (type.isRecord) {
      return type.nullable ? 'null' : `throw UnimplementedError('record sample')`;
    }
    const name = simpleName(type);
    switch (name) {
      case 'String':
        return dartString(stringFor(hint));
      case 'int':
        return '1';
      case 'double':
        return '1.5';
      case 'num':
        return '1';
      case 'bool':
        return 'true';
      case 'DateTime':
        return 'DateTime.utc(2024, 1, 1)';
      case 'Duration':
        return 'const Duration(seconds: 1)';
      case 'Uri':
        return "Uri.parse('https://example.com')";
      case 'dynamic':
      case 'Object':
        return dartString(stringFor(hint));
      case 'void':
      case 'Null':
        return 'null';
      case 'List':
      case 'Iterable': {
        const item = type.args[0];
        if (item === undefined) {
          return '<dynamic>[]';
        }
        this.ctx.useType(item);
        return depth >= MAX_DEPTH ? `<${typeToString(item)}>[]` : `<${typeToString(item)}>[${this.value(item, singular(hint), depth + 1)}]`;
      }
      case 'Set': {
        const item = type.args[0];
        if (item === undefined) {
          return '<dynamic>{}';
        }
        this.ctx.useType(item);
        return depth >= MAX_DEPTH ? `<${typeToString(item)}>{}` : `<${typeToString(item)}>{${this.value(item, singular(hint), depth + 1)}}`;
      }
      case 'Map': {
        const [k, v] = type.args;
        if (k === undefined || v === undefined || v.name === 'dynamic' || depth >= MAX_DEPTH) {
          return k === undefined || v === undefined ? '<String, dynamic>{}' : `<${typeToString(k)}, ${typeToString(v)}>{}`;
        }
        this.ctx.useType(k);
        this.ctx.useType(v);
        return `<${typeToString(k)}, ${typeToString(v)}>{${this.value(k, 'key', depth + 1)}: ${this.value(v, hint, depth + 1)}}`;
      }
      case 'Future':
      case 'FutureOr': {
        const inner = unwrapFuture(type).inner;
        return `Future<${typeToString(inner)}>.value(${this.value(inner, hint, depth + 1)})`;
      }
      case 'Stream': {
        const inner = unwrapFuture(type).inner;
        return `Stream<${typeToString(inner)}>.value(${this.value(inner, hint, depth + 1)})`;
      }
      case 'Color':
        this.ctx.addImport('package:flutter/material.dart');
        return 'const Color(0xFF000000)';
      case 'Key':
        return type.nullable ? 'null' : "const ValueKey('key')";
      case 'TextEditingController':
        return 'TextEditingController()';
      default:
        break;
    }
    const en = this.ctx.index.enums.get(name);
    if (en !== undefined) {
      this.ctx.useName(name);
      return `${type.name}.values.first`;
    }
    const cls = this.ctx.classNamed(name);
    if (cls !== undefined && depth < MAX_DEPTH) {
      const built = this.construct(cls.decl, depth);
      if (built !== undefined) {
        return built;
      }
    }
    if (type.nullable) {
      return 'null';
    }
    return this.requestDouble(type);
  }

  /** `Todo(id: 1, title: 'title')` or undefined when no usable constructor exists. */
  construct(cls: ClassInfo, depth = 0): string | undefined {
    let target = cls;
    if ((cls.isAbstract && !isFreezed(cls)) || cls.isSealed) {
      const subs = this.ctx.index.subclassesOf(cls.name).filter((s) => !s.decl.isAbstract && !s.decl.isSealed && !s.decl.name.startsWith('_'));
      subs.sort((a, b) => requiredCount(a.decl) - requiredCount(b.decl));
      const first = subs[0];
      if (first === undefined) {
        return undefined;
      }
      target = first.decl;
    }
    const ctor = mainConstructor(target);
    this.ctx.useName(target.name);
    if (ctor === undefined) {
      return target.constructors.length === 0 ? `${target.name}()` : undefined;
    }
    const args: string[] = [];
    for (const p of ctor.params) {
      if (!p.isRequired || p.name === 'key') {
        continue;
      }
      const type = paramType(target, p, this.ctx);
      const value = type === '' ? dartString(stringFor(p.name)) : this.value(type, p.name, depth + 1);
      args.push(p.isNamed ? `${p.name}: ${value}` : value);
    }
    const callee = ctor.name === '' ? target.name : `${target.name}.${ctor.name}`;
    return `${callee}(${args.join(', ')})`;
  }

  // ---------------------------------------------------------------------------
  // JSON
  // ---------------------------------------------------------------------------

  /** JSON keys + values `ClassName.fromJson` accepts, or undefined if unknown. */
  json(cls: ClassInfo, depth = 0): JsonShape | undefined {
    if (usesGeneratedJson(cls)) {
      return this.generatedJson(cls, depth);
    }
    return this.manualJson(cls, depth);
  }

  private generatedJson(cls: ClassInfo, depth: number): JsonShape | undefined {
    const ctor = mainConstructor(cls);
    if (ctor === undefined) {
      return undefined;
    }
    const rename = fieldRename(cls);
    const value: Record<string, Json> = {};
    for (const p of ctor.params) {
      const jsonKey = [...p.annotations, ...(cls.fields.find((f) => f.name === p.name)?.annotations ?? [])].find((a) => a.startsWith('JsonKey'));
      if (jsonKey !== undefined && /(includeFromJson:\s*false|ignore:\s*true)/.test(jsonKey)) {
        continue;
      }
      const explicit = jsonKey === undefined ? undefined : /name:\s*['"]([^'"]+)['"]/.exec(jsonKey)?.[1];
      const key = explicit ?? renameKey(p.name, rename);
      value[key] = this.jsonValue(parseType(paramType(cls, p, this.ctx)), p.name, depth);
    }
    return { value, toJsonKeys: Object.keys(value), generated: true };
  }

  private manualJson(cls: ClassInfo, depth: number): JsonShape | undefined {
    const fromJson = cls.constructors.find((k) => k.name === 'fromJson')?.body ?? cls.methods.find((m) => m.name === 'fromJson')?.body;
    if (fromJson === undefined) {
      return undefined;
    }
    const param = fromJson.jsonParam ?? 'json';
    const value: Record<string, Json> = {};
    for (const k of fromJson.indexKeys ?? []) {
      if (k.target !== param || k.key in value) {
        continue;
      }
      value[k.key] = this.manualJsonValue(cls, k.arg, k.cast, k.argSource ?? '', k.key, depth);
    }
    const toJson = cls.methods.find((m) => m.name === 'toJson' || m.name === 'toMap');
    return { value, toJsonKeys: toJson?.body.mapKeys ?? [], generated: false };
  }

  private manualJsonValue(cls: ClassInfo, arg: string | null, cast: string | null, source: string, key: string, depth: number): Json {
    const fieldType = fieldTypeFor(cls, arg);
    if (/DateTime\.(try)?[pP]arse/.test(source)) {
      return SAMPLE_DATE_ISO;
    }
    if (/fromMillisecondsSinceEpoch/.test(source)) {
      return 1704067200000;
    }
    const nested = /\b([A-Z]\w*)\.fromJson\b/.exec(source)?.[1];
    if (nested !== undefined) {
      const nestedCls = this.ctx.classNamed(nested);
      const shape = nestedCls === undefined || depth >= MAX_DEPTH ? undefined : this.json(nestedCls.decl, depth + 1);
      const obj = shape?.value ?? {};
      return /as List|\.map\(|List</.test(source) || fieldType?.name === 'List' ? [obj] : obj;
    }
    if (/values\.(byName|firstWhere)/.test(source) || (fieldType !== undefined && this.ctx.index.enums.has(simpleName(fieldType)))) {
      const enumName = fieldType === undefined ? /\b([A-Z]\w*)\.values/.exec(source)?.[1] : simpleName(fieldType);
      const en = enumName === undefined ? undefined : this.ctx.index.enums.get(enumName);
      return en?.decl.values[0]?.name ?? 'value';
    }
    const castType = cast === null ? undefined : parseType(cast);
    if (fieldType !== undefined && fieldType.name !== 'dynamic') {
      return this.jsonValue(fieldType, arg ?? key, depth);
    }
    if (castType !== undefined) {
      return this.jsonValue(castType, arg ?? key, depth);
    }
    return stringFor(arg ?? key);
  }

  jsonValue(type: DartType, hint: string, depth: number): Json {
    const name = simpleName(type);
    switch (name) {
      case 'String':
        return stringFor(hint);
      case 'int':
        return 1;
      case 'double':
        return 1.5;
      case 'num':
        return 1;
      case 'bool':
        return true;
      case 'DateTime':
        return SAMPLE_DATE_ISO;
      case 'Duration':
        return 1000000;
      case 'Uri':
        return 'https://example.com';
      case 'List':
      case 'Iterable':
      case 'Set': {
        const item = type.args[0];
        return item === undefined || depth >= MAX_DEPTH ? [] : [this.jsonValue(item, singular(hint), depth + 1)];
      }
      case 'Map': {
        const v = type.args[1];
        return v === undefined || v.name === 'dynamic' || depth >= MAX_DEPTH ? {} : { key: this.jsonValue(v, hint, depth + 1) };
      }
      case 'dynamic':
      case 'Object':
        return stringFor(hint);
      default:
        break;
    }
    const en = this.ctx.index.enums.get(name);
    if (en !== undefined) {
      const first = en.decl.values[0];
      const jsonValue = first?.annotations.map((a) => /^JsonValue\((.*)\)$/.exec(a)?.[1]).find((v) => v !== undefined);
      if (jsonValue !== undefined) {
        return parseDartLiteral(jsonValue);
      }
      return first?.name ?? 'value';
    }
    const cls = this.ctx.classNamed(name);
    if (cls !== undefined && depth < MAX_DEPTH) {
      return this.json(cls.decl, depth + 1)?.value ?? {};
    }
    return type.nullable ? null : stringFor(hint);
  }
}

export interface JsonShape {
  readonly value: Record<string, Json>;
  /** Keys `toJson` writes (empty when unknown). */
  readonly toJsonKeys: readonly string[];
  /** True for json_serializable / freezed (keys come from the constructor). */
  readonly generated: boolean;
}

export function usesGeneratedJson(cls: ClassInfo): boolean {
  const fromJson = cls.constructors.find((k) => k.name === 'fromJson');
  return (
    isFreezed(cls) ||
    cls.annotations.some((a) => a.startsWith('JsonSerializable')) ||
    (fromJson !== undefined && (/_\$\w+FromJson/.test(fromJson.bodySource) || fromJson.redirectsTo !== null))
  );
}

function fieldRename(cls: ClassInfo): string {
  const ann = cls.annotations.find((a) => a.startsWith('JsonSerializable'));
  return ann === undefined ? 'none' : (/fieldRename:\s*FieldRename\.(\w+)/.exec(ann)?.[1] ?? 'none');
}

export function renameKey(name: string, rename: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(' ');
  switch (rename) {
    case 'snake':
      return words.join('_').toLowerCase();
    case 'kebab':
      return words.join('-').toLowerCase();
    case 'screamingSnake':
      return words.join('_').toUpperCase();
    case 'pascal':
      return name.charAt(0).toUpperCase() + name.slice(1);
    default:
      return name;
  }
}

function fieldTypeFor(cls: ClassInfo, arg: string | null): DartType | undefined {
  if (arg === null) {
    return undefined;
  }
  const field = cls.fields.find((f) => f.name === arg);
  if (field?.type !== null && field?.type !== undefined) {
    return parseType(field.type);
  }
  for (const k of cls.constructors) {
    const p = k.params.find((x) => x.name === arg);
    if (p !== undefined && p.type !== '') {
      return parseType(p.type);
    }
  }
  return undefined;
}

function singular(hint: string): string {
  return hint.endsWith('s') ? hint.slice(0, -1) : hint;
}

function requiredCount(cls: ClassInfo): number {
  return mainConstructor(cls)?.params.filter((p) => p.isRequired).length ?? 0;
}

function parseDartLiteral(source: string): Json {
  const s = source.trim();
  const str = /^['"](.*)['"]$/.exec(s);
  if (str?.[1] !== undefined) {
    return str[1];
  }
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    return Number(s);
  }
  if (s === 'true' || s === 'false') {
    return s === 'true';
  }
  return s;
}

function functionSample(type: DartType): string {
  const m = /^(.*?)\bFunction\s*\((.*)\)\??$/.exec(type.source);
  const ret = (m?.[1] ?? 'void').trim();
  const params = m?.[2]?.trim() ?? '';
  const count = params === '' ? 0 : splitTopLevel(params).length;
  const names = Array.from({ length: count }, (_, i) => '_'.repeat(i + 1)).join(', ');
  if (ret === '' || ret === 'void') {
    return `(${names}) {}`;
  }
  if (ret.startsWith('Future')) {
    return `(${names}) async {}`;
  }
  return type.nullable ? 'null' : `(${names}) => throw UnimplementedError()`;
}

/** Dart literal for a JSON value: `<String, dynamic>{'id': 1}`. */
export function jsonToDart(value: Json, indent = ''): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'string') {
    return dartString(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return '<dynamic>[]';
    }
    return `<dynamic>[\n${value.map((v) => `${inner}${jsonToDart(v, inner)},`).join('\n')}\n${indent}]`;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) {
    return '<String, dynamic>{}';
  }
  return `<String, dynamic>{\n${entries.map(([k, v]) => `${inner}${dartString(k)}: ${jsonToDart(v, inner)},`).join('\n')}\n${indent}}`;
}
