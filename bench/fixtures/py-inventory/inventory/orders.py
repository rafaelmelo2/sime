from .storage import InsufficientStock, MemoryStore


def process_order(store: MemoryStore, lines: list[tuple[str, int]]) -> None:
    """Reserva cada linha do pedido; se uma falhar, desfaz as anteriores e repassa o erro."""
    reserved: list[tuple[str, int]] = []
    try:
        for item_id, qty in lines:
            store.reserve(item_id, qty)
            reserved.append((item_id, qty))
    except InsufficientStock:
        store.release_all(reserved)
        raise
