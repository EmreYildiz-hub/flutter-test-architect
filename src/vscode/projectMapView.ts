/** The "Project map" tree: stack summary, features → layers → classes, routes. */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ItemKind, Layer } from '../core/classify';
import type { MapItem, MapRoute } from '../core/projectMap';
import type { ProjectService, ProjectState } from './projectService';

export type Node =
  | { readonly type: 'project'; readonly project: ProjectState }
  | { readonly type: 'stack'; readonly project: ProjectState }
  | { readonly type: 'info'; readonly label: string; readonly description: string; readonly icon: string }
  | { readonly type: 'group'; readonly project: ProjectState; readonly label: string; readonly items: readonly MapItem[]; readonly icon: string; readonly byLayer: boolean }
  | { readonly type: 'routes'; readonly project: ProjectState }
  | { readonly type: 'route'; readonly project: ProjectState; readonly route: MapRoute }
  | { readonly type: 'item'; readonly project: ProjectState; readonly item: MapItem }
  | { readonly type: 'message'; readonly label: string; readonly icon: string };

const LAYER_ORDER: readonly Layer[] = ['state', 'data', 'models', 'ui'];

function layerLabel(layer: Layer): string {
  switch (layer) {
    case 'state':
      return vscode.l10n.t('State');
    case 'data':
      return vscode.l10n.t('Data (repositories & services)');
    case 'models':
      return vscode.l10n.t('Models');
    case 'ui':
      return vscode.l10n.t('UI (pages & widgets)');
  }
}

const LAYER_ICON: Readonly<Record<Layer, string>> = { state: 'symbol-event', data: 'database', models: 'symbol-structure', ui: 'browser' };

export function kindLabel(kind: ItemKind): string {
  switch (kind) {
    case 'bloc':
      return 'Bloc';
    case 'cubit':
      return 'Cubit';
    case 'notifier':
      return 'Notifier';
    case 'changeNotifier':
      return 'ChangeNotifier';
    case 'getxController':
      return 'GetxController';
    case 'repository':
      return vscode.l10n.t('Repository/Service');
    case 'model':
      return vscode.l10n.t('Model (JSON)');
    case 'entity':
      return vscode.l10n.t('Value object');
    case 'page':
      return vscode.l10n.t('Page');
    case 'widget':
      return 'Widget';
  }
}

function structureLabel(s: string): string {
  switch (s) {
    case 'feature_first_clean':
      return vscode.l10n.t('Feature-first + clean architecture');
    case 'feature_first':
      return vscode.l10n.t('Feature-first');
    case 'layered_clean':
      return vscode.l10n.t('Clean architecture layers');
    case 'layered':
      return vscode.l10n.t('Layered (by type)');
    default:
      return vscode.l10n.t('Flat');
  }
}

function tested(items: readonly MapItem[]): string {
  return `${items.filter((i) => i.tests.length > 0).length}/${items.length}`;
}

export class ProjectMapProvider implements vscode.TreeDataProvider<Node> {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly service: ProjectService) {
    service.onDidChange(() => this.emitter.fire(undefined));
  }

  getChildren(node?: Node): Node[] {
    if (node === undefined) {
      const projects = this.service.list();
      if (projects.length === 1 && projects[0] !== undefined) {
        return this.projectChildren(projects[0]);
      }
      return projects.map((project) => ({ type: 'project', project }));
    }
    switch (node.type) {
      case 'project':
        return this.projectChildren(node.project);
      case 'stack':
        return this.stackChildren(node.project);
      case 'group':
        if (node.byLayer) {
          return LAYER_ORDER.filter((l) => node.items.some((i) => i.layer === l)).map((l) => ({
            type: 'group',
            project: node.project,
            label: layerLabel(l),
            items: node.items.filter((i) => i.layer === l),
            icon: LAYER_ICON[l],
            byLayer: false,
          }));
        }
        return node.items.map((item) => ({ type: 'item', project: node.project, item }));
      case 'routes':
        return (node.project.map?.routes ?? []).map((route) => ({ type: 'route', project: node.project, route }));
      default:
        return [];
    }
  }

  private projectChildren(project: ProjectState): Node[] {
    if (project.loading && project.map === undefined) {
      return [{ type: 'message', label: vscode.l10n.t('Analyzing with the Dart analyzer…'), icon: 'loading~spin' }];
    }
    if (project.error !== undefined && project.map === undefined) {
      return [{ type: 'message', label: project.error, icon: 'error' }];
    }
    const map = project.map;
    if (map === undefined) {
      return [];
    }
    const nodes: Node[] = [{ type: 'stack', project }];
    const featured = map.items.filter((i) => i.feature !== undefined);
    const features = [...new Set(featured.map((i) => i.feature ?? ''))].sort();
    for (const f of features) {
      nodes.push({ type: 'group', project, label: f, items: featured.filter((i) => i.feature === f), icon: 'folder-library', byLayer: true });
    }
    const rest = map.items.filter((i) => i.feature === undefined);
    if (features.length > 0 && rest.length > 0) {
      nodes.push({ type: 'group', project, label: vscode.l10n.t('Shared / app'), items: rest, icon: 'folder', byLayer: true });
    } else if (rest.length > 0) {
      for (const l of LAYER_ORDER) {
        const items = rest.filter((i) => i.layer === l);
        if (items.length > 0) {
          nodes.push({ type: 'group', project, label: layerLabel(l), items, icon: LAYER_ICON[l], byLayer: false });
        }
      }
    }
    if (map.routes.length > 0) {
      nodes.push({ type: 'routes', project });
    }
    if (map.items.length === 0) {
      nodes.push({ type: 'message', label: vscode.l10n.t('No testable classes found under lib/.'), icon: 'info' });
    }
    return nodes;
  }

  private stackChildren(project: ProjectState): Node[] {
    const map = project.map;
    if (map === undefined) {
      return [];
    }
    const s = map.stack;
    const yes = (b: boolean): string => (b ? '✓' : '✗');
    return [
      { type: 'info', label: vscode.l10n.t('Structure'), description: structureLabel(map.layout.structure), icon: 'type-hierarchy' },
      { type: 'info', label: vscode.l10n.t('State management'), description: s.state.join(', ') || vscode.l10n.t('none (setState)'), icon: 'symbol-event' },
      { type: 'info', label: vscode.l10n.t('Dependency injection'), description: s.di, icon: 'plug' },
      { type: 'info', label: vscode.l10n.t('Network'), description: s.network.join(', ') || '-', icon: 'globe' },
      { type: 'info', label: vscode.l10n.t('Routing'), description: s.routing, icon: 'milestone' },
      { type: 'info', label: vscode.l10n.t('Models'), description: s.models.join(', '), icon: 'symbol-structure' },
      {
        type: 'info',
        label: vscode.l10n.t('Test packages'),
        description: `bloc_test ${yes(s.testing.blocTest)} · mocktail ${yes(s.testing.mocktail)} · mockito ${yes(s.testing.mockito)} · patrol ${yes(s.testing.patrol)}`,
        icon: 'beaker',
      },
      ...(s.fromFlutterArchitect ? [{ type: 'info' as const, label: 'Flutter Architect', description: vscode.l10n.t('.flutter_architect/config.json used'), icon: 'layers' }] : []),
      ...(map.problems.length > 0 ? [{ type: 'info' as const, label: vscode.l10n.t('Parse problems'), description: String(map.problems.length), icon: 'warning' }] : []),
    ];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    switch (node.type) {
      case 'project': {
        const t = new vscode.TreeItem(node.project.name, vscode.TreeItemCollapsibleState.Expanded);
        t.description = node.project.map === undefined ? '' : `${structureLabel(node.project.map.layout.structure)} · ${tested(node.project.map.items)}`;
        t.iconPath = new vscode.ThemeIcon(node.project.loading ? 'loading~spin' : 'package');
        t.contextValue = 'fta.project';
        t.tooltip = node.project.root;
        return t;
      }
      case 'stack': {
        const map = node.project.map;
        if (map === undefined) {
          return new vscode.TreeItem(vscode.l10n.t('Architecture'));
        }
        const t = new vscode.TreeItem(vscode.l10n.t('Architecture'), vscode.TreeItemCollapsibleState.Collapsed);
        t.description = [structureLabel(map.layout.structure), map.stack.state.join('+') || 'setState', map.stack.network.join('+')].filter((x) => x !== '').join(' · ');
        t.iconPath = new vscode.ThemeIcon(node.project.loading ? 'loading~spin' : 'layers');
        return t;
      }
      case 'info': {
        const t = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
        t.description = node.description;
        t.iconPath = new vscode.ThemeIcon(node.icon);
        return t;
      }
      case 'group': {
        const t = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
        t.description = vscode.l10n.t('{0} tested', tested(node.items));
        t.iconPath = new vscode.ThemeIcon(node.icon);
        t.contextValue = 'fta.group';
        return t;
      }
      case 'routes': {
        const routes = node.project.map?.routes ?? [];
        const t = new vscode.TreeItem(vscode.l10n.t('Routes'), vscode.TreeItemCollapsibleState.Collapsed);
        t.description = String(routes.length);
        t.iconPath = new vscode.ThemeIcon('milestone');
        return t;
      }
      case 'route': {
        const r = node.route;
        const t = new vscode.TreeItem(r.path, vscode.TreeItemCollapsibleState.None);
        const hasTest = r.item !== undefined && r.item.tests.length > 0;
        t.description = `→ ${r.widget ?? '?'}${r.item === undefined ? '' : hasTest ? ' ✓' : ''}`;
        t.iconPath = statusIcon(r.item === undefined ? undefined : hasTest);
        t.tooltip = `${r.kind}${r.name === null ? '' : ` (${r.name})`} — ${r.file}:${r.line}`;
        t.command = { command: 'vscode.open', title: '', arguments: [vscode.Uri.file(path.join(node.project.root, r.file)), { selection: new vscode.Range(r.line - 1, 0, r.line - 1, 0) }] };
        if (r.item !== undefined) {
          t.contextValue = r.item.tests.length > 0 ? 'fta.item.tested' : 'fta.item.untested';
        }
        return t;
      }
      case 'item': {
        const i = node.item;
        const t = new vscode.TreeItem(i.name, vscode.TreeItemCollapsibleState.None);
        const hasTest = i.tests.length > 0;
        t.description = `${kindLabel(i.kind)}${hasTest ? '' : ` · ${vscode.l10n.t('no test')}`}`;
        t.iconPath = statusIcon(hasTest);
        t.contextValue = hasTest ? 'fta.item.tested' : 'fta.item.untested';
        const md = new vscode.MarkdownString(undefined, true);
        md.appendMarkdown(`**${i.name}** — ${kindLabel(i.kind)}\n\n\`${i.file}:${i.line}\`\n\n`);
        md.appendMarkdown(hasTest ? `${vscode.l10n.t('Tests')}: ${i.tests.map((x) => `\`${x}\``).join(', ')}` : `${vscode.l10n.t('No test yet. Generated test path')}: \`${i.testPath}\``);
        t.tooltip = md;
        t.command = { command: 'flutterTestArchitect.openSource', title: '', arguments: [node] };
        return t;
      }
      case 'message': {
        const t = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
        t.iconPath = new vscode.ThemeIcon(node.icon);
        return t;
      }
    }
  }
}

function statusIcon(hasTest: boolean | undefined): vscode.ThemeIcon {
  if (hasTest === undefined) {
    return new vscode.ThemeIcon('circle-small');
  }
  return hasTest ? new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed')) : new vscode.ThemeIcon('circle-large-outline', new vscode.ThemeColor('testing.iconQueued'));
}

/** All untested items under a node (for "Generate missing tests"). */
export function itemsUnder(provider: ProjectMapProvider, node: Node): { project: ProjectState; item: MapItem }[] {
  if (node.type === 'item') {
    return [{ project: node.project, item: node.item }];
  }
  if (node.type === 'route') {
    return node.route.item === undefined ? [] : [{ project: node.project, item: node.route.item }];
  }
  if (node.type === 'group') {
    return node.items.map((item) => ({ project: node.project, item }));
  }
  if (node.type === 'project') {
    return (node.project.map?.items ?? []).map((item) => ({ project: node.project, item }));
  }
  return provider.getChildren(node).flatMap((n) => itemsUnder(provider, n));
}
