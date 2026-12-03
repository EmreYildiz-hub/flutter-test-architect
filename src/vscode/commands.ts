/** Commands: generate tests (with dev_dependency confirmation), open/run tests. */
import { existsSync, promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { MapItem } from '../core/projectMap';
import { defaultOptions, generateTest, missingDevPackages, type GenOptions, type GeneratedTest, type MockStyle } from '../generators';
import { run } from '../helper/analyzerHelper';
import { relativePath } from '../helper/projectLoader';
import { itemsUnder, kindLabel, type Node, type ProjectMapProvider } from './projectMapView';
import type { ProjectService, ProjectState } from './projectService';

interface Target {
  readonly project: ProjectState;
  readonly item: MapItem;
}

export function registerCommands(context: vscode.ExtensionContext, service: ProjectService, provider: ProjectMapProvider): void {
  const reg = (id: string, fn: (...args: never[]) => unknown): void => {
    context.subscriptions.push(
      vscode.commands.registerCommand(id, async (...args: never[]) => {
        try {
          await fn(...args);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          service.log.appendLine(`✘ ${id}: ${e instanceof Error ? (e.stack ?? message) : message}`);
          void vscode.window.showErrorMessage(`Flutter Test Architect: ${message}`);
        }
      }),
    );
  };

  reg('flutterTestArchitect.refreshMap', () => service.refreshAll());
  reg('flutterTestArchitect.showLog', () => service.log.show());
  reg('flutterTestArchitect.openSource', async (node: Node) => {
    const target = targetOf(node);
    if (target !== undefined) {
      await openFile(path.join(target.project.root, target.item.file), target.item.line);
    }
  });
  reg('flutterTestArchitect.openTest', async (node: Node) => {
    const target = targetOf(node);
    const test = target?.item.tests[0];
    if (target !== undefined && test !== undefined) {
      await openFile(path.join(target.project.root, test));
    }
  });
  reg('flutterTestArchitect.runTest', (node: Node) => {
    const target = targetOf(node);
    const test = target?.item.tests[0];
    if (target !== undefined && test !== undefined) {
      runInTerminal(service, target.project.root, test);
    }
  });
  reg('flutterTestArchitect.generateTest', async (arg?: Node | vscode.Uri) => {
    const target = await resolveTarget(service, arg);
    if (target !== undefined) {
      await generateFor(service, [target], { single: true });
    }
  });
  reg('flutterTestArchitect.generateMissingTests', async (node: Node) => {
    const targets = itemsUnder(provider, node).filter((t) => t.item.tests.length === 0);
    if (targets.length === 0) {
      void vscode.window.showInformationMessage(vscode.l10n.t('Every class here already has a test.'));
      return;
    }
    const ok = await vscode.window.showInformationMessage(
      vscode.l10n.t('Generate {0} test file(s)?', targets.length),
      { modal: true, detail: targets.map((t) => `• ${t.item.name} → ${t.item.testPath}`).join('\n') },
      vscode.l10n.t('Generate'),
    );
    if (ok !== undefined) {
      await generateFor(service, targets, { single: false });
    }
  });
}

function targetOf(node: Node | undefined): Target | undefined {
  if (node?.type === 'item') {
    return { project: node.project, item: node.item };
  }
  if (node?.type === 'route' && node.route.item !== undefined) {
    return { project: node.project, item: node.route.item };
  }
  return undefined;
}

async function resolveTarget(service: ProjectService, arg: Node | vscode.Uri | undefined): Promise<Target | undefined> {
  if (arg !== undefined && !(arg instanceof vscode.Uri)) {
    return targetOf(arg);
  }
  const uri = arg ?? vscode.window.activeTextEditor?.document.uri;
  if (uri === undefined || !uri.fsPath.endsWith('.dart')) {
    void vscode.window.showWarningMessage(vscode.l10n.t('Open a Dart file under lib/ or pick a class in the project map.'));
    return undefined;
  }
  if (service.list().length === 0) {
    await service.refreshAll();
  }
  let project = service.projectFor(uri.fsPath);
  if (project === undefined) {
    void vscode.window.showWarningMessage(vscode.l10n.t('This file is not inside a Flutter project.'));
    return undefined;
  }
  // Re-analyze so unsaved/new classes are included.
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === uri.fsPath);
  if (doc?.isDirty === true) {
    await doc.save();
  }
  project = (await service.refresh(project.root)) ?? project;
  const rel = relativePath(project.root, uri.fsPath);
  const owner = project.map?.index.libraryOf(rel);
  const items = (project.map?.items ?? []).filter((i) => i.file === rel || (owner !== undefined && project.map?.index.libraryOf(i.file) === owner));
  if (items.length === 0) {
    void vscode.window.showInformationMessage(project.error ?? vscode.l10n.t('No class in this file that tests can be generated for (Bloc/Cubit, Notifier, repository/service, model, page/widget).'));
    return undefined;
  }
  const [only] = items;
  if (items.length === 1 && only !== undefined) {
    return { project, item: only };
  }
  // Prefer the class under the cursor.
  const editor = vscode.window.activeTextEditor;
  const line = editor?.document.uri.fsPath === uri.fsPath ? editor.selection.active.line + 1 : undefined;
  const sorted = [...items].sort((a, b) => a.line - b.line);
  const atCursor = line === undefined ? undefined : [...sorted].reverse().find((i) => i.line <= line && i.file === rel);
  const picked = await vscode.window.showQuickPick(
    sorted.map((i) => ({ label: i.name, description: kindLabel(i.kind), detail: i.tests.length > 0 ? vscode.l10n.t('Has a test: {0}', i.tests.join(', ')) : i.testPath, picked: i === atCursor, item: i })),
    { placeHolder: vscode.l10n.t('Which class should get a test?') },
  );
  return picked === undefined ? undefined : { project, item: picked.item };
}

/**
 * Builds options, asks before adding missing dev_dependencies (or falls back
 * to package-free fakes), writes the files and refreshes the map.
 */
async function generateFor(service: ProjectService, targets: readonly Target[], opts: { single: boolean }): Promise<void> {
  const project = targets[0]?.project;
  if (project === undefined) {
    return;
  }
  const map = project.map;
  if (map === undefined) {
    throw new Error(project.error ?? vscode.l10n.t('The project map is not ready yet.'));
  }
  const preferred = vscode.workspace.getConfiguration('flutterTestArchitect').get<'auto' | MockStyle>('mockStyle') ?? 'auto';
  let options: GenOptions = defaultOptions(map, preferred);
  let tests = targets.map((t) => generateTest(map, t.item, options));
  let missing = missingDevPackages(map, tests);
  if (missing.length > 0) {
    const add = vscode.l10n.t('Add and generate');
    const without = vscode.l10n.t('Generate without new packages');
    const choice = await vscode.window.showWarningMessage(
      vscode.l10n.t('The generated tests use packages that are not in dev_dependencies: {0}', missing.join(', ')),
      {
        modal: true,
        detail: vscode.l10n.t(
          '"{0}" runs `flutter pub add --dev {1}` in {2}.\n"{3}" writes hand-written fakes and plain flutter_test tests instead.',
          add,
          missing.join(' '),
          project.name,
          without,
        ),
      },
      add,
      without,
    );
    if (choice === undefined) {
      return;
    }
    if (choice === without) {
      options = { mock: map.stack.testing.mocktail ? 'mocktail' : 'fakes', blocTest: map.stack.testing.blocTest };
      tests = targets.map((t) => generateTest(map, t.item, options));
      missing = missingDevPackages(map, tests);
    }
    if (missing.length > 0) {
      await addDevPackages(service, project.root, missing);
    }
  }

  const written: GeneratedTest[] = [];
  for (const test of tests) {
    const file = path.join(project.root, test.path);
    if (existsSync(file)) {
      if (!opts.single) {
        service.log.appendLine(`skip ${test.path} (exists)`);
        continue;
      }
      const overwrite = vscode.l10n.t('Overwrite');
      const open = vscode.l10n.t('Open existing');
      const choice = await vscode.window.showWarningMessage(vscode.l10n.t('{0} already exists.', test.path), { modal: true }, overwrite, open);
      if (choice === open) {
        await openFile(file);
        return;
      }
      if (choice !== overwrite) {
        return;
      }
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, test.content, 'utf8');
    written.push(test);
    service.log.appendLine(`wrote ${test.path} (${test.scenarios.length} scenarios)${test.notes.length > 0 ? `\n  ${test.notes.join('\n  ')}` : ''}`);
  }
  await service.refresh(project.root);
  const first = written[0];
  if (first === undefined) {
    return;
  }
  if (opts.single) {
    await openFile(path.join(project.root, first.path));
  }
  const runLabel = vscode.l10n.t('Run tests');
  const message =
    written.length === 1
      ? vscode.l10n.t('Test written: {0} ({1} scenarios).', first.path, first.scenarios.length)
      : vscode.l10n.t('{0} test files written.', written.length);
  const notes = written.flatMap((t) => t.notes);
  // Not awaited: the command finishes while the notification stays up.
  void vscode.window.showInformationMessage(notes.length > 0 ? `${message} ${notes[0]}` : message, runLabel).then((action) => {
    if (action === runLabel) {
      runInTerminal(service, project.root, written.length === 1 ? first.path : 'test');
    }
  });
}

async function addDevPackages(service: ProjectService, root: string, packages: readonly string[]): Promise<void> {
  const sdk = service.sdkOrThrow();
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('flutter pub add --dev {0}', packages.join(' ')) }, async () => {
    const result = await run(sdk.flutter, ['pub', 'add', '--dev', ...packages], root);
    service.log.appendLine(result.stdout + result.stderr);
    if (result.code !== 0) {
      throw new Error(vscode.l10n.t('flutter pub add failed; see the Flutter Test Architect output. {0}', (result.stderr || result.stdout).split('\n').slice(-3).join(' ')));
    }
  });
}

function runInTerminal(service: ProjectService, root: string, target: string): void {
  const sdk = service.getSdk();
  const flutter = sdk?.flutter ?? 'flutter';
  const name = 'Flutter Test Architect';
  const terminal = vscode.window.terminals.find((t) => t.name === name) ?? vscode.window.createTerminal({ name, cwd: root });
  terminal.show();
  terminal.sendText(`cd ${JSON.stringify(root)} && ${JSON.stringify(flutter)} test ${JSON.stringify(target)}`);
}

async function openFile(file: string, line?: number): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(file);
  const editor = await vscode.window.showTextDocument(doc);
  if (line !== undefined) {
    const pos = new vscode.Position(Math.max(0, line - 1), 0);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
  }
}
