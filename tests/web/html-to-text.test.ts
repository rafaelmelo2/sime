import { expect, test } from "bun:test";
import { htmlToText } from "../../src/web/html-to-text.ts";

const PAGE = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>  Guia de   Instala&ccedil;&atilde;o &amp; Uso </title>
  <style>body { color: red }</style>
  <script>window.track("x")</script>
</head>
<body>
  <nav><a href="/">Início</a> <a href="/docs">Docs</a></nav>
  <!-- comentário que não deve aparecer -->
  <h1>Guia   rápido</h1>
  <p>Leia a <a href="https://exemplo.com/docs?a=1&amp;b=2">documentação</a> e o
     <a href="/interno">link relativo</a>. Veja <a href="javascript:alert(1)">isto</a>.</p>
  <h2>Passos</h2>
  <ul>
    <li>Baixar o <b>pacote</b></li>
    <li>Rodar&nbsp;o comando &lt;sime&gt;</li>
  </ul>
  <noscript>Ative o JavaScript</noscript>
  <svg><path d="M0 0"/></svg>
  <p>Linha um<br>Linha dois &#169; &#x41;</p>
  <footer>Todos os direitos reservados</footer>
</body>
</html>`;

test("extrai título e converte a página em texto legível", () => {
  const { title, text } = htmlToText(PAGE);
  expect(title).toBe("Guia de Instalação & Uso");
  expect(text).toContain("# Guia rápido");
  expect(text).toContain("## Passos");
  expect(text).toContain("- Baixar o pacote");
  expect(text).toContain("- Rodar o comando <sime>");
  expect(text).toContain("Linha um\nLinha dois © A");
});

test("remove script, style, noscript, svg, nav, footer e comentários", () => {
  const { text } = htmlToText(PAGE);
  for (const gone of [
    "track",
    "color: red",
    "Ative o JavaScript",
    "M0 0",
    "Início",
    "direitos",
    "comentário",
  ]) {
    expect(text).not.toContain(gone);
  }
});

test("link vira texto (url) só com http(s)", () => {
  const { text } = htmlToText(PAGE);
  expect(text).toContain("documentação (https://exemplo.com/docs?a=1&b=2)");
  expect(text).toContain("link relativo.");
  expect(text).not.toContain("/interno");
  expect(text).not.toContain("javascript:");
});

test("entidade que parece tag não vira tag, e HTML sem título dá título vazio", () => {
  const { title, text } = htmlToText("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
  expect(title).toBe("");
  expect(text).toBe("<script>alert(1)</script>");
});
