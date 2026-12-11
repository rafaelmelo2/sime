import unittest

from inventory.models import Item
from inventory.report import low_stock


class BenchLowStockTest(unittest.TestCase):
    def test_abaixo_do_limite_em_ordem(self):
        items = [
            Item(id="C3", name="c", cost=1.0, quantity=2),
            Item(id="A1", name="a", cost=1.0, quantity=9),
            Item(id="B2", name="b", cost=1.0, quantity=10),
        ]
        self.assertEqual(low_stock(items, 10), ["A1", "C3"])

    def test_vazio(self):
        self.assertEqual(low_stock([], 5), [])


if __name__ == "__main__":
    unittest.main()
