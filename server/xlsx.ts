import { inflateRawSync } from "node:zlib";

/**
 * Leitor mínimo de .xlsx, só com o que a importação usa: valores, datas, fórmulas e células mescladas.
 * O arquivo vem de fora, então tudo tem limite: tamanho descompactado, linhas, colunas e células mescladas.
 */
const MAX_FILES = 5_000;
const MAX_UNZIPPED = 60 * 1024 * 1024;
export const MAX_ROW = 5_000;
export const MAX_COL = 500;
const MAX_MERGED = 20_000;

const invalid = () => new Error("Arquivo .xlsx inválido ou protegido por senha.");

/* ---------- Zip ---------- */

class Zip {
  private files = new Map<string, { method: number; size: number; offset: number }>();
  private left = MAX_UNZIPPED;

  constructor(private buf: Buffer) {
    // O índice fica no fim do arquivo, antes de um comentário de até 64 KB.
    let end = buf.length - 22;
    const min = Math.max(0, end - 0xffff);
    while (end >= min && buf.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < min) throw invalid();
    const count = buf.readUInt16LE(end + 10);
    let p = buf.readUInt32LE(end + 16);
    if (count > MAX_FILES) throw new Error("Planilha grande demais para importar.");
    for (let i = 0; i < count; i++) {
      if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw invalid();
      const nameLen = buf.readUInt16LE(p + 28);
      const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
      this.files.set(name.replace(/^\//, ""), { method: buf.readUInt16LE(p + 10), size: buf.readUInt32LE(p + 20), offset: buf.readUInt32LE(p + 42) });
      p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
  }

  /** Conteúdo de um arquivo do pacote, ou null se não existe. */
  text(name: string): string | null {
    const f = this.files.get(name);
    if (!f) return null;
    const { buf } = this;
    if (f.offset + 30 > buf.length || buf.readUInt32LE(f.offset) !== 0x04034b50) throw invalid();
    const start = f.offset + 30 + buf.readUInt16LE(f.offset + 26) + buf.readUInt16LE(f.offset + 28);
    const raw = buf.subarray(start, start + f.size);
    let out: Buffer;
    if (f.method === 0) out = raw;
    else if (f.method === 8) {
      try {
        out = inflateRawSync(raw, { maxOutputLength: Math.max(1, this.left) });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw new Error("Planilha grande demais para importar.");
        throw invalid();
      }
    } else throw invalid();
    this.left -= out.length;
    if (this.left < 0) throw new Error("Planilha grande demais para importar.");
    return out.toString("utf8");
  }
}

/* ---------- XML ---------- */

type Attrs = Map<string, string>;
interface Handler {
  open?(name: string, attrs: Attrs): void;
  text?(value: string): void;
  close?(name: string): void;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.includes("&")
    ? s.replace(/&(?:#(\d{1,7})|#x([\da-fA-F]{1,6})|(amp|lt|gt|quot|apos));/g, (all, dec?: string, hex?: string, named?: string) => {
        if (named) return ENTITIES[named];
        const code = dec ? Number(dec) : parseInt(hex!, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      })
    : s;
const local = (name: string) => name.slice(name.indexOf(":") + 1);

/** Percorre o XML chamando o handler; nomes chegam sem o prefixo do namespace. Não resolve entidades externas. */
function parseXml(xml: string, h: Handler) {
  const tag = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    if (lt > i) h.text?.(decode(xml.slice(i, lt)));
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt);
      if (end < 0) throw invalid();
      h.text?.(xml.slice(lt + 9, end));
      i = end + 3;
      continue;
    }
    if (xml[lt + 1] === "?" || xml[lt + 1] === "!") {
      const mark = xml.startsWith("<!--", lt) ? "-->" : ">";
      const end = xml.indexOf(mark, lt);
      if (end < 0) throw invalid();
      i = end + mark.length;
      continue;
    }
    tag.lastIndex = lt;
    const m = tag.exec(xml);
    if (!m) throw invalid();
    const name = local(m[2]);
    if (m[1]) h.close?.(name);
    else {
      const attrs: Attrs = new Map();
      for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs.set(a[1], decode(a[2] ?? a[3]));
      h.open?.(name, attrs);
      if (m[4]) h.close?.(name);
    }
    i = tag.lastIndex;
  }
}

/* ---------- Planilha ---------- */

export type CellValue = string | number | boolean | Date | null;
export interface Cell {
  /** Valor digitado ou resultado salvo da fórmula. Número com formato de data vira Date. */
  value: CellValue;
  text: string;
  /** Fórmula sem o "=", ou "" se não houver. */
  formula: string;
}
const EMPTY: Cell = { value: null, text: "", formula: "" };

const colNumber = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
function colLetters(n: number): string {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
function parseRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Z]{1,3})(\d{1,7})$/.exec(ref);
  return m && { col: colNumber(m[1]), row: Number(m[2]) };
}

/** Fórmula compartilhada: o Excel guarda uma vez só; as demais células deslocam as referências relativas. */
function shiftFormula(formula: string, rows: number, cols: number): string {
  return formula.replace(/"[^"]*"|(?<![\w$.])(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![\w(.])/g, (all, absCol?: string, col?: string, absRow?: string, row?: string) => {
    if (!col || !row) return all;
    const c = absCol ? colNumber(col) : colNumber(col) + cols;
    const r = absRow ? Number(row) : Number(row) + rows;
    return c < 1 || r < 1 ? "#REF!" : `${absCol}${colLetters(c)}${absRow}${r}`;
  });
}

export class Sheet {
  rowCount = 0;
  private rows = new Map<number, Map<number, Cell>>();
  constructor(readonly name: string) {}

  cell(row: number, col: number): Cell {
    return this.rows.get(row)?.get(col) ?? EMPTY;
  }
  /** Células preenchidas de uma linha, da esquerda para a direita. */
  row(row: number): { col: number; cell: Cell }[] {
    return [...(this.rows.get(row) ?? [])].map(([col, cell]) => ({ col, cell })).sort((a, b) => a.col - b.col);
  }
  set(row: number, col: number, cell: Cell) {
    let r = this.rows.get(row);
    if (!r) this.rows.set(row, (r = new Map()));
    r.set(col, cell);
  }
}

const builtInDate = (id: number) => (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);
const isDateFormat = (code: string) => /[ymdhs]/i.test(code.replace(/\[[^\]]*\]|"[^"]*"|\\./g, "").replace(/General/gi, ""));

export class Workbook {
  private zip: Zip;
  private strings: string[] = [];
  /** Para cada estilo de célula, se o formato é de data. */
  private dateStyles: boolean[] = [];
  private date1904 = false;
  private sheets: { name: string; path: string }[] = [];

  constructor(buffer: Buffer) {
    this.zip = new Zip(buffer);
    const workbook = this.zip.text("xl/workbook.xml");
    const rels = this.zip.text("xl/_rels/workbook.xml.rels");
    if (!workbook || !rels) throw invalid();

    const targets = new Map<string, string>();
    parseXml(rels, {
      open: (name, a) => {
        const target = a.get("Target");
        if (name === "Relationship" && target && a.get("Type")?.endsWith("/worksheet")) targets.set(a.get("Id") ?? "", target.startsWith("/") ? target.slice(1) : `xl/${target}`);
      },
    });
    parseXml(workbook, {
      open: (name, a) => {
        if (name === "workbookPr") this.date1904 = ["1", "true"].includes(a.get("date1904") ?? "");
        if (name !== "sheet") return;
        const id = [...a].find(([k]) => k.includes(":") && local(k) === "id")?.[1];
        const path = id && targets.get(id);
        if (path) this.sheets.push({ name: a.get("name") ?? "", path });
      },
    });
    this.readStrings();
    this.readStyles();
  }

  get sheetNames() {
    return this.sheets.map((s) => s.name);
  }

  private readStrings() {
    let current = "";
    let inText = false;
    let phonetic = false;
    parseXml(this.zip.text("xl/sharedStrings.xml") ?? "", {
      open: (name) => {
        if (name === "si") current = "";
        else if (name === "t") inText = true;
        else if (name === "rPh") phonetic = true;
      },
      text: (t) => {
        if (inText && !phonetic) current += t;
      },
      close: (name) => {
        if (name === "si") this.strings.push(current);
        else if (name === "t") inText = false;
        else if (name === "rPh") phonetic = false;
      },
    });
  }

  private readStyles() {
    const formats = new Map<number, string>();
    let inCellXfs = false;
    parseXml(this.zip.text("xl/styles.xml") ?? "", {
      open: (name, a) => {
        if (name === "numFmt") formats.set(Number(a.get("numFmtId")), a.get("formatCode") ?? "");
        else if (name === "cellXfs") inCellXfs = true;
        else if (name === "xf" && inCellXfs) {
          const id = Number(a.get("numFmtId") ?? 0);
          const custom = formats.get(id);
          this.dateStyles.push(custom === undefined ? builtInDate(id) : isDateFormat(custom));
        }
      },
      close: (name) => {
        if (name === "cellXfs") inCellXfs = false;
      },
    });
  }

  sheet(name: string): Sheet | null {
    const info = this.sheets.find((s) => s.name === name);
    const xml = info && this.zip.text(info.path);
    if (!xml) return null;

    const sheet = new Sheet(name);
    const shared = new Map<string, { formula: string; row: number; col: number }>();
    const merges: string[] = [];
    let row = 0;
    let col = 0;
    let type = "";
    let style = 0;
    let raw: string | null = null;
    let formula = "";
    let formulaAttrs: Attrs | null = null;
    let target: "v" | "f" | "is" | null = null;
    let phonetic = false;

    const valueOf = (): CellValue => {
      if (raw === null) return null;
      if (type === "s") return this.strings[Number(raw)] ?? "";
      if (type === "str" || type === "inlineStr" || type === "e") return raw;
      if (type === "b") return raw.trim() === "1";
      if (type === "d") {
        const d = new Date(/Z|[+-]\d\d:\d\d$/.test(raw) || !raw.includes("T") ? raw : `${raw}Z`);
        return Number.isNaN(d.getTime()) ? raw : d;
      }
      const n = raw.trim() === "" ? NaN : Number(raw);
      if (!Number.isFinite(n)) return null;
      if (!this.dateStyles[style]) return n;
      const date = new Date(Math.round((n - 25569 + (this.date1904 ? 1462 : 0)) * 86_400_000));
      return Number.isNaN(date.getTime()) ? n : date;
    };

    const finish = () => {
      if (!(row >= 1 && row <= MAX_ROW && col >= 1 && col <= MAX_COL)) return;
      let f = formula.replace(/^=/, "");
      const si = formulaAttrs?.get("t") === "shared" ? formulaAttrs.get("si") : undefined;
      if (si !== undefined) {
        const master = shared.get(si);
        if (f) shared.set(si, { formula: f, row, col });
        else if (master) f = shiftFormula(master.formula, row - master.row, col - master.col);
      }
      const value = valueOf();
      if (value === null && !f) return;
      sheet.set(row, col, { value, text: value === null ? "" : String(value), formula: f });
    };

    parseXml(xml, {
      open: (tag, a) => {
        if (tag === "row") {
          row = a.has("r") ? Number(a.get("r")) : row + 1;
          col = 0;
          if (row >= 1 && row <= MAX_ROW) sheet.rowCount = Math.max(sheet.rowCount, row);
        } else if (tag === "c") {
          const ref = parseRef(a.get("r") ?? "");
          col = ref ? ref.col : col + 1;
          type = a.get("t") ?? "n";
          style = Number(a.get("s") ?? 0);
          raw = null;
          formula = "";
          formulaAttrs = null;
        } else if (tag === "v") {
          target = "v";
          raw = "";
        } else if (tag === "f") {
          target = "f";
          formulaAttrs = a;
        } else if (tag === "is") {
          raw = "";
        } else if (tag === "t") target = "is";
        else if (tag === "rPh") phonetic = true;
        else if (tag === "mergeCell") merges.push(a.get("ref") ?? "");
      },
      text: (t) => {
        if (target === "f") formula += t;
        else if (target && !phonetic) raw = (raw ?? "") + t;
      },
      close: (tag) => {
        if (tag === "c") finish();
        else if (tag === "v" || tag === "f" || tag === "t") target = null;
        else if (tag === "rPh") phonetic = false;
      },
    });

    // Células mescladas: todas mostram o conteúdo da primeira.
    let left = MAX_MERGED;
    for (const ref of merges) {
      const [from, to] = ref.split(":").map(parseRef);
      if (!from || !to) continue;
      const master = sheet.cell(from.row, from.col);
      if (master === EMPTY) continue;
      for (let r = from.row; r <= Math.min(to.row, MAX_ROW); r++)
        for (let c = from.col; c <= Math.min(to.col, MAX_COL); c++) {
          if (--left < 0) return sheet;
          sheet.set(r, c, master);
        }
    }
    return sheet;
  }
}
