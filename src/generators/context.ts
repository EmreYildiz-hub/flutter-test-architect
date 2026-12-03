/** Shared state while one test file is generated: imports, referenced types, options. */
import { CORE_COLLECTIONS, CORE_SCALARS, parseType, type DartType } from '../core/dartTypes';
import type { ClassInfo, FileOutline, Located, OutlineIndex } from '../core/outline';
import type { ProjectMap } from '../core/projectMap';
import type { ProjectStack } from '../core/stack';

export type MockStyle = 'mocktail' | 'fakes';

export interface GenOptions {
  /** How test doubles are written. `fakes` needs no extra package. */
  readonly mock: MockStyle;
  /** Use `blocTest` / `MockCubit` from bloc_test. */
  readonly blocTest: boolean;
}

export const PACKAGES = {
  flutterTest: 'package:flutter_test/flutter_test.dart',
  test: 'package:flutter_test/flutter_test.dart',
  mocktail: 'package:mocktail/mocktail.dart',
  blocTest: 'package:bloc_test/bloc_test.dart',
  flutterBloc: 'package:flutter_bloc/flutter_bloc.dart',
  material: 'package:flutter/material.dart',
  riverpod: 'package:flutter_riverpod/flutter_riverpod.dart',
  provider: 'package:provider/provider.dart',
  getIt: 'package:get_it/get_it.dart',
  dio: 'package:dio/dio.dart',
  http: 'package:http/http.dart',
  httpTesting: 'package:http/testing.dart',
  async: 'dart:async',
  convert: 'dart:convert',
} as const;

export class GenContext {
  private readonly imports = new Map<string, string | null>();
  /** Project types already imported (by name). */
  private readonly importedTypes = new Set<string>();
  /** Package / dart: imports copied from source files, keyed by prefix (null = unprefixed). */
  readonly devPackages = new Set<string>();

  constructor(
    readonly map: ProjectMap,
    readonly options: GenOptions,
  ) {}

  get index(): OutlineIndex {
    return this.map.index;
  }

  get stack(): ProjectStack {
    return this.map.stack;
  }

  get packageName(): string {
    return this.map.stack.packageName;
  }

  addImport(uri: string, prefix: string | null = null): void {
    if (!this.imports.has(uri) || prefix !== null) {
      this.imports.set(uri, prefix);
    }
  }

  /** Import URI of a project file, e.g. `package:app/features/x.dart`. */
  packageUri(path: string): string {
    const lib = this.index.libraryOf(path);
    return `package:${this.packageName}/${lib.startsWith('lib/') ? lib.slice(4) : lib}`;
  }

  importFile(file: FileOutline): void {
    this.addImport(this.packageUri(file.path));
  }

  /**
   * Imports the project file declaring [file]'s class, and copies its
   * external imports (packages and dart:) so types such as `Dio` or
   * `http.Client` used in its signatures resolve in the test.
   */
  importClassFile(file: FileOutline): void {
    this.importFile(file);
    for (const imp of file.imports ?? []) {
      if (imp.uri.startsWith('dart:') || (imp.uri.startsWith('package:') && !imp.uri.startsWith(`package:${this.packageName}/`))) {
        if (imp.uri.startsWith('package:flutter/') && imp.prefix === null) {
          continue;
        }
        this.addImport(imp.uri, imp.prefix);
      } else if (imp.prefix !== null) {
        // Prefixed project import: keep the prefix so prefixed types resolve.
        const resolved = imp.uri.startsWith('package:') ? imp.uri : this.packageUri(resolvePath(file.path, imp.uri));
        this.addImport(resolved, imp.prefix);
      }
    }
  }

  /** Imports every project class / enum named in [type]. */
  useType(type: DartType | string): void {
    const t = typeof type === 'string' ? parseType(type) : type;
    if (t.isFunction || t.isRecord) {
      for (const name of t.source.match(/\b[A-Z]\w*/g) ?? []) {
        this.useName(name);
      }
      return;
    }
    this.useName(t.name);
    for (const arg of t.args) {
      this.useType(arg);
    }
  }

  /** Imports the project declarations named in a Dart expression. */
  useExpression(source: string): void {
    const withoutStrings = source.replace(/'([^'\\]|\\.)*'|"([^"\\]|\\.)*"/g, "''");
    for (const name of withoutStrings.match(/\b[A-Z]\w*/g) ?? []) {
      this.useName(name);
    }
  }

  useName(name: string): void {
    if (this.importedTypes.has(name) || CORE_SCALARS.has(name) || CORE_COLLECTIONS.has(name)) {
      return;
    }
    const cls = this.index.classes.get(name) ?? this.index.enums.get(name);
    if (cls !== undefined) {
      this.importedTypes.add(name);
      this.importClassFile(cls.file);
    }
  }

  classNamed(name: string): Located<ClassInfo> | undefined {
    return this.index.classes.get(name);
  }

  renderImports(): string {
    const lines = [...this.imports.entries()].map(([uri, prefix]) => (prefix === null ? `import '${uri}';` : `import '${uri}' as ${prefix};`));
    const order = (l: string): number => (l.includes("'dart:") ? 0 : l.includes(`'package:${this.packageName}/`) ? 2 : 1);
    return [...new Set(lines)].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).join('\n');
  }
}

function resolvePath(fromFile: string, uri: string): string {
  const parts = fromFile.split('/');
  parts.pop();
  for (const seg of uri.split('/')) {
    if (seg === '..') {
      parts.pop();
    } else if (seg !== '.' && seg !== '') {
      parts.push(seg);
    }
  }
  return parts.join('/');
}
