import { describe, expect, test } from "bun:test";
import { createCodeParser } from "../../src/context/code-parser.ts";
import { type LanguageSpec, languageForPath } from "../../src/context/languages.ts";
import type { ExtractedFile } from "../../src/context/types.ts";

const parser = createCodeParser();

async function extractAs(path: string, source: string): Promise<ExtractedFile> {
  const language = languageForPath(path) as LanguageSpec;
  return parser.extract(language, source);
}

const names = (file: ExtractedFile) => file.symbols.map((symbol) => symbol.qualifiedName);
const targets = (file: ExtractedFile, kind: string) =>
  file.edges.filter((edge) => edge.kind === kind).map((edge) => edge.targetName);

const TYPESCRIPT_SOURCE = `import { readFile } from "node:fs/promises";
import type { Thing } from './thing.ts';

export interface Shape { area(): number }
export type Id = string;
export enum Color { Red }

export class Greeter {
  greet(name: string): string {
    this.log(name);
    return format.pad(name);
  }
  private log(text: string): void {
    console.log(text);
  }
}

export const double = (value: number) => twice(value);

function twice(value: number) {
  return value * 2;
}

const lazy = await import("./lazy.ts");
const old = require("old-lib");
`;

describe("TypeScript", () => {
  test("extrai símbolos com métodos qualificados", async () => {
    const file = await extractAs("a.ts", TYPESCRIPT_SOURCE);
    expect(names(file)).toEqual([
      "Shape",
      "Id",
      "Color",
      "Greeter",
      "Greeter.greet",
      "Greeter.log",
      "double",
      "twice",
    ]);
    const greet = file.symbols.find((symbol) => symbol.qualifiedName === "Greeter.greet");
    expect(greet).toMatchObject({ kind: "method", startLine: 9, endLine: 12 });
  });

  test("chamadas usam o último segmento e partem do símbolo mais interno", async () => {
    const file = await extractAs("a.ts", TYPESCRIPT_SOURCE);
    const calls = file.edges.filter((edge) => edge.kind === "calls");
    expect(calls).toContainEqual({
      kind: "calls",
      fromQualifiedName: "Greeter.greet",
      targetName: "log",
      line: 10,
    });
    expect(calls).toContainEqual({
      kind: "calls",
      fromQualifiedName: "Greeter.greet",
      targetName: "pad",
      line: 11,
    });
    expect(calls).toContainEqual({
      kind: "calls",
      fromQualifiedName: "Greeter.log",
      targetName: "log",
      line: 14,
    });
    expect(calls).toContainEqual({
      kind: "calls",
      fromQualifiedName: "double",
      targetName: "twice",
      line: 18,
    });
  });

  test("imports vêm sem aspas, incluindo import dinâmico e require", async () => {
    const file = await extractAs("a.ts", TYPESCRIPT_SOURCE);
    expect(targets(file, "imports")).toEqual([
      "node:fs/promises",
      "./thing.ts",
      "./lazy.ts",
      "old-lib",
    ]);
  });

  test("chunks: símbolo de topo, janelas para imports e linhas 1-based", async () => {
    const file = await extractAs("a.ts", TYPESCRIPT_SOURCE);
    const greeter = file.chunks.find((chunk) => chunk.title === "Greeter");
    expect(greeter).toMatchObject({ kind: "symbol", startLine: 8, endLine: 16 });
    expect(greeter?.text.startsWith("export class Greeter")).toBe(true);
    expect(file.chunks[0]).toMatchObject({ kind: "window", startLine: 1, endLine: 2 });
  });

  test("classe grande vira um chunk por método mais o cabeçalho", async () => {
    const filler = Array.from({ length: 70 }, (_, i) => `    run${i}();`).join("\n");
    const source = `class Big {\n  field = 1;\n  one() {\n${filler}\n  }\n  two() {\n${filler}\n  }\n}\n`;
    const file = await extractAs("big.ts", source);
    const titles = file.chunks.map((chunk) => chunk.title);
    expect(titles).toEqual(["Big", "Big.one", "Big.two", "Big"]);
  });
});

describe("Python", () => {
  const source = `import os
from pkg.mod import helper
from . import sibling

@decorator
def top(x):
    return helper(x)

class Service:
    def run(self):
        self.step()
        os.path.join("a")

    def step(self):
        pass
`;

  test("símbolos, métodos qualificados, chamadas e imports", async () => {
    const file = await extractAs("a.py", source);
    expect(names(file)).toEqual(["top", "Service", "Service.run", "Service.step"]);
    expect(file.symbols[0]).toMatchObject({ kind: "function", startLine: 5, endLine: 7 });
    expect(targets(file, "imports")).toEqual(["os", "pkg.mod", "."]);
    const calls = file.edges.filter((edge) => edge.kind === "calls");
    expect(calls).toContainEqual({
      kind: "calls",
      fromQualifiedName: "top",
      targetName: "helper",
      line: 7,
    });
    expect(calls).toContainEqual({
      kind: "calls",
      fromQualifiedName: "Service.run",
      targetName: "step",
      line: 11,
    });
    expect(calls).toContainEqual({
      kind: "calls",
      fromQualifiedName: "Service.run",
      targetName: "join",
      line: 12,
    });
  });
});

describe("outras linguagens", () => {
  test("Go: função, método com receptor, struct e import", async () => {
    const source = `package main

import (
\t"fmt"
\tstrs "strings"
)

type Server struct{ port int }

type Handler interface{ Serve() }

func (s *Server) Start() {
\tfmt.Println("x")
\ts.listen()
}

func main() {
\tstrs.ToUpper("a")
}
`;
    const file = await extractAs("a.go", source);
    expect(names(file)).toEqual(["Server", "Handler", "Server.Start", "main"]);
    expect(targets(file, "imports")).toEqual(["fmt", "strings"]);
    expect(targets(file, "calls")).toEqual(["Println", "listen", "ToUpper"]);
  });

  test("Rust: impl com dono, struct, trait e use", async () => {
    const source = `use std::collections::HashMap;
use std::{fmt, io};

struct Counter { n: u32 }

impl Counter {
    fn bump(&mut self) { self.n += 1; helper(); }
}

impl<T> Wrapper<T> {
    fn inner(&self) {}
}

trait Speak { fn speak(&self); }

fn helper() { Vec::new(); }
`;
    const file = await extractAs("a.rs", source);
    expect(names(file)).toEqual([
      "Counter",
      "Counter.bump",
      "Wrapper.inner",
      "Speak",
      "Speak.speak",
      "helper",
    ]);
    expect(targets(file, "imports")).toEqual(["std::collections::HashMap", "std"]);
    expect(targets(file, "calls")).toEqual(["helper", "new"]);
  });

  test("Java: classe, método e construtor qualificados, chamadas e import", async () => {
    const source = `import java.util.List;

public class Repo {
  public Repo() {}
  public void save(String item) {
    this.validate(item);
    list.add(new Item());
  }
  private void validate(String item) {}
}
`;
    const file = await extractAs("Repo.java", source);
    expect(names(file)).toEqual(["Repo", "Repo.Repo", "Repo.save", "Repo.validate"]);
    expect(targets(file, "imports")).toEqual(["java.util.List"]);
    expect(targets(file, "calls")).toEqual(["validate", "add", "Item"]);
  });

  test("JavaScript e TSX têm consultas próprias válidas", async () => {
    const js = await extractAs("a.js", `class A { m() { go(); } }\nconst f = function () {};`);
    expect(names(js)).toEqual(["A", "A.m", "f"]);
    const tsx = await extractAs("a.tsx", `export function App() { return <div>{render()}</div>; }`);
    expect(names(tsx)).toEqual(["App"]);
    expect(targets(tsx, "calls")).toEqual(["render"]);
  });

  test("linguagem sem consultas é recusada com mensagem clara", async () => {
    const language = languageForPath("a.rb") as LanguageSpec;
    await expect(parser.extract(language, "puts 1")).rejects.toThrow("chunkByLines");
  });
});
