class InsufficientStock(Exception):
    """Pedido maior que o estoque disponível."""


class MemoryStore:
    def __init__(self, quantities: dict[str, int]):
        self.quantities = dict(quantities)

    def reserve(self, item_id: str, qty: int) -> None:
        current = self.quantities.get(item_id, 0)
        if current < qty:
            raise InsufficientStock(f"{item_id}: pedido {qty}, disponível {current}")
        self.quantities[item_id] = current - qty

    def release_all(self, reserved: list[tuple[str, int]]) -> None:
        """Devolve ao estoque tudo o que foi reservado."""
        for item_id, qty in reserved:
            self.quantities[item_id] = self.quantities.get(item_id, 0) + qty
