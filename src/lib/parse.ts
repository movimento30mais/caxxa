/** Aceita "1.234,56", "-2000" ou expressões simples como na planilha ("=-2337,5-780", "-400*4"). */
export function parseAmount(raw: string): number | null {
  let s = raw.trim().replace(/^=/, "").replace(/\s/g, "");
  if (!s) return 0;
  if (s.includes(",")) s = s.replace(/\.(?=\d{3}(\D|$))/g, "").replace(/,/g, ".");
  // "1.500" ou "90.000" sozinho é milhar, não decimal ("0.005" e fórmulas continuam como estão).
  else if (/^[+-]?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  // Só dígitos e operadores chegam ao avaliador.
  if (!/^[\d+\-*/().]+$/.test(s)) return null;
  try {
    const v = Function(`"use strict";return (${s})`)() as unknown;
    return typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  } catch {
    return null;
  }
}
