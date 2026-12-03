import 'package:flutter/foundation.dart';

import 'book.dart';
import 'catalog_service.dart';

class CatalogNotifier extends ChangeNotifier {
  CatalogNotifier(this._service);

  final CatalogService _service;

  List<Book> books = [];
  bool isLoading = false;
  String? error;

  Future<void> load() async {
    isLoading = true;
    notifyListeners();
    try {
      books = await _service.fetchBooks();
      error = null;
    } catch (e) {
      error = e.toString();
    } finally {
      isLoading = false;
      notifyListeners();
    }
  }
}
