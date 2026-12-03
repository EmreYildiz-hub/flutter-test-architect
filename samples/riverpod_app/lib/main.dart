import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'screens/cart_screen.dart';
import 'screens/products_screen.dart';

void main() => runApp(const ProviderScope(child: ShopApp()));

class ShopApp extends StatelessWidget {
  const ShopApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Shop',
      routes: {
        '/': (_) => const ProductsScreen(),
        '/cart': (_) => const CartScreen(),
      },
    );
  }
}
