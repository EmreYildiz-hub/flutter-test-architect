import '../../core/services/api_client.dart';
import 'book.dart';

class CatalogService {
  CatalogService(this._api);

  final ApiClient _api;

  Future<List<Book>> fetchBooks() async {
    final data = await _api.getJson('/books') as List<dynamic>;
    return data.map((e) => Book.fromJson(e as Map<String, dynamic>)).toList();
  }

  Future<Book> fetchBook(String isbn) async {
    final data = await _api.getJson('/books/$isbn') as Map<String, dynamic>;
    return Book.fromJson(data);
  }
}
