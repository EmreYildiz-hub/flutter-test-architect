/**
 * Test doubles for collaborators. Two styles:
 * - `mocktail`: `class MockX extends Mock implements X {}` + `when` / `verify`.
 * - `fakes`: a hand-written `noSuchMethod` fake (no extra package).
 */
import { parseType, simpleName, typeToString, unwrapFuture, type DartType, isVoid } from '../core/dartTypes';
import type { CallInfo, MethodInfo } from '../core/outline';
import { PACKAGES, type GenContext } from './context';
import type { SampleBuilder } from './samples';

/** One call shape on a double: method + the arguments the code passes. */
export interface CallShape {
  readonly method: string;
  readonly positional: number;
  readonly named: readonly string[];
  /** The collaborator method's declaration when the class is in the project. */
  readonly decl?: MethodInfo;
}

const NO_FALLBACK = new Set(['bool', 'int', 'double', 'num', 'String', 'List', 'Map', 'Set', 'Iterable', 'DateTime', 'Object', 'dynamic', 'Function']);

export function callShape(call: CallInfo, decl: MethodInfo | undefined): CallShape {
  const positional = call.argCount - call.namedArgs.length;
  return { method: call.method, positional, named: call.namedArgs, ...(decl === undefined ? {} : { decl }) };
}

export function shapeFromDecl(decl: MethodInfo): CallShape {
  return {
    method: decl.name,
    positional: decl.params.filter((p) => !p.isNamed && p.isRequired).length,
    named: decl.params.filter((p) => p.isNamed && p.isRequired).map((p) => p.name),
    decl,
  };
}

export class Doubles {
  private readonly classes = new Map<string, string>();
  private readonly fallbacks = new Map<string, string>();
  samples?: SampleBuilder;

  constructor(private readonly ctx: GenContext) {}

  get style(): 'mocktail' | 'fakes' {
    return this.ctx.options.mock;
  }

  /** Class name of the double for [type] (declares it on first use). */
  classFor(type: DartType | string): string {
    const t = typeof type === 'string' ? parseType(type) : type;
    const typeText = typeToString({ ...t, nullable: false });
    const base = simpleName(t).replace(/^_+/, '');
    const name = this.style === 'mocktail' ? `Mock${base}` : `Fake${base}`;
    if (!this.classes.has(name)) {
      this.ctx.useType(t);
      if (this.style === 'mocktail') {
        this.ctx.addImport(PACKAGES.mocktail);
        this.classes.set(name, `class ${name} extends Mock implements ${typeText} {}`);
      } else {
        this.classes.set(
          name,
          [
            `/// Hand-written fake: answers come from [answers], calls are recorded in [calls].`,
            `class ${name} implements ${typeText} {`,
            `  final answers = <Symbol, Object? Function()>{};`,
            `  final calls = <Symbol>[];`,
            ``,
            `  @override`,
            `  dynamic noSuchMethod(Invocation invocation) {`,
            `    calls.add(invocation.memberName);`,
            `    final answer = answers[invocation.memberName];`,
            `    if (answer != null) {`,
            `      return answer();`,
            `    }`,
            `    return super.noSuchMethod(invocation);`,
            `  }`,
            `}`,
          ].join('\n'),
        );
      }
    }
    return name;
  }

  /** Adds a raw class declaration (e.g. a MockCubit). */
  declare(name: string, code: string): void {
    if (!this.classes.has(name)) {
      this.classes.set(name, code);
    }
  }

  create(type: DartType | string): string {
    return `${this.classFor(type)}()`;
  }

  private matcher(shape: CallShape): string {
    const args: string[] = [];
    const params = shape.decl?.params ?? [];
    const positionalParams = params.filter((p) => !p.isNamed);
    for (let i = 0; i < shape.positional; i++) {
      const p = positionalParams[i];
      if (p !== undefined) {
        this.fallbackFor(p.type);
      }
      args.push('any()');
    }
    for (const n of shape.named) {
      const p = params.find((x) => x.name === n);
      if (p !== undefined) {
        this.fallbackFor(p.type);
      }
      args.push(`${n}: any(named: '${n}')`);
    }
    return `${shape.method}(${args.join(', ')})`;
  }

  private fallbackFor(typeSource: string): void {
    if (typeSource === '' || this.samples === undefined) {
      return;
    }
    const t = parseType(typeSource);
    if (t.nullable || t.isFunction || NO_FALLBACK.has(simpleName(t))) {
      return;
    }
    const key = typeToString(t);
    if (!this.fallbacks.has(key)) {
      this.fallbacks.set(key, '');
      this.fallbacks.set(key, this.samples.value(t, simpleName(t).toLowerCase()));
    }
  }

  /** Statement making [variable].[shape] succeed with [value] (`undefined` → void). */
  stubSuccess(variable: string, shape: CallShape, returnType: string | null, value: string | undefined): string {
    const ret = parseType(returnType ?? 'dynamic');
    const { inner, isFuture, isStream } = unwrapFuture(ret);
    const innerText = typeToString(inner);
    if (this.style === 'mocktail') {
      const call = `() => ${variable}.${this.matcher(shape)}`;
      if (isFuture) {
        return isVoid(inner) || value === undefined
          ? `when(${call}).thenAnswer((_) async {});`
          : `when(${call}).thenAnswer((_) async => ${value});`;
      }
      if (isStream) {
        return `when(${call}).thenAnswer((_) => Stream<${innerText}>.value(${value ?? 'null'}));`;
      }
      if (isVoid(ret) || value === undefined) {
        return `when(${call}).thenReturn(null);`;
      }
      return `when(${call}).thenReturn(${value});`;
    }
    const answer = isFuture
      ? isVoid(inner) || value === undefined
        ? `() => Future<void>.value()`
        : `() => Future<${innerText}>.value(${value})`
      : isStream
        ? `() => Stream<${innerText}>.value(${value ?? 'null'})`
        : `() => ${value ?? 'null'}`;
    return `${variable}.answers[#${shape.method}] = ${answer};`;
  }

  stubFailure(variable: string, shape: CallShape, returnType: string | null, error: string): string {
    const ret = parseType(returnType ?? 'dynamic');
    const { inner, isFuture, isStream } = unwrapFuture(ret);
    if (this.style === 'mocktail') {
      const call = `() => ${variable}.${this.matcher(shape)}`;
      if (isStream) {
        return `when(${call}).thenAnswer((_) => Stream<${typeToString(inner)}>.error(${error}));`;
      }
      if (isFuture) {
        return `when(${call}).thenAnswer((_) => Future<${isVoid(inner) ? 'void' : typeToString(inner)}>.error(${error}));`;
      }
      return `when(${call}).thenThrow(${error});`;
    }
    const answer = isFuture
      ? `() => Future<${isVoid(inner) ? 'void' : typeToString(inner)}>.error(${error})`
      : isStream
        ? `() => Stream<${typeToString(inner)}>.error(${error})`
        : `() => throw ${error}`;
    return `${variable}.answers[#${shape.method}] = ${answer};`;
  }

  verifyCalled(variable: string, shape: CallShape): string {
    if (this.style === 'mocktail') {
      return `verify(() => ${variable}.${this.matcher(shape)}).called(greaterThanOrEqualTo(1));`;
    }
    return `expect(${variable}.calls, contains(#${shape.method}));`;
  }

  declarations(): string {
    return [...this.classes.values()].join('\n\n');
  }

  /** `registerFallbackValue(...)` lines for mocktail's `any()`. */
  fallbackRegistrations(): string[] {
    if (this.style !== 'mocktail') {
      return [];
    }
    return [...this.fallbacks.values()].filter((v) => v !== '' && v !== 'null').map((v) => `registerFallbackValue(${v});`);
  }
}
