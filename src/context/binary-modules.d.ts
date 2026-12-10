/** Biblioteca nativa embutida no executável (`with { type: "file" }`); o valor é o caminho. */
declare module "*.so" {
  const path: string;
  export default path;
}
