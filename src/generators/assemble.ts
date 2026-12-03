/** Puts a generated test file together and helpers shared by the generators. */
import { GENERATED_MARKER } from '../core/projectMap';
import { PACKAGES, type GenContext } from './context';
import type { Doubles } from './doubles';

export interface GeneratedTest {
  /** Project-relative path of the test file. */
  readonly path: string;
  readonly content: string;
  /** dev_dependencies the test needs (e.g. `mocktail`, `bloc_test`). */
  readonly devPackages: readonly string[];
  /** Short notes shown to the user (what was inferred, what to review). */
  readonly notes: readonly string[];
  /** Scenario titles, used for the DevOrbit scenario catalogue later. */
  readonly scenarios: readonly string[];
}

export function indent(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((l) => (l.trim() === '' ? '' : pad + l))
    .join('\n');
}

export interface FileParts {
  readonly className: string;
  readonly kindLabel: string;
  readonly mainBody: string[];
  readonly topLevel?: string[];
}

export function assemble(ctx: GenContext, doubles: Doubles, parts: FileParts): string {
  ctx.addImport(PACKAGES.flutterTest);
  const declarations = [doubles.declarations(), ...(parts.topLevel ?? [])].filter((s) => s.trim() !== '');
  const header = [
    `// ${GENERATED_MARKER} ${parts.className} (${parts.kindLabel}).`,
    '// Scenarios and expectations were inferred from the source with the Dart',
    '// analyzer. Review them, then extend with the cases that matter to you.',
    '// ignore_for_file: unused_import, prefer_const_constructors, unnecessary_import, prefer_const_literals_to_create_immutables',
  ].join('\n');
  return [header, '', ctx.renderImports(), '', ...(declarations.length > 0 ? [declarations.join('\n\n'), ''] : []), 'void main() {', indent(parts.mainBody.join('\n'), 2), '}', ''].join('\n');
}

/** True when a Dart expression only uses literals, constants and type names. */
export function isSelfContained(expr: string): boolean {
  const stripped = expr
    .replace(/'([^'\\]|\\.)*'|"([^"\\]|\\.)*"/g, "''")
    .replace(/\b[A-Z]\w*(\.\w+)+/g, 'X')
    .replace(/\b[A-Za-z_]\w*\s*:/g, '')
    .replace(/\b(const|new|true|false|null)\b/g, '');
  return !/\b[a-z_$][\w$]*\b/.test(stripped);
}

const LITERAL = /^(-?\d+(\.\d+)?|true|false|null|'[^']*'|"[^"]*"|[A-Z]\w*\.[a-z]\w*|const\s.+)$/;

export function isLiteral(expr: string): boolean {
  return LITERAL.test(expr.trim());
}
