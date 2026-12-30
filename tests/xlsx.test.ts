import { describe, expect, it } from "vitest";
import { MAX_ROW, Workbook } from "../server/xlsx";
import { makeXlsxFromXml, makeZip } from "./makeXlsx";

const read = (body: string) => new Workbook(Buffer.from(makeXlsxFromXml("Plan & 1".replace("&", "&amp;"), `<x:worksheet><x:sheetData>${body}</x:sheetData></x:worksheet>`))).sheet("Plan & 1")!;

describe("leitor de .xlsx", () => {
  it("lê textos, números, datas e fórmulas compartilhadas", () => {
    const s = read(
      `<row r="1"><c r="A1" t="inlineStr"><is><r><t>Cart&#227;o </t></r><r><t>&lt;Itaú&gt;</t></r><rPh><t>x</t></rPh></is></c><c r="B1" s="1"><v>46327</v></c><c r="C1" s="2"><v>7</v></c></row>` +
        `<row r="2"><c r="B2"><f t="shared" ref="B2:D2" si="0">$A2+B$1+A1*(1+0.5%)</f><v>1</v></c><c r="C2"><f t="shared" si="0"/><v>2</v></c></row>`,
    );
    expect(s.cell(1, 1).text).toBe("Cartão <Itaú>");
    expect((s.cell(1, 2).value as Date).toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(s.cell(1, 3).value).toBe(7);
    expect(s.cell(2, 3)).toEqual({ value: 2, text: "2", formula: "$A2+C$1+B1*(1+0.5%)" });
    expect(s.rowCount).toBe(2);
  });

  it("ignora linhas e colunas absurdas em vez de travar", () => {
    const s = read(`<row r="1"><c r="A1"><v>1</v></c><c r="ZZZ1"><v>1</v></c></row><row r="900000000"><c r="A9000000"><v>1</v></c></row>`);
    expect(s.rowCount).toBe(1);
    expect(s.row(1)).toHaveLength(1);
    expect(s.cell(MAX_ROW + 1, 1).value).toBeNull();
  });

  it("recusa arquivo inválido e arquivo que cresce demais ao descompactar", () => {
    expect(() => new Workbook(Buffer.from("isto não é uma planilha"))).toThrow(/inválido/);
    const bomb = makeZip({ "xl/workbook.xml": Buffer.alloc(70 * 1024 * 1024, 32) });
    expect(() => new Workbook(Buffer.from(bomb))).toThrow(/grande demais/);
  });
});
