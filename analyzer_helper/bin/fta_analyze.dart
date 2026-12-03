// Flutter Test Architect – analyzer helper.
//
// Usage: dart fta_analyze.dart <projectRoot> [relative/file.dart ...]
//
// Parses the Dart files under `lib/` with package:analyzer (syntax only, no
// type resolution, so the project does not need `pub get`) and prints a JSON
// outline: classes, constructors, fields, methods, the calls made in method
// bodies, JSON keys read in `fromJson`, providers, routes and enums.
//
// package:analyzer renames its AST API often (6.x → 13.x removed
// `ClassDeclaration.name`, `DefaultFormalParameter`, `NamedExpression`, ...).
// To compile against every version allowed by pubspec.yaml this file only
// uses members that exist in all of them and reads the rest from tokens or
// `toSource()`.

import 'dart:convert';
import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/source/line_info.dart';

const int outlineVersion = 1;
const int maxSource = 600;

void main(List<String> args) {
  if (args.isEmpty) {
    stderr.writeln('usage: fta_analyze <projectRoot> [files...]');
    exit(64);
  }
  final root = Directory(args[0]).absolute.path;
  final requested = args.skip(1).toList();
  final files = requested.isNotEmpty
      ? requested.map((f) => File(_join(root, f))).toList()
      : _dartFiles(Directory(_join(root, 'lib')));

  final out = <Map<String, Object?>>[];
  for (final file in files) {
    if (!file.existsSync()) {
      continue;
    }
    final rel = _relative(root, file.path);
    try {
      out.add(_analyzeFile(rel, file.readAsStringSync()));
    } catch (e) {
      out.add({'path': rel, 'error': e.toString()});
    }
  }
  stdout.write(jsonEncode({'version': outlineVersion, 'files': out}));
}

String _join(String a, String b) =>
    a.endsWith(Platform.pathSeparator) ? '$a$b' : '$a${Platform.pathSeparator}$b';

String _relative(String root, String path) {
  var rel = path.startsWith(root) ? path.substring(root.length) : path;
  rel = rel.replaceAll('\\', '/');
  while (rel.startsWith('/')) {
    rel = rel.substring(1);
  }
  return rel;
}

bool _isGenerated(String path) =>
    path.endsWith('.g.dart') ||
    path.endsWith('.freezed.dart') ||
    path.endsWith('.gr.dart') ||
    path.endsWith('.config.dart') ||
    path.endsWith('.mocks.dart') ||
    path.endsWith('.gen.dart');

List<File> _dartFiles(Directory dir) {
  if (!dir.existsSync()) {
    return [];
  }
  final files = dir
      .listSync(recursive: true, followLinks: false)
      .whereType<File>()
      .where((f) => f.path.endsWith('.dart') && !_isGenerated(f.path))
      .toList()
    ..sort((a, b) => a.path.compareTo(b.path));
  return files;
}

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

Iterable<AstNode> _children(AstNode node) => node.childEntities.whereType<AstNode>();

Iterable<AstNode> _descendants(AstNode node) sync* {
  for (final child in _children(node)) {
    yield child;
    yield* _descendants(child);
  }
}

String _short(String source) =>
    source.length > maxSource ? '${source.substring(0, maxSource)}…' : source;

/// The identifier token following [keyword], skipping modifiers such as `const`.
String _nameAfter(Token keyword) {
  Token? token = keyword.next;
  while (token != null && (token.lexeme == 'const' || token.lexeme == 'new')) {
    token = token.next;
  }
  return token?.lexeme ?? '';
}

/// Splits `A, B<C, D>, E` at top-level commas.
List<String> _splitTopLevel(String text, [String separator = ',']) {
  final parts = <String>[];
  var depth = 0;
  var start = 0;
  for (var i = 0; i < text.length; i++) {
    final ch = text[i];
    if (ch == '<' || ch == '(' || ch == '[' || ch == '{') {
      depth++;
    } else if (ch == '>' || ch == ')' || ch == ']' || ch == '}') {
      depth--;
    } else if (depth == 0 && text.startsWith(separator, i)) {
      parts.add(text.substring(start, i).trim());
      start = i + separator.length;
    }
  }
  final last = text.substring(start).trim();
  if (last.isNotEmpty) {
    parts.add(last);
  }
  return parts;
}

List<String> _clauseTypes(AstNode? clause, String keyword) {
  if (clause == null) {
    return const [];
  }
  var source = clause.toSource().trim();
  if (source.startsWith(keyword)) {
    source = source.substring(keyword.length);
  }
  return _splitTopLevel(source);
}

List<String> _annotations(AnnotatedNode node) =>
    node.metadata.map((a) => a.toSource().replaceFirst('@', '')).toList();

int _line(LineInfo info, AstNode node) => info.getLocation(node.offset).lineNumber;

String? _calleeName(AstNode node) {
  if (node is MethodInvocation) {
    final target = node.target?.toSource();
    return target == null ? node.methodName.name : '$target.${node.methodName.name}';
  }
  if (node is InstanceCreationExpression) {
    final type = node.constructorName.type.toSource();
    final base = type.contains('<') ? type.substring(0, type.indexOf('<')) : type;
    final ctor = node.constructorName.name?.name;
    return ctor == null ? base : '$base.$ctor';
  }
  return null;
}

List<String> _typeArgs(AstNode node) {
  if (node is MethodInvocation) {
    return node.typeArguments?.arguments.map((t) => t.toSource()).toList() ?? const [];
  }
  if (node is InstanceCreationExpression) {
    return node.constructorName.type.typeArguments?.arguments
            .map((t) => t.toSource())
            .toList() ??
        const [];
  }
  return const [];
}

List<AstNode> _arguments(AstNode node) {
  ArgumentList? list;
  if (node is MethodInvocation) {
    list = node.argumentList;
  } else if (node is InstanceCreationExpression) {
    list = node.argumentList;
  }
  if (list == null) {
    return const [];
  }
  return list.arguments.map<AstNode>((a) => a as AstNode).toList();
}

final _namedArg = RegExp(r'^([A-Za-z_$][\w$]*)\s*:');

/// Name of a named argument node (`name: value`), or null for positional ones.
String? _argName(AstNode arg) {
  final m = _namedArg.firstMatch(arg.toSource());
  return m?.group(1);
}

String _argValue(AstNode arg) {
  final source = arg.toSource();
  final m = _namedArg.firstMatch(source);
  return m == null ? source : source.substring(m.end).trim();
}

bool _isCapitalized(String name) {
  final last = name.contains('.') ? name.substring(0, name.indexOf('.')) : name;
  return last.isNotEmpty && last[0].toUpperCase() == last[0] && last[0] != '_' && last[0].toLowerCase() != last[0];
}

/// Constructor-like calls (`Foo()`, `const Foo()`, `Foo.named()`) inside [node].
List<String> _constructedTypes(AstNode node) {
  final names = <String>[];
  for (final n in [node, ..._descendants(node)]) {
    String? name;
    if (n is InstanceCreationExpression) {
      name = _calleeName(n);
    } else if (n is MethodInvocation) {
      final target = n.target?.toSource();
      if (target == null && _isCapitalized(n.methodName.name)) {
        name = n.methodName.name;
      } else if (target != null && _isCapitalized(target) && !target.contains('(')) {
        name = '$target.${n.methodName.name}';
      }
    }
    if (name != null && !names.contains(name)) {
      names.add(name);
    }
  }
  return names;
}

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

/// Removes leading `@Annotation(...)` groups from a parameter source.
String _stripAnnotations(String source) {
  var s = source.trimLeft();
  while (s.startsWith('@')) {
    var i = 1;
    while (i < s.length && RegExp(r'[\w$.]').hasMatch(s[i])) {
      i++;
    }
    if (i < s.length && s[i] == '(') {
      var depth = 0;
      for (; i < s.length; i++) {
        if (s[i] == '(') {
          depth++;
        } else if (s[i] == ')') {
          depth--;
          if (depth == 0) {
            i++;
            break;
          }
        }
      }
    }
    s = s.substring(i).trimLeft();
  }
  return s;
}

Map<String, Object?> _param(FormalParameter p) {
  final name = p.name?.lexeme ?? '';
  var source = _stripAnnotations(p.toSource());
  String? defaultValue;
  final defaultParts = _splitTopLevel(source, ' = ');
  if (defaultParts.length > 1) {
    source = defaultParts.first;
    defaultValue = defaultParts.sublist(1).join(' = ');
  } else {
    final legacy = _splitTopLevel(source, ': ');
    if (legacy.length > 1) {
      source = legacy.first;
      defaultValue = legacy.sublist(1).join(': ');
    }
  }
  for (final keyword in ['required ', 'covariant ', 'final ', 'const ', 'var ']) {
    if (source.startsWith(keyword)) {
      source = source.substring(keyword.length).trimLeft();
    }
  }
  final isFieldFormal = source.startsWith('this.') || source.contains(' this.');
  final isSuperFormal = source.startsWith('super.') || source.contains(' super.');
  var type = '';
  if (!isFieldFormal && !isSuperFormal && name.isNotEmpty && source.endsWith(name)) {
    type = source.substring(0, source.length - name.length).trim();
  } else if (isFieldFormal || isSuperFormal) {
    final idx = source.indexOf(isFieldFormal ? 'this.' : 'super.');
    type = source.substring(0, idx).trim();
  }
  return {
    'name': name,
    'type': type,
    'isNamed': p.isNamed,
    'isRequired': p.isRequired,
    'isFieldFormal': isFieldFormal,
    'isSuperFormal': isSuperFormal,
    'defaultValue': defaultValue,
    'annotations': p.metadata.map((a) => a.toSource().replaceFirst('@', '')).toList(),
  };
}

List<Map<String, Object?>> _params(FormalParameterList? list) =>
    list?.parameters.map(_param).toList() ?? const [];

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------

/// Where [node] sits inside a try statement of [body]: body, try, catch or finally.
String _region(AstNode node, AstNode body) {
  AstNode? child = node;
  AstNode? current = node.parent;
  while (current != null && child != body) {
    if (current is TryStatement) {
      if (child == current.body) {
        return 'try';
      }
      if (child == current.finallyBlock) {
        return 'finally';
      }
      return 'catch';
    }
    child = current;
    current = current.parent;
  }
  return 'body';
}

/// True when [node] runs only on some paths (if/switch/loops/closures/?:).
bool _isConditional(AstNode node, AstNode body) {
  AstNode? current = node.parent;
  while (current != null && current != body) {
    if (current is IfStatement ||
        current is ConditionalExpression ||
        current is SwitchStatement ||
        current is ForStatement ||
        current is WhileStatement ||
        current is DoStatement ||
        current is FunctionExpression ||
        current is BinaryExpression && (current.operator.lexeme == '&&' || current.operator.lexeme == '||' || current.operator.lexeme == '??')) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

Map<String, Object?> _body(AstNode? body, {String? jsonParam}) {
  final calls = <Map<String, Object?>>[];
  final localCalls = <String>[];
  final emits = <Map<String, Object?>>[];
  final returns = <String>[];
  final eventHandlers = <Map<String, String>>[];
  final providerRefs = <String>[];
  final genericCalls = <Map<String, Object?>>[];
  final indexKeys = <Map<String, Object?>>[];
  final mapKeys = <String>[];
  var hasTry = false;
  var catchThrows = false;
  var catchCount = 0;
  var throwsOutsideTry = false;
  if (body == null) {
    return {};
  }
  if (body is ExpressionFunctionBody) {
    returns.add(_short(body.expression.toSource()));
  }
  for (final n in _descendants(body)) {
    if (n is ReturnStatement && n.expression != null && n.thisOrAncestorOfType<FunctionExpression>() == null) {
      returns.add(_short(n.expression!.toSource()));
    }
    if (n is MethodInvocation) {
      final target = n.target?.toSource();
      final method = n.methodName.name;
      if (target == null && method == 'emit') {
        final args = _arguments(n);
        if (args.isNotEmpty) {
          emits.add({
            'source': _short(args.first.toSource()),
            'offset': n.offset,
            'region': _region(n, body),
            'conditional': _isConditional(n, body),
            'constructed': _constructedTypes(args.first),
          });
        }
      } else if (target == null) {
        localCalls.add(method);
        if (method == 'on' && n.typeArguments != null) {
          final args = _arguments(n);
          eventHandlers.add({
            'event': n.typeArguments!.arguments.first.toSource(),
            'handler': args.isEmpty ? '' : _short(args.first.toSource()),
          });
        }
      } else {
        calls.add({
          'target': target,
          'method': method,
          'offset': n.offset,
          'region': _region(n, body),
          'conditional': _isConditional(n, body),
          'argCount': _arguments(n).length,
          'namedArgs': _arguments(n).map(_argName).whereType<String>().toList(),
        });
        if ((target == 'ref' || target == 'this.ref') &&
            (method == 'watch' || method == 'read' || method == 'listen')) {
          final args = _arguments(n);
          if (args.isNotEmpty) {
            providerRefs.add(args.first.toSource());
          }
        }
      }
    }
    final typeArgs = _typeArgs(n);
    if (typeArgs.isNotEmpty) {
      genericCalls.add({'callee': _calleeName(n), 'typeArgs': typeArgs});
    }
    if (n is TryStatement) {
      hasTry = true;
      for (final clause in n.catchClauses) {
        catchCount++;
        if (_descendants(clause.body).any((d) => d is ThrowExpression || d is RethrowExpression)) {
          catchThrows = true;
        }
      }
    }
    if (n is ThrowExpression && n.thisOrAncestorOfType<TryStatement>() == null) {
      throwsOutsideTry = true;
    }
    if (n is IndexExpression && n.index is SimpleStringLiteral) {
      // Climb to the argument this key feeds: the nearest named argument
      // (`condition: Weather.values.byName(json['condition'])`), else the
      // outermost positional one.
      AstNode node = n;
      AstNode? arg;
      while (node.parent != null && node.parent != body && node.parent is! FunctionBody && node.parent is! Statement) {
        if (node.parent is ArgumentList) {
          arg = node;
          if (_argName(node) != null) {
            break;
          }
        }
        node = node.parent!;
      }
      final parent = n.parent;
      final argSource = arg?.toSource();
      indexKeys.add({
        'target': n.target?.toSource() ?? '',
        'key': (n.index as SimpleStringLiteral).value,
        'cast': parent is AsExpression ? parent.type.toSource() : null,
        'arg': arg == null ? null : _argName(arg),
        'argSource': argSource == null ? null : _short(_argValue(arg!)),
      });
    }
    if (n is SimpleStringLiteral && n.parent is MapLiteralEntry && (n.parent as MapLiteralEntry).key == n) {
      mapKeys.add(n.value);
    }
  }
  final source = body.toSource();
  final result = <String, Object?>{
    'offset': body.offset,
    'calls': calls,
    'localCalls': localCalls,
    'emits': emits,
    'returns': returns,
    'eventHandlers': eventHandlers,
    'providerRefs': providerRefs,
    'genericCalls': genericCalls,
    'indexKeys': indexKeys,
    'mapKeys': mapKeys,
    'hasTry': hasTry,
    'catchCount': catchCount,
    'catchThrows': catchThrows,
    'throwsOutsideTry': throwsOutsideTry,
    'checksStatusCode': source.contains('statusCode'),
    'constructed': _constructedTypes(body),
  };
  if (jsonParam != null) {
    result['jsonParam'] = jsonParam;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Declarations
// ---------------------------------------------------------------------------

/// Class members without descending into member bodies.
Iterable<ClassMember> _members(AstNode node) sync* {
  for (final child in _children(node)) {
    if (child is ClassMember) {
      yield child;
    } else if (child is! FunctionBody && child is! Expression) {
      yield* _members(child);
    }
  }
}

Map<String, Object?> _constructor(ConstructorDeclaration c) {
  final superArgs = <String>[];
  for (final init in c.initializers) {
    if (init is SuperConstructorInvocation) {
      superArgs.addAll(init.argumentList.arguments.map((a) => _short((a as AstNode).toSource())));
    }
  }
  final params = _params(c.parameters);
  final name = c.name?.lexeme ?? '';
  return {
    'name': name,
    'isFactory': c.factoryKeyword != null,
    'isConst': c.constKeyword != null,
    'params': params,
    'superArgs': superArgs,
    'redirectsTo': c.redirectedConstructor?.toSource(),
    'body': _body(
      c.body,
      jsonParam: name == 'fromJson' && params.isNotEmpty ? params.first['name'] as String : null,
    ),
    'bodySource': _short(c.body.toSource()),
  };
}

Map<String, Object?> _method(MethodDeclaration m) {
  final params = _params(m.parameters);
  final name = m.name.lexeme;
  return {
    'name': name,
    'returnType': m.returnType?.toSource(),
    'isStatic': m.isStatic,
    'isGetter': m.isGetter,
    'isSetter': m.isSetter,
    'isAbstract': m.body is EmptyFunctionBody,
    'isAsync': m.body.isAsynchronous,
    'annotations': _annotations(m),
    'params': params,
    'body': _body(
      m.body,
      jsonParam: name == 'fromJson' && params.isNotEmpty ? params.first['name'] as String : null,
    ),
  };
}

List<Map<String, Object?>> _fields(FieldDeclaration f) {
  final list = f.fields;
  return list.variables
      .map((v) => {
            'name': v.name.lexeme,
            'type': list.type?.toSource(),
            'isStatic': f.isStatic,
            'isFinal': list.isFinal,
            'isLate': list.isLate,
            'isConst': list.isConst,
            'initializer': v.initializer == null ? null : _short(v.initializer!.toSource()),
            'annotations': _annotations(f),
          })
      .toList();
}

Map<String, Object?> _class(ClassDeclaration c, LineInfo info) {
  final constructors = <Map<String, Object?>>[];
  final fields = <Map<String, Object?>>[];
  final methods = <Map<String, Object?>>[];
  for (final member in _members(c)) {
    if (member is ConstructorDeclaration) {
      constructors.add(_constructor(member));
    } else if (member is FieldDeclaration) {
      fields.addAll(_fields(member));
    } else if (member is MethodDeclaration) {
      methods.add(_method(member));
    }
  }
  return {
    'name': _nameAfter(c.classKeyword),
    'line': _line(info, c),
    'isAbstract': c.abstractKeyword != null,
    'isSealed': c.sealedKeyword != null,
    'superclass': c.extendsClause?.superclass.toSource(),
    'mixins': _clauseTypes(c.withClause, 'with'),
    'interfaces': _clauseTypes(c.implementsClause, 'implements'),
    'annotations': _annotations(c),
    'constructors': constructors,
    'fields': fields,
    'methods': methods,
  };
}

Map<String, Object?> _enum(EnumDeclaration e, LineInfo info) {
  final values = <Map<String, Object?>>[];
  for (final n in _descendants(e)) {
    if (n is EnumConstantDeclaration) {
      values.add({'name': n.name.lexeme, 'annotations': _annotations(n)});
    }
  }
  return {'name': _nameAfter(e.enumKeyword), 'line': _line(info, e), 'values': values};
}

const _routeCallees = {'GoRoute', 'ShellRoute', 'StatefulShellRoute', 'AutoRoute', 'CustomRoute', 'AdaptiveRoute', 'MaterialRoute', 'CupertinoRoute', 'GetPage'};

List<Map<String, Object?>> _routes(CompilationUnit unit, LineInfo info) {
  final routes = <Map<String, Object?>>[];
  for (final n in _descendants(unit)) {
    final callee = _calleeName(n);
    if (callee == null) {
      continue;
    }
    final base = callee.split('.').first;
    if (_routeCallees.contains(base)) {
      final args = <String, String>{};
      final widgets = <String>[];
      for (final a in _arguments(n)) {
        final name = _argName(a);
        if (name == null) {
          continue;
        }
        args[name] = _short(_argValue(a));
        if (name == 'builder' || name == 'pageBuilder' || name == 'page') {
          widgets.addAll(_constructedTypes(a).where((w) => !w.startsWith('MaterialPage') && !w.startsWith('NoTransitionPage') && !w.startsWith('CustomTransitionPage')));
          if (name == 'page') {
            widgets.add(_argValue(a));
          }
        }
      }
      routes.add({
        'kind': base,
        'line': _line(info, n),
        'path': _unquote(args['path']),
        'fullPath': _fullRoutePath(n, _unquote(args['path'])),
        'name': _unquote(args['name']),
        'widgets': widgets,
      });
    } else if (base == 'MaterialApp' || base == 'CupertinoApp' || base == 'GetMaterialApp') {
      for (final a in _arguments(n)) {
        if (_argName(a) != 'routes') {
          continue;
        }
        for (final entry in _descendants(a).whereType<MapLiteralEntry>()) {
          final key = entry.key;
          if (key is SimpleStringLiteral) {
            routes.add({
              'kind': 'named',
              'line': _line(info, entry),
              'path': key.value,
              'name': null,
              'widgets': _constructedTypes(entry.value),
            });
          }
        }
      }
    }
  }
  return routes;
}

/// Joins the `path:` of enclosing GoRoutes (`/todos` + `:id` → `/todos/:id`).
String? _fullRoutePath(AstNode node, String? path) {
  if (path == null) {
    return null;
  }
  var full = path;
  var current = node.parent;
  while (current != null && !full.startsWith('/')) {
    final callee = _calleeName(current);
    if (callee != null && _routeCallees.contains(callee.split('.').first)) {
      for (final a in _arguments(current)) {
        if (_argName(a) == 'path') {
          final parentPath = _unquote(_argValue(a)) ?? '';
          full = parentPath.endsWith('/') ? '$parentPath$full' : '$parentPath/$full';
        }
      }
    }
    current = current.parent;
  }
  return full;
}

String? _unquote(String? s) {
  if (s == null) {
    return null;
  }
  final m = RegExp(r'''^(?:r)?(['"])(.*)\1$''').firstMatch(s.trim());
  return m == null ? s : m.group(2);
}

Map<String, Object?> _topLevelVariable(VariableDeclaration v, VariableDeclarationList list, LineInfo info) {
  final init = v.initializer;
  Map<String, Object?>? call;
  if (init != null) {
    AstNode node = init;
    // `NotifierProvider.autoDispose<A, B>(A.new)` etc.
    final callee = _calleeName(node);
    if (callee != null) {
      final args = _arguments(node);
      call = {
        'callee': callee,
        'typeArgs': _typeArgs(node),
        'firstArg': args.isEmpty ? null : _short(args.first.toSource()),
        'constructed': _constructedTypes(node),
      };
    }
  }
  return {
    'name': v.name.lexeme,
    'line': _line(info, v),
    'type': list.type?.toSource(),
    'initializer': init == null ? null : _short(init.toSource()),
    'call': call,
  };
}

Map<String, Object?> _analyzeFile(String rel, String content) {
  final result = parseString(content: content, path: rel, throwIfDiagnostics: false);
  final unit = result.unit;
  final info = unit.lineInfo;
  final imports = <Map<String, String?>>[];
  final parts = <String>[];
  var isPart = false;
  for (final d in unit.directives) {
    if (d is ImportDirective) {
      final uri = d.uri.stringValue;
      if (uri != null) {
        imports.add({'uri': uri, 'prefix': d.prefix?.name});
      }
    } else if (d is PartDirective) {
      final uri = d.uri.stringValue;
      if (uri != null) {
        parts.add(uri);
      }
    } else if (d is PartOfDirective) {
      isPart = true;
    }
  }
  final classes = <Map<String, Object?>>[];
  final enums = <Map<String, Object?>>[];
  final variables = <Map<String, Object?>>[];
  final functions = <Map<String, Object?>>[];
  for (final decl in unit.declarations) {
    if (decl is ClassDeclaration) {
      classes.add(_class(decl, info));
    } else if (decl is EnumDeclaration) {
      enums.add(_enum(decl, info));
    } else if (decl is TopLevelVariableDeclaration) {
      for (final v in decl.variables.variables) {
        variables.add(_topLevelVariable(v, decl.variables, info));
      }
    } else if (decl is FunctionDeclaration) {
      functions.add({
        'name': decl.name.lexeme,
        'line': _line(info, decl),
        'returnType': decl.returnType?.toSource(),
        'annotations': _annotations(decl),
        'params': _params(decl.functionExpression.parameters),
      });
    }
  }
  return {
    'path': rel,
    'diagnostics': result.errors.length,
    'imports': imports,
    'parts': parts,
    'isPart': isPart,
    'classes': classes,
    'enums': enums,
    'variables': variables,
    'functions': functions,
    'routes': _routes(unit, info),
  };
}
