/** Finds the Flutter projects in the workspace and keeps their project maps. */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ProjectMap } from '../core/projectMap';
import { findFlutterSdk, prepareHelper, runHelper, type FlutterSdk } from '../helper/analyzerHelper';
import { loadProject } from '../helper/projectLoader';

export interface ProjectState {
  readonly root: string;
  name: string;
  map: ProjectMap | undefined;
  error: string | undefined;
  loading: boolean;
}

const EXCLUDE = '**/{.dart_tool,build,.symlinks,ios,android,macos,linux,windows,web,node_modules,.git}/**';

export class ProjectService implements vscode.Disposable {
  private readonly projects = new Map<string, ProjectState>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private helperArgs: Promise<string[]> | undefined;
  private sdk: FlutterSdk | undefined;
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly log: vscode.OutputChannel,
  ) {}

  dispose(): void {
    this.changed.dispose();
    for (const t of this.timers.values()) {
      clearTimeout(t);
    }
  }

  list(): ProjectState[] {
    return [...this.projects.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Re-discovers projects and re-analyzes all of them. */
  async refreshAll(): Promise<void> {
    const files = await vscode.workspace.findFiles('**/pubspec.yaml', EXCLUDE, 50);
    const roots = new Set<string>();
    for (const f of files) {
      const text = Buffer.from(await vscode.workspace.fs.readFile(f)).toString('utf8');
      if (/^\s+flutter:\s*\n\s+sdk:\s*flutter/m.test(text) || /sdk:\s*flutter/.test(text)) {
        roots.add(path.dirname(f.fsPath));
      }
    }
    for (const root of [...this.projects.keys()]) {
      if (!roots.has(root)) {
        this.projects.delete(root);
      }
    }
    for (const root of roots) {
      if (!this.projects.has(root)) {
        this.projects.set(root, { root, name: path.basename(root), map: undefined, error: undefined, loading: false });
      }
    }
    await vscode.commands.executeCommand('setContext', 'flutterTestArchitect.hasFlutterProject', roots.size > 0);
    this.changed.fire();
    await Promise.all([...roots].map((r) => this.refresh(r)));
  }

  /** Project that contains [file], if any (deepest root wins). */
  projectFor(file: string): ProjectState | undefined {
    let best: ProjectState | undefined;
    for (const p of this.projects.values()) {
      if (file === p.root || file.startsWith(p.root + path.sep)) {
        if (best === undefined || p.root.length > best.root.length) {
          best = p;
        }
      }
    }
    return best;
  }

  scheduleRefresh(file: string): void {
    const project = this.projectFor(file);
    if (project === undefined) {
      return;
    }
    const existing = this.timers.get(project.root);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    this.timers.set(
      project.root,
      setTimeout(() => {
        this.timers.delete(project.root);
        void this.refresh(project.root);
      }, 800),
    );
  }

  getSdk(): FlutterSdk | undefined {
    const configured = vscode.workspace.getConfiguration('flutterTestArchitect').get<string>('flutterSdkPath') ?? '';
    const dartCode = vscode.workspace.getConfiguration('dart').get<string>('flutterSdkPath') ?? '';
    this.sdk = findFlutterSdk(configured !== '' ? configured : dartCode);
    return this.sdk;
  }

  private helper(sdk: FlutterSdk): Promise<string[]> {
    if (this.helperArgs === undefined) {
      const storage = this.context.globalStorageUri.fsPath;
      this.helperArgs = prepareHelper(path.join(this.context.extensionPath, 'analyzer_helper'), storage, sdk, (l) => this.log.appendLine(l));
      this.helperArgs.catch(() => {
        this.helperArgs = undefined;
      });
    }
    return this.helperArgs;
  }

  async refresh(root: string): Promise<ProjectState | undefined> {
    const state = this.projects.get(root);
    if (state === undefined) {
      return undefined;
    }
    const sdk = this.getSdk();
    if (sdk === undefined) {
      state.error = vscode.l10n.t('Flutter SDK not found. Set "flutterTestArchitect.flutterSdkPath".');
      state.map = undefined;
      this.changed.fire();
      return state;
    }
    state.loading = true;
    this.changed.fire();
    const started = Date.now();
    try {
      const args = await this.helper(sdk);
      const project = await loadProject(root, (r) => runHelper(sdk, args, r));
      state.map = project.map;
      state.name = project.map.stack.packageName;
      state.error = undefined;
      this.log.appendLine(`[${state.name}] ${project.map.items.length} items, ${project.map.routes.length} routes, ${project.map.layout.structure} (${Date.now() - started} ms)`);
      for (const p of project.map.problems) {
        this.log.appendLine(`  ! ${p}`);
      }
    } catch (e) {
      state.error = e instanceof Error ? e.message : String(e);
      this.log.appendLine(`[${state.name}] ${state.error}`);
    } finally {
      state.loading = false;
      this.changed.fire();
    }
    return state;
  }

  sdkOrThrow(): FlutterSdk {
    const sdk = this.sdk ?? this.getSdk();
    if (sdk === undefined) {
      throw new Error(vscode.l10n.t('Flutter SDK not found. Set "flutterTestArchitect.flutterSdkPath".'));
    }
    return sdk;
  }
}
