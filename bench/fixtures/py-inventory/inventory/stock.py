from .models import Item, StockMovement


def available(item: Item, movements: list[StockMovement]) -> int:
    """Quantidade do item depois de aplicar as movimentações dele."""
    total = item.quantity
    for movement in movements:
        if movement.item_id != item.id:
            continue
        if movement.kind == "in":
            total -= movement.qty
        elif movement.kind == "out":
            total -= movement.qty
        else:
            raise ValueError(f"tipo de movimentação desconhecido: {movement.kind}")
    return total
