export type Region = "Norte" | "Nordeste" | "Sul" | "Sudeste" | "Centro-Oeste";

/** Pedidos com subtotal a partir deste valor não pagam frete. */
export const FREE_SHIPPING_THRESHOLD = 150;

const REGION_RATES: Readonly<Record<Region, number>> = {
  Norte: 32,
  Nordeste: 28,
  Sul: 18,
  Sudeste: 15,
  "Centro-Oeste": 24,
};

export function shippingFor(subtotal: number, region: Region): number {
  if (subtotal >= FREE_SHIPPING_THRESHOLD) return 0;
  return REGION_RATES[region];
}
