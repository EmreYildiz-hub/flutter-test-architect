import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../providers/cart_notifier.dart';

class CartScreen extends ConsumerWidget {
  const CartScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final items = ref.watch(cartProvider);
    final total = ref.watch(cartTotalProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Cart')),
      body: Column(
        children: [
          Expanded(
            child: ListView(
              children: [for (final i in items) ListTile(title: Text(i.product.name), trailing: Text('x${i.quantity}'))],
            ),
          ),
          Text('Total: ${total.toStringAsFixed(2)}'),
        ],
      ),
    );
  }
}
