import { expect, test } from "bun:test";
import { REDACTED, redactSecrets } from "../../src/events/redact.ts";

test("mascara padrões de chave em strings e campos nomeados", () => {
  const event = {
    type: "tool.called",
    input: {
      apiKey: "abc",
      token: "t",
      note: "use sk-ant-api03-abcdefghij e ghp_abcdefghijklmnopqrstuv",
      h: "Bearer abcdefghijkl.x",
      ok: "path.txt",
      n: 3,
    },
  };
  expect(redactSecrets(event)).toEqual({
    type: "tool.called",
    input: {
      apiKey: REDACTED,
      token: REDACTED,
      note: `use ${REDACTED} e ${REDACTED}`,
      h: REDACTED,
      ok: "path.txt",
      n: 3,
    },
  });
});

test("não altera o original", () => {
  const original = { password: "x" };
  redactSecrets(original);
  expect(original.password).toBe("x");
});
