import { describe, expect, test } from "bun:test";
import {
  FOLLOW_END,
  resolveTop,
  rowsBelow,
  scrollBy,
  scrollToStart,
} from "../../../src/cli/layout/viewport.ts";

describe("rolagem da conversa", () => {
  test("no fim, conteúdo novo desce a tela sozinho", () => {
    expect(resolveTop(FOLLOW_END, 100, 20)).toBe(80);
    expect(resolveTop(FOLLOW_END, 130, 20)).toBe(110);
    expect(resolveTop(FOLLOW_END, 5, 20)).toBe(0);
  });

  test("rolou para cima: conteúdo novo não mexe no que está sendo lido", () => {
    const up = scrollBy(FOLLOW_END, -30, 100, 20);
    expect(up).toEqual({ top: 50, follow: false });
    expect(resolveTop(up, 150, 20)).toBe(50);
    expect(rowsBelow(up, 150, 20)).toBe(80);
  });

  test("voltar até o fim religa o acompanhar; limites são respeitados", () => {
    const up = scrollBy(FOLLOW_END, -10, 100, 20);
    expect(scrollBy(up, 50, 100, 20)).toEqual({ top: 80, follow: true });
    expect(scrollBy(up, -500, 100, 20)).toEqual({ top: 0, follow: false });
    expect(scrollToStart(100, 20)).toEqual({ top: 0, follow: false });
    expect(scrollToStart(10, 20).follow).toBe(true);
  });
});
