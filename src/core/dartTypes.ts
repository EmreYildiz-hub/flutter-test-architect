/** A tiny parser for Dart type annotations as written in source. */

export interface DartType {
  /** Name including an import prefix, e.g. `List`, `http.Client`, `Todo`. */
  readonly name: string;
  readonly args: readonly DartType[];
  readonly nullable: boolean;
  /** True for `void Function(int)` style types and records. */
  readonly isFunction: boolean;
  readonly isRecord: boolean;
  /** The original text. */
  readonly source: string;
}

const DYNAMIC: DartType = {
  name: 'dynamic',
  args: [],
  nullable: false,
  isFunction: false,
  isRecord: false,
  source: 'dynamic',
};

export function splitTopLevel(text: string, separator = ','): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '<' || ch === '(' || ch === '[' || ch === '{') {
      depth++;
    } else if (ch === '>' || ch === ')' || ch === ']' || ch === '}') {
      depth--;
    } else if (depth === 0 && text.startsWith(separator, i)) {
      parts.push(text.slice(start, i).trim());
      start = i + separator.length;
    }
  }
  const last = text.slice(start).trim();
  if (last.length > 0) {
    parts.push(last);
  }
  return parts;
}

export function parseType(source: string | null | undefined): DartType {
  const text = (source ?? '').trim();
  if (text === '' || text === 'var' || text === 'final') {
    return DYNAMIC;
  }
  if (/\bFunction\b/.test(text) && !text.startsWith('Future') && !text.startsWith('List')) {
    return { ...DYNAMIC, name: 'Function', isFunction: true, source: text, nullable: text.endsWith('?') };
  }
  let body = text;
  let nullable = false;
  if (body.endsWith('?')) {
    nullable = true;
    body = body.slice(0, -1).trim();
  }
  if (body.startsWith('(')) {
    return { ...DYNAMIC, name: 'Record', isRecord: true, source: text, nullable };
  }
  const lt = body.indexOf('<');
  if (lt < 0 || !body.endsWith('>')) {
    return { name: body, args: [], nullable, isFunction: false, isRecord: false, source: text };
  }
  const name = body.slice(0, lt).trim();
  const inner = body.slice(lt + 1, -1);
  return {
    name,
    args: splitTopLevel(inner).map(parseType),
    nullable,
    isFunction: false,
    isRecord: false,
    source: text,
  };
}

/** Name without an import prefix: `http.Client` → `Client`. */
export function simpleName(type: DartType | string): string {
  const name = typeof type === 'string' ? type : type.name;
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1) : name;
}

export function typeToString(type: DartType): string {
  if (type.isFunction || type.isRecord) {
    return type.source;
  }
  const args = type.args.length > 0 ? `<${type.args.map(typeToString).join(', ')}>` : '';
  return `${type.name}${args}${type.nullable ? '?' : ''}`;
}

/** `Future<T>` / `FutureOr<T>` → T, otherwise the type itself. */
export function unwrapFuture(type: DartType): { inner: DartType; isFuture: boolean; isStream: boolean } {
  if ((type.name === 'Future' || type.name === 'FutureOr') && type.args.length === 1) {
    return { inner: type.args[0] ?? DYNAMIC, isFuture: true, isStream: false };
  }
  if (type.name === 'Future' || type.name === 'FutureOr') {
    return { inner: DYNAMIC, isFuture: true, isStream: false };
  }
  if (type.name === 'Stream' && type.args.length === 1) {
    return { inner: type.args[0] ?? DYNAMIC, isFuture: false, isStream: true };
  }
  return { inner: type, isFuture: false, isStream: false };
}

export const CORE_SCALARS = new Set(['String', 'int', 'double', 'num', 'bool', 'DateTime', 'Duration', 'Uri', 'Object', 'dynamic']);
export const CORE_COLLECTIONS = new Set(['List', 'Iterable', 'Set', 'Map']);

export function isVoid(type: DartType): boolean {
  return type.name === 'void' || type.name === 'Null';
}

export function isDynamicLike(type: DartType): boolean {
  return type.name === 'dynamic' || type.name === 'Object';
}
