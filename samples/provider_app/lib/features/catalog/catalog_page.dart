import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../cart/cart_notifier.dart';
import 'catalog_notifier.dart';

class CatalogPage extends StatelessWidget {
  const CatalogPage({super.key});

  @override
  Widget build(BuildContext context) {
    final catalog = context.watch<CatalogNotifier>();
    final cart = context.watch<CartNotifier>();
    return Scaffold(
      appBar: AppBar(title: Text('Books (${cart.items.length})')),
      body: catalog.isLoading
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              children: [
                for (final b in catalog.books)
                  ListTile(title: Text(b.title), onTap: () => context.read<CartNotifier>().add(b)),
              ],
            ),
    );
  }
}
