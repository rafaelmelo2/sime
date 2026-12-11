export type Product = Readonly<{ sku: string; name: string; price: number; category: string }>;

export const PRODUCTS: readonly Product[] = [
  { sku: "MRT-01", name: "Martelo", price: 39.9, category: "Ferramentas" },
  { sku: "CHV-02", name: "Chave de fenda", price: 14.5, category: "Ferramentas" },
  { sku: "TNT-03", name: "Tinta branca 3,6 L", price: 89, category: "Pintura" },
  { sku: "PNC-04", name: "Pincel largo", price: 12, category: "Pintura" },
];

export function findProduct(sku: string): Product | undefined {
  return PRODUCTS.find((product) => product.sku === sku);
}
