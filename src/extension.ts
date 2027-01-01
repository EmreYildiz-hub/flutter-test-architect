import * as vscode from 'vscode';
import { createApiV1, type FlutterTestArchitectV1 } from './api/v1';
import { registerCommands } from './vscode/commands';
import { ProjectMapProvider } from './vscode/projectMapView';
import { ProjectService } from './vscode/projectService';

/** Companion extensions use `v1`; the other members are internal and exposed for integration tests. */
export interface ExtensionApi {
  readonly v1: FlutterTestArchitectV1;
  readonly service: ProjectService;
  readonly provider: ProjectMapProvider;
  readonly ready: Promise<void>;
}

export function activate(context: vscode.ExtensionContext): ExtensionApi {
  const log = vscode.window.createOutputChannel('Flutter Test Architect');
  const service = new ProjectService(context, log);
  const provider = new ProjectMapProvider(service);
  context.subscriptions.push(log, service, vscode.window.createTreeView('flutterTestArchitect.projectMap', { treeDataProvider: provider, showCollapseAll: true }));
  registerCommands(context, service, provider);

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (!vscode.workspace.getConfiguration('flutterTestArchitect').get<boolean>('refreshOnSave', true)) {
        return;
      }
      const file = doc.uri.fsPath;
      if (file.endsWith('.dart') || file.endsWith('pubspec.yaml') || file.endsWith('config.json')) {
        service.scheduleRefresh(file);
      }
    }),
    vscode.workspace.onDidCreateFiles((e) => e.files.forEach((f) => service.scheduleRefresh(f.fsPath))),
    vscode.workspace.onDidDeleteFiles((e) => e.files.forEach((f) => service.scheduleRefresh(f.fsPath))),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void service.refreshAll()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('flutterTestArchitect.flutterSdkPath')) {
        void service.refreshAll();
      }
    }),
  );
  const ready = service.refreshAll();
  return { v1: createApiV1(service, ready), service, provider, ready };
}

export function deactivate(): void {}
