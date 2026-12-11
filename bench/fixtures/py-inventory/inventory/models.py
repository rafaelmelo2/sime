from dataclasses import dataclass


@dataclass(frozen=True)
class BaseRecord:
    """Base de tudo que é gravado: tem um identificador."""

    id: str


@dataclass(frozen=True)
class Item(BaseRecord):
    name: str
    cost: float
    quantity: int


@dataclass(frozen=True)
class StockMovement(BaseRecord):
    """Entrada ("in") ou saída ("out") de unidades de um item."""

    item_id: str
    kind: str
    qty: int
