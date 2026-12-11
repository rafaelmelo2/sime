import unittest

from inventory.models import Item
from inventory.report import summarize


class ReportTest(unittest.TestCase):
    def test_resumo(self):
        items = [
            Item(id="A", name="a", cost=2.0, quantity=3),
            Item(id="B", name="b", cost=1.5, quantity=2),
        ]
        self.assertEqual(summarize(items), {"units": 5, "value": 9.0})


if __name__ == "__main__":
    unittest.main()
