import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:http/http.dart' as http;

import '../repositories/product_repository.dart';

final httpClientProvider = Provider<http.Client>((ref) => http.Client());

final productRepositoryProvider = Provider<ProductRepository>(
  (ref) => ProductRepository(ref.watch(httpClientProvider)),
);
