import 'package:dio/dio.dart';

import '../../../../core/error/exceptions.dart';
import '../models/todo_model.dart';

class TodoRemoteDataSource {
  TodoRemoteDataSource(this._dio);

  final Dio _dio;

  Future<List<TodoModel>> fetchTodos() async {
    final response = await _dio.get<List<dynamic>>('/todos');
    return response.data!.map((e) => TodoModel.fromJson(e as Map<String, dynamic>)).toList();
  }

  Future<TodoModel> createTodo(String title) async {
    try {
      final response = await _dio.post<Map<String, dynamic>>('/todos', data: {'title': title});
      return TodoModel.fromJson(response.data!);
    } on DioException catch (e) {
      throw ServerException(e.message ?? 'Request failed');
    }
  }

  Future<void> deleteTodo(int id) async {
    await _dio.delete<void>('/todos/$id');
  }
}
