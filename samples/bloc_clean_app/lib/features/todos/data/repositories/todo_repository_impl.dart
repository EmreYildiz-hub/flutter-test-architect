import '../../domain/entities/todo.dart';
import '../../domain/repositories/todo_repository.dart';
import '../datasources/todo_remote_data_source.dart';

class TodoRepositoryImpl implements TodoRepository {
  TodoRepositoryImpl(this._remote);

  final TodoRemoteDataSource _remote;

  @override
  Future<List<Todo>> getTodos() async {
    final models = await _remote.fetchTodos();
    return models.map((m) => m.toEntity()).toList();
  }

  @override
  Future<Todo> addTodo(String title) async {
    final model = await _remote.createTodo(title);
    return model.toEntity();
  }

  @override
  Future<void> deleteTodo(int id) => _remote.deleteTodo(id);
}
