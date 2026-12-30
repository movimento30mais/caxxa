import { deflateRawSync } from "node:zlib";

/** Gera .xlsx mínimos para os testes. */
export type TestCell = string | number | Date | null | { formula: string; result?: number };

/** Pacote zip com os arquivos informados (o CRC não é conferido na leitura). */
export function makeZip(files: Record<string, string | Buffer>): ArrayBuffer {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(content);
    const n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(n.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(content.length, 24);
    entry.writeUInt16LE(n.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(head, n, data);
    index.push(entry, n);
    offset += head.length + n.length + data.length;
  }
  const dir = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(index.length / 2, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end])).buffer;
}

export function makeXlsxFromXml(sheetName: string, sheetXml: string): ArrayBuffer {
  return makeZip({
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns:r="r"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="http://x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[$-416]mmm/yy"/><numFmt numFmtId="171" formatCode="&quot;dia&quot; #,##0"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="171"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": sheetXml,
  });
}

export function makeXlsx(sheetName: string, rows: TestCell[][]): ArrayBuffer {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const cell = (v: TestCell, r: number, c: number) => {
    const ref = `r="${String.fromCharCode(65 + c)}${r + 1}"`;
    if (v === null || v === "") return "";
    if (typeof v === "string") return `<c ${ref} t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
    if (typeof v === "number") return `<c ${ref}><v>${v}</v></c>`;
    if (v instanceof Date) return `<c ${ref} s="1"><v>${v.getTime() / 86_400_000 + 25569}</v></c>`;
    return `<c ${ref}><f>${esc(v.formula)}</f>${v.result === undefined ? "" : `<v>${v.result}</v>`}</c>`;
  };
  const body = rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join("")}</row>`).join("");
  return makeXlsxFromXml(sheetName, `<worksheet><sheetData>${body}</sheetData></worksheet>`);
}
