import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:provider/provider.dart';

import 'core/services/api_client.dart';
import 'features/cart/cart_notifier.dart';
import 'features/catalog/catalog_notifier.dart';
import 'features/catalog/catalog_page.dart';
import 'features/catalog/catalog_service.dart';

void main() {
  final api = ApiClient(http.Client());
  runApp(
    MultiProvider(
      providers: [
        ChangeNotifierProvider(create: (_) => CartNotifier()),
        ChangeNotifierProvider(create: (_) => CatalogNotifier(CatalogService(api))..load()),
      ],
      child: const MaterialApp(home: CatalogPage()),
    ),
  );
}
