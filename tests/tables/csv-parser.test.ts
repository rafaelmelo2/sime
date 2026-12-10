import { expect, test } from "bun:test";
import {
  inferColumnType,
  parseBoolean,
  parseDate,
  parseNumber,
} from "../../src/tables/column-types.ts";
import { detectDelimiter, parseCsv } from "../../src/tables/csv-parser.ts";
import { buildTable } from "../../src/tables/table.ts";

test("aspas, aspas dobradas e quebra de linha dentro de aspas", () => {
  const text = 'nome,obs\n"Silva, João","disse ""oi"""\nAna,"linha 1\nlinha 2"\n';
  expect(parseCsv(text)).toEqual([
    ["nome", "obs"],
    ["Silva, João", 'disse "oi"'],
    ["Ana", "linha 1\nlinha 2"],
  ]);
});

test("BOM, CRLF, linha em branco e última linha sem quebra", () => {
  expect(parseCsv("﻿a,b\r\n1,2\r\n\r\n3,4")).toEqual([
    ["a", "b"],
    ["1", "2"],
    ["3", "4"],
  ]);
});

test("detecta separador ponto e vírgula, tab e vírgula", () => {
  expect(detectDelimiter("produto;preço\nA;1,5")).toBe(";");
  expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
  expect(detectDelimiter("a,b\n1,2")).toBe(",");
  expect(detectDelimiter('"a;b;c",d\n1,2')).toBe(",");
  expect(detectDelimiter("coluna única\nx")).toBe(",");
});

test("CSV brasileiro: ; como separador e vírgula decimal ficam intactos na célula", () => {
  expect(parseCsv("item;valor\nCafé;1.234,56")).toEqual([
    ["item", "valor"],
    ["Café", "1.234,56"],
  ]);
});

test("aspas sem fechar dão erro claro", () => {
  expect(() => parseCsv('a,b\n"x,y')).toThrow("aspas não fechadas");
});

test("números pt-BR e en-US, e o que não é número", () => {
  expect(parseNumber("1.234,56")).toBe(1234.56);
  expect(parseNumber("1,234.56")).toBe(1234.56);
  expect(parseNumber("1.234.567")).toBe(1234567);
  expect(parseNumber("12,5")).toBe(12.5);
  expect(parseNumber("-3")).toBe(-3);
  expect(parseNumber("0,5")).toBe(0.5);
  for (const text of ["", "abc", "1,2,3", "12a", "00123", "1.23,4.5"]) {
    expect(parseNumber(text)).toBeUndefined();
  }
});

test("datas ISO e dd/mm/aaaa, e data impossível", () => {
  expect(parseDate("2024-03-15")).toBe(Date.UTC(2024, 2, 15));
  expect(parseDate("15/03/2024")).toBe(Date.UTC(2024, 2, 15));
  expect(parseDate("2024-03-15T10:00:00Z")).toBe(Date.UTC(2024, 2, 15));
  expect(parseDate("31/02/2024")).toBeUndefined();
  expect(parseDate("2024/03/15")).toBeUndefined();
  expect(parseBoolean("Sim")).toBe(true);
  expect(parseBoolean("não")).toBe(false);
  expect(parseBoolean("talvez")).toBeUndefined();
});

test("tipo da coluna ignora vazios; mistura vira texto; CEP com zero à esquerda é texto", () => {
  expect(inferColumnType(["1", "", "2,5"])).toBe("number");
  expect(inferColumnType(["01/02/2024", "2024-02-03"])).toBe("date");
  expect(inferColumnType(["sim", "não"])).toBe("boolean");
  expect(inferColumnType(["1", "abc"])).toBe("text");
  expect(inferColumnType(["01310100", "04567000"])).toBe("text");
  expect(inferColumnType(["", " "])).toBe("text");
});

test("cabeçalho vazio ou repetido ganha nome único e registro largo demais falha", () => {
  expect(buildTable("a,a,\n1,2,3").headers).toEqual(["a", "a_2", "coluna_3"]);
  expect(buildTable("a,b\n1").rows).toEqual([["1", ""]]);
  expect(() => buildTable("a,b\n1,2,3")).toThrow("registro 2");
  expect(() => buildTable("")).toThrow("CSV vazio");
});
