import unittest

from inventory.pricing import margin_of, sale_price


class PricingTest(unittest.TestCase):
    def test_preco_de_venda(self):
        self.assertEqual(sale_price(100), 115.0)

    def test_margem(self):
        self.assertEqual(margin_of(40), 6.0)


if __name__ == "__main__":
    unittest.main()
