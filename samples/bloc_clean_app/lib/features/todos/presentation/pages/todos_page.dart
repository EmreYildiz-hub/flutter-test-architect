import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../../core/di/injection.dart';
import '../cubit/todos_cubit.dart';

class TodosPage extends StatelessWidget {
  const TodosPage({super.key});

  @override
  Widget build(BuildContext context) {
    return BlocProvider(
      create: (_) => getIt<TodosCubit>()..load(),
      child: const TodosView(),
    );
  }
}

class TodosView extends StatelessWidget {
  const TodosView({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Todos')),
      body: BlocBuilder<TodosCubit, TodosState>(
        builder: (context, state) {
          switch (state.status) {
            case TodosStatus.initial:
            case TodosStatus.loading:
              return const Center(child: CircularProgressIndicator());
            case TodosStatus.failure:
              return Center(child: Text(state.error ?? 'Error'));
            case TodosStatus.success:
              return ListView(
                children: [for (final todo in state.todos) ListTile(title: Text(todo.title))],
              );
          }
        },
      ),
      floatingActionButton: FloatingActionButton(
        onPressed: () => context.read<TodosCubit>().add('New todo'),
        child: const Icon(Icons.add),
      ),
    );
  }
}
