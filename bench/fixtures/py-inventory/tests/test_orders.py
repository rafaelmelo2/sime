import unittest

from inventory.orders import process_order
from inventory.storage import InsufficientStock, MemoryStore


class OrdersTest(unittest.TestCase):
    def test_reserva_tudo(self):
        store = MemoryStore({"A": 5, "B": 2})
        process_order(store, [("A", 2), ("B", 2)])
        self.assertEqual(store.quantities, {"A": 3, "B": 0})

    def test_falha_desfaz(self):
        store = MemoryStore({"A": 5, "B": 1})
        with self.assertRaises(InsufficientStock):
            process_order(store, [("A", 2), ("B", 2)])
        self.assertEqual(store.quantities, {"A": 5, "B": 1})


if __name__ == "__main__":
    unittest.main()
