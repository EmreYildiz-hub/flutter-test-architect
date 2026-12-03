/**
 * Types of the JSON printed by `analyzer_helper/bin/fta_analyze.dart`
 * (package:analyzer, syntax only) and an index over it.
 */

export const OUTLINE_VERSION = 1;

export interface ParamInfo {
  readonly name: string;
  /** Declared type, '' for `this.x` / `super.x` parameters without a type. */
  readonly type: string;
  readonly isNamed: boolean;
  readonly isRequired: boolean;
  readonly isFieldFormal: boolean;
  readonly isSuperFormal: boolean;
  readonly defaultValue: string | null;
  readonly annotations: readonly string[];
}

export interface CallInfo {
  readonly target: string;
  readonly method: string;
  readonly offset: number;
  readonly region: Region;
  readonly conditional: boolean;
  readonly argCount: number;
  readonly namedArgs: readonly string[];
}

export type Region = 'body' | 'try' | 'catch' | 'finally';

export interface EmitInfo {
  readonly source: string;
  readonly offset: number;
  readonly region: Region;
  readonly conditional: boolean;
  readonly constructed: readonly string[];
}

export interface IndexKeyInfo {
  readonly target: string;
  readonly key: string;
  readonly cast: string | null;
  readonly arg: string | null;
  readonly argSource: string | null;
}

export interface GenericCall {
  readonly callee: string | null;
  readonly typeArgs: readonly string[];
}

export interface BodyInfo {
  readonly offset?: number;
  readonly calls?: readonly CallInfo[];
  readonly localCalls?: readonly string[];
  readonly emits?: readonly EmitInfo[];
  readonly returns?: readonly string[];
  readonly eventHandlers?: readonly { readonly event: string; readonly handler: string }[];
  readonly providerRefs?: readonly string[];
  readonly genericCalls?: readonly GenericCall[];
  readonly indexKeys?: readonly IndexKeyInfo[];
  readonly mapKeys?: readonly string[];
  readonly hasTry?: boolean;
  readonly catchCount?: number;
  readonly catchThrows?: boolean;
  readonly throwsOutsideTry?: boolean;
  readonly checksStatusCode?: boolean;
  readonly constructed?: readonly string[];
  readonly jsonParam?: string;
}

export interface ConstructorInfo {
  readonly name: string;
  readonly isFactory: boolean;
  readonly isConst: boolean;
  readonly params: readonly ParamInfo[];
  readonly superArgs: readonly string[];
  readonly redirectsTo: string | null;
  readonly body: BodyInfo;
  readonly bodySource: string;
}

export interface FieldInfo {
  readonly name: string;
  readonly type: string | null;
  readonly isStatic: boolean;
  readonly isFinal: boolean;
  readonly isLate: boolean;
  readonly isConst: boolean;
  readonly initializer: string | null;
  readonly annotations: readonly string[];
}

export interface MethodInfo {
  readonly name: string;
  readonly returnType: string | null;
  readonly isStatic: boolean;
  readonly isGetter: boolean;
  readonly isSetter: boolean;
  readonly isAbstract: boolean;
  readonly isAsync: boolean;
  readonly annotations: readonly string[];
  readonly params: readonly ParamInfo[];
  readonly body: BodyInfo;
}

export interface ClassInfo {
  readonly name: string;
  readonly line: number;
  readonly isAbstract: boolean;
  readonly isSealed: boolean;
  readonly superclass: string | null;
  readonly mixins: readonly string[];
  readonly interfaces: readonly string[];
  readonly annotations: readonly string[];
  readonly constructors: readonly ConstructorInfo[];
  readonly fields: readonly FieldInfo[];
  readonly methods: readonly MethodInfo[];
}

export interface EnumInfo {
  readonly name: string;
  readonly line: number;
  readonly values: readonly { readonly name: string; readonly annotations: readonly string[] }[];
}

export interface VariableInfo {
  readonly name: string;
  readonly line: number;
  readonly type: string | null;
  readonly initializer: string | null;
  readonly call: {
    readonly callee: string;
    readonly typeArgs: readonly string[];
    readonly firstArg: string | null;
    readonly constructed: readonly string[];
  } | null;
}

export interface FunctionInfo {
  readonly name: string;
  readonly line: number;
  readonly returnType: string | null;
  readonly annotations: readonly string[];
  readonly params: readonly ParamInfo[];
}

export interface RouteInfo {
  readonly kind: string;
  readonly line: number;
  readonly path: string | null;
  readonly fullPath?: string | null;
  readonly name: string | null;
  readonly widgets: readonly string[];
}

export interface ImportInfo {
  readonly uri: string;
  readonly prefix: string | null;
}

export interface FileOutline {
  /** Project-relative path with forward slashes, e.g. `lib/main.dart`. */
  readonly path: string;
  readonly error?: string;
  readonly diagnostics?: number;
  readonly imports?: readonly ImportInfo[];
  readonly parts?: readonly string[];
  readonly isPart?: boolean;
  readonly classes?: readonly ClassInfo[];
  readonly enums?: readonly EnumInfo[];
  readonly variables?: readonly VariableInfo[];
  readonly functions?: readonly FunctionInfo[];
  readonly routes?: readonly RouteInfo[];
}

export interface ProjectOutline {
  readonly version: number;
  readonly files: readonly FileOutline[];
}

export interface Located<T> {
  readonly file: FileOutline;
  readonly decl: T;
}

/** Fast lookups over a {@link ProjectOutline}. */
export class OutlineIndex {
  readonly classes = new Map<string, Located<ClassInfo>>();
  readonly enums = new Map<string, Located<EnumInfo>>();
  readonly variables = new Map<string, Located<VariableInfo>>();
  readonly functions = new Map<string, Located<FunctionInfo>>();
  readonly files = new Map<string, FileOutline>();
  /** `part` file path → path of the library that owns it. */
  readonly partOwners = new Map<string, string>();

  constructor(readonly outline: ProjectOutline) {
    for (const file of outline.files) {
      this.files.set(file.path, file);
      for (const decl of file.classes ?? []) {
        if (!this.classes.has(decl.name)) {
          this.classes.set(decl.name, { file, decl });
        }
      }
      for (const decl of file.enums ?? []) {
        this.enums.set(decl.name, { file, decl });
      }
      for (const decl of file.variables ?? []) {
        this.variables.set(decl.name, { file, decl });
      }
      for (const decl of file.functions ?? []) {
        this.functions.set(decl.name, { file, decl });
      }
    }
    for (const file of outline.files) {
      for (const part of file.parts ?? []) {
        this.partOwners.set(resolveRelative(file.path, part), file.path);
      }
    }
  }

  /** The importable library that declares [path] (the owner for `part` files). */
  libraryOf(path: string): string {
    return this.partOwners.get(path) ?? path;
  }

  subclassesOf(name: string): Located<ClassInfo>[] {
    const result: Located<ClassInfo>[] = [];
    for (const entry of this.classes.values()) {
      if (entry.decl.superclass !== null && baseTypeName(entry.decl.superclass) === name) {
        result.push(entry);
      }
    }
    return result;
  }
}

/** `Cubit<TodosState>` → `Cubit`, `http.Client?` → `http.Client`. */
export function baseTypeName(type: string): string {
  let t = type.trim();
  const lt = t.indexOf('<');
  if (lt >= 0) {
    t = t.slice(0, lt);
  }
  return t.replace(/\?$/, '').trim();
}

/** Resolves a relative `part` / import URI against the file that contains it. */
export function resolveRelative(fromFile: string, uri: string): string {
  const parts = fromFile.split('/');
  parts.pop();
  for (const segment of uri.split('/')) {
    if (segment === '..') {
      parts.pop();
    } else if (segment !== '.' && segment !== '') {
      parts.push(segment);
    }
  }
  return parts.join('/');
}
