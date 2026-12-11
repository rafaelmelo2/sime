import unittest

from inventory.models import Item, StockMovement
from inventory.stock import available


class AvailableTest(unittest.TestCase):
    def setUp(self):
        self.item = Item(id="A1", name="Parafuso", cost=0.5, quantity=10)

    def test_entrada_soma(self):
        moves = [StockMovement(id="m1", item_id="A1", kind="in", qty=5)]
        self.assertEqual(available(self.item, moves), 15)

    def test_saida_subtrai(self):
        moves = [StockMovement(id="m1", item_id="A1", kind="out", qty=3)]
        self.assertEqual(available(self.item, moves), 7)

    def test_ignora_outros_itens(self):
        moves = [StockMovement(id="m1", item_id="B2", kind="in", qty=5)]
        self.assertEqual(available(self.item, moves), 10)


if __name__ == "__main__":
    unittest.main()
