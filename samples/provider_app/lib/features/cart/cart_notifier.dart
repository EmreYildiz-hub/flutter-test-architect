import 'package:flutter/foundation.dart';

import '../catalog/book.dart';

class CartNotifier with ChangeNotifier {
  final List<Book> _items = [];

  List<Book> get items => List.unmodifiable(_items);

  double get total => _items.fold(0, (sum, b) => sum + b.price);

  void add(Book book) {
    _items.add(book);
    notifyListeners();
  }

  void clear() {
    _items.clear();
    notifyListeners();
  }
}
