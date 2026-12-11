def sale_price(cost: float) -> float:
    """Preço de venda: custo mais a margem."""
    return round(cost * (1 + 0.15), 2)


def margin_of(cost: float) -> float:
    """Quanto da venda é margem, em reais."""
    return round(cost * 0.15, 2)
