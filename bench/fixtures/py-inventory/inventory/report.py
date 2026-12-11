from .models import Item


def summarize(items: list[Item]) -> dict[str, float]:
    """Totais do estoque: unidades e valor de custo."""
    units = sum(item.quantity for item in items)
    value = round(sum(item.cost * item.quantity for item in items), 2)
    return {"units": units, "value": value}
