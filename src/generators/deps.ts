/** Collaborators of a class under test and how tests build and stub them. */
import { classify, hasJson, hasValueEquality, HTTP_TYPES } from '../core/classify';
import { CORE_COLLECTIONS, CORE_SCALARS, parseType, simpleName, unwrapFuture, type DartType } from '../core/dartTypes';
import { baseTypeName, type CallInfo, type ClassInfo, type Located, type MethodInfo, type ParamInfo } from '../core/outline';
import type { GenContext } from './context';
import { callShape, type CallShape, type Doubles } from './doubles';
import { mainConstructor, paramType, type SampleBuilder } from './samples';

export type DepKind = 'dio' | 'http' | 'double' | 'value';

export interface Dependency {
  readonly param: ParamInfo;
  readonly type: DartType;
  readonly kind: DepKind;
  /** Variable name in the test, e.g. `todoRepository`. */
  readonly variable: string;
  /** Fields of the class under test that hold this dependency. */
  readonly fields: readonly string[];
  readonly cls?: Located<ClassInfo>;
}

export function lowerFirst(name: string): string {
  const clean = name.replace(/^_+/, '');
  return clean.charAt(0).toLowerCase() + clean.slice(1);
}

/** Should a test pass a double (mock/fake) for [type] rather than a sample value? */
export function needsDouble(ctx: GenContext, type: DartType): boolean {
  const name = simpleName(type);
  if (type.isFunction || type.isRecord || CORE_SCALARS.has(name) || CORE_COLLECTIONS.has(name) || ctx.index.enums.has(name)) {
    return false;
  }
  const cls = ctx.classNamed(name);
  if (cls === undefined) {
    return true; // external class such as Dio, SharedPreferences, FirebaseAuth
  }
  const c = cls.decl;
  if (c.isAbstract && !hasJson(c)) {
    return true;
  }
  if (hasJson(c) || hasValueEquality(c, ctx.index)) {
    return false;
  }
  const kind = classify(c, cls.file, ctx.index, new Set());
  return kind === 'repository' || kind === undefined || c.methods.some((m) => !m.name.startsWith('_') && !m.isGetter);
}

export function dependenciesOf(ctx: GenContext, cls: ClassInfo, options: { httpAware: boolean }): Dependency[] {
  const ctor = mainConstructor(cls);
  if (ctor === undefined) {
    return [];
  }
  const deps: Dependency[] = [];
  const used = new Set<string>();
  for (const p of ctor.params) {
    if (p.name === 'key' || p.isSuperFormal) {
      continue;
    }
    const typeText = paramType(cls, p, ctx);
    const type = parseType(typeText);
    const base = baseTypeName(typeText);
    let kind: DepKind = 'value';
    if (options.httpAware && simpleName(base) === 'Dio') {
      kind = 'dio';
    } else if (options.httpAware && HTTP_TYPES.has(base) && simpleName(base) !== 'Dio') {
      kind = 'http';
    } else if (typeText !== '' && needsDouble(ctx, type)) {
      kind = 'double';
    }
    let variable = lowerFirst(p.name);
    if (used.has(variable)) {
      variable = `${variable}${used.size}`;
    }
    used.add(variable);
    const fields = cls.fields.filter((f) => f.type !== null && baseTypeName(f.type) === base).map((f) => f.name);
    if (p.isFieldFormal && !fields.includes(p.name)) {
      fields.push(p.name);
    }
    const located = ctx.classNamed(simpleName(type));
    deps.push({ param: p, type, kind, variable, fields, ...(located === undefined ? {} : { cls: located }) });
  }
  return deps;
}

/** `TodosCubit(todoRepository)` / `AuthBloc(authRepository: authRepository)`. */
export function constructorCall(cls: ClassInfo, deps: readonly Dependency[], samples: SampleBuilder, valueOf?: (d: Dependency) => string | undefined): string {
  const ctor = mainConstructor(cls);
  const args: string[] = [];
  for (const d of deps) {
    const override = valueOf?.(d);
    if (override === undefined && !d.param.isRequired && d.kind === 'value') {
      continue;
    }
    if (override === undefined && !d.param.isRequired && d.param.defaultValue !== null) {
      continue;
    }
    const value = override ?? (d.kind === 'value' ? samples.value(d.type, d.param.name) : d.variable);
    args.push(d.param.isNamed ? `${d.param.name}: ${value}` : value);
  }
  const name = ctor === undefined || ctor.name === '' ? cls.name : `${cls.name}.${ctor.name}`;
  return `${name}(${args.join(', ')})`;
}

/** A call made on a dependency, e.g. `_repository.getTodos()`. */
export interface DepCall {
  readonly dep: Dependency;
  readonly call: CallInfo;
  readonly shape: CallShape;
  readonly decl?: MethodInfo;
}

export function normalizeTarget(target: string): string {
  return target.replace(/^this\./, '').replace(/^widget\./, '');
}

export function depCalls(calls: readonly CallInfo[] | undefined, deps: readonly Dependency[]): DepCall[] {
  const result: DepCall[] = [];
  const seen = new Set<string>();
  for (const call of calls ?? []) {
    const target = normalizeTarget(call.target);
    const dep = deps.find((d) => d.kind === 'double' && (d.fields.includes(target) || d.param.name === target));
    if (dep === undefined) {
      continue;
    }
    const decl = findMethod(dep.cls, call.method);
    const shape = callShape(call, decl);
    const key = `${dep.variable}.${shape.method}/${shape.positional}/${shape.named.join(',')}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push({ dep, call, shape, ...(decl === undefined ? {} : { decl }) });
  }
  return result;
}

export function findMethod(cls: Located<ClassInfo> | undefined, name: string, ctx?: GenContext, depth = 0): MethodInfo | undefined {
  if (cls === undefined) {
    return undefined;
  }
  const own = cls.decl.methods.find((m) => m.name === name);
  if (own !== undefined || ctx === undefined || depth > 3) {
    return own;
  }
  for (const parent of [cls.decl.superclass, ...cls.decl.interfaces]) {
    if (parent !== null) {
      const found = findMethod(ctx.classNamed(baseTypeName(parent)), name, ctx, depth + 1);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

/**
 * Success value for a stubbed call: a sample of the declared return type, or
 * the JSON payload the caller parses when the method returns `dynamic`/maps.
 */
export function successValue(samples: SampleBuilder, decl: MethodInfo | undefined, payload: () => string | undefined): string | undefined {
  if (decl === undefined) {
    return payload();
  }
  const ret = parseType(decl.returnType ?? 'dynamic');
  const inner = unwrapFuture(ret).inner;
  if (inner.name === 'void' || inner.name === 'Null') {
    return undefined;
  }
  if (inner.name === 'dynamic' || inner.name === 'Object' || (inner.name === 'Map' && inner.args[1]?.name === 'dynamic')) {
    return payload() ?? samples.value(inner, decl.name);
  }
  return samples.value(inner, decl.name);
}

export function stubAll(doubles: Doubles, samples: SampleBuilder, calls: readonly DepCall[], payload: () => string | undefined): string[] {
  return calls.map((c) => doubles.stubSuccess(c.dep.variable, c.shape, c.decl?.returnType ?? null, successValue(samples, c.decl, payload)));
}
