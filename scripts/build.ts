// Gera o executável único `dist/sime`.
// O Ink importa `react-devtools-core` só com DEV=true, mas o bundler do Bun resolve o import
// mesmo assim; trocamos o pacote (opcional e não instalado) por um módulo vazio.
const OUTFILE = "dist/sime";

const stubDevtools: Bun.BunPlugin = {
  name: "stub-react-devtools-core",
  setup(build) {
    build.onResolve({ filter: /^react-devtools-core$/ }, () => ({
      path: "react-devtools-core",
      namespace: "stub",
    }));
    build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: "export default { initialize() {}, connectToDevTools() {} };",
      loader: "js",
    }));
  },
};

const output = await Bun.build({
  entrypoints: ["src/main.ts"],
  compile: { outfile: OUTFILE },
  plugins: [stubDevtools],
});
if (!output.success) {
  for (const log of output.logs) console.error(log);
  process.exit(1);
}
console.log(`Executável gerado em ${OUTFILE}`);
