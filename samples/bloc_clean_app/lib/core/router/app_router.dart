import 'package:go_router/go_router.dart';

import '../../features/auth/presentation/pages/login_page.dart';
import '../../features/todos/presentation/pages/todo_detail_page.dart';
import '../../features/todos/presentation/pages/todos_page.dart';

final appRouter = GoRouter(
  initialLocation: '/login',
  routes: [
    GoRoute(path: '/login', name: 'login', builder: (context, state) => const LoginPage()),
    GoRoute(
      path: '/todos',
      name: 'todos',
      builder: (context, state) => const TodosPage(),
      routes: [
        GoRoute(
          path: ':id',
          name: 'todoDetail',
          builder: (context, state) => TodoDetailPage(id: state.pathParameters['id']!),
        ),
      ],
    ),
  ],
);
