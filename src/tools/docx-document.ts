import {
  AlignmentType,
  Document,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { z } from "zod";

/** Blocos simples que o modelo consegue montar sem errar; o pacote docx gera o arquivo (ADR 0007). */

const MAX_TEXT_CHARS = 20_000;
const MAX_ITEMS = 500;

const TextSchema = z.string().max(MAX_TEXT_CHARS);

export const DocxBlockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("heading"),
    text: TextSchema.min(1),
    level: z.number().int().min(1).max(6).describe("Nível do título, de 1 a 6"),
  }),
  z.object({ type: z.literal("paragraph"), text: TextSchema }),
  z.object({
    type: z.literal("list"),
    items: z.array(TextSchema).min(1).max(MAX_ITEMS),
    ordered: z.boolean().optional().describe("true para lista numerada"),
  }),
  z.object({
    type: z.literal("table"),
    headers: z.array(TextSchema).min(1).max(50),
    rows: z.array(z.array(TextSchema).max(50)).max(MAX_ITEMS),
  }),
]);
export type DocxBlock = z.infer<typeof DocxBlockSchema>;

const ORDERED_REFERENCE = "sime-numerada";
const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
] as const;

/** Quebra de linha dentro do texto vira quebra no Word, não um parágrafo novo. */
function runs(text: string, bold = false): TextRun[] {
  return text
    .split("\n")
    .map((line, index) => new TextRun({ text: line, bold, break: index > 0 ? 1 : 0 }));
}

function cell(text: string, bold: boolean): TableCell {
  return new TableCell({ children: [new Paragraph({ children: runs(text, bold) })] });
}

function buildTable(headers: readonly string[], rows: readonly (readonly string[])[]): Table {
  const wide = rows.findIndex((row) => row.length > headers.length);
  if (wide !== -1) {
    throw new Error(
      `Tabela: a linha ${wide + 1} tem ${rows[wide]?.length} células e o cabeçalho tem ${headers.length}.`,
    );
  }
  const padded = rows.map((row) => [
    ...row,
    ...new Array<string>(headers.length - row.length).fill(""),
  ]);
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ tableHeader: true, children: headers.map((text) => cell(text, true)) }),
      ...padded.map((row) => new TableRow({ children: row.map((text) => cell(text, false)) })),
    ],
  });
}

function listItems(items: readonly string[], ordered: boolean, instance: number): Paragraph[] {
  return items.map((text) =>
    ordered
      ? new Paragraph({
          children: runs(text),
          numbering: { reference: ORDERED_REFERENCE, level: 0, instance },
        })
      : new Paragraph({ children: runs(text), bullet: { level: 0 } }),
  );
}

function renderBlocks(blocks: readonly DocxBlock[]): (Paragraph | Table)[] {
  let listCount = 0;
  return blocks.flatMap((block): (Paragraph | Table)[] => {
    if (block.type === "heading") {
      return [new Paragraph({ heading: HEADINGS[block.level - 1], children: runs(block.text) })];
    }
    if (block.type === "paragraph") return [new Paragraph({ children: runs(block.text) })];
    if (block.type === "table") return [buildTable(block.headers, block.rows), new Paragraph({})];
    listCount += 1;
    return listItems(block.items, block.ordered ?? false, listCount);
  });
}

/** Cada lista numerada recomeça do 1 (`instance` diferente por lista). */
export async function buildDocx(blocks: readonly DocxBlock[]): Promise<Uint8Array> {
  const document = new Document({
    creator: "sime",
    numbering: {
      config: [
        {
          reference: ORDERED_REFERENCE,
          levels: [
            { level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.START },
          ],
        },
      ],
    },
    sections: [{ children: renderBlocks(blocks) }],
  });
  return new Uint8Array(await Packer.toArrayBuffer(document));
}
