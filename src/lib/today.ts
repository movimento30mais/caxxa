import type { BillAlert } from "./analytics";
import { billAlerts } from "./analytics";
import { billsForMonth, unpayBill } from "./bills";
import { companyEnabled, type CompanyMonth } from "./company";
import { balanceOf, receivablesForMonth, removeMovements, spentByLine, suggestedTransfer, unreceive, type Receivable } from "./ledger";
import type { AppState, FlowLine, MonthKey } from "./types";

const round = (v: number) => Math.round(v * 100) / 100;

export interface Variable {
  line: FlowLine;
  /** Orçamento do mês (positivo). */
  planned: number;
  spent: number;
  /** Ainda previsto (orçamento − gasto, mínimo 0). */
  left: number;
}

export interface TodayView {
  month: MonthKey;
  pessoal: number | null;
  pj: number | null;
  /** Contas pessoais e avulsas em aberto no mês. */
  aPagar: BillAlert[];
  /** Despesas da empresa em aberto no mês. */
  aPagarPJ: BillAlert[];
  /** Despesas do fluxo que não são contas (Mercado, Lazer...): orçamento e quanto já foi gasto. */
  variaveis: Variable[];
  aReceber: Receivable[];
  aReceberPJ: Receivable[];
  recebidos: Receivable[];
  transferencia: { amount: number; planned: number; done: number };
  /** Totais do resto do mês, na conta pessoal. */
  totalPagar: number;
  totalReceber: number;
  /** Saldo previsto na conta pessoal no fim do mês. */
  previsto: number | null;
  /** Mantido na conta antes de sugerir aplicar. */
  manter: number;
  /** Pode aplicar agora sem faltar para as contas do mês (sem contar com o que ainda vai entrar). */
  aplicarAgora: number;
  /** Vai faltar no fim do mês: resgatar do investimento. */
  resgatar: number;
  /** Falta agora para pagar as contas antes de entrar dinheiro. */
  faltaAgora: number;
}

/** Tudo o que a tela Hoje mostra: saldos agora, o que falta pagar e receber no mês e o saldo previsto no fim dele. */
export function todayView(state: AppState, month: MonthKey, company: CompanyMonth[], now = new Date()): TodayView {
  const { visible, hidden } = billsForMonth(state, month, company);
  const alerts = billAlerts(visible, now, month).filter((a) => a.status !== "paga");
  const aPagar = alerts.filter((a) => a.bill.source !== "empresa");
  const aPagarPJ = alerts.filter((a) => a.bill.source === "empresa");

  const spent = spentByLine(state, month);
  const variaveis: Variable[] = hidden
    .filter((b) => b.source === "pessoal" && b.lineId)
    .map((b) => {
      const line = state.lines.find((l) => l.id === b.lineId)!;
      const s = spent[line.id] ?? 0;
      return { line, planned: b.amount, spent: s, left: Math.max(0, round(b.amount - s)) };
    });

  const recs = receivablesForMonth(state, month, company);
  const aReceber = recs.filter((r) => !r.received && r.account === "pessoal");
  const aReceberPJ = recs.filter((r) => !r.received && r.account === "pj");
  const transferencia = suggestedTransfer(state, month, company);
  const aindaTransferir = companyEnabled(state.company) ? Math.max(0, transferencia.planned - transferencia.done) : 0;

  const pessoal = balanceOf(state, "pessoal").value;
  const pj = companyEnabled(state.company) ? balanceOf(state, "pj").value : null;
  const totalPagar = round(aPagar.reduce((a, x) => a + x.bill.amount, 0) + variaveis.reduce((a, v) => a + v.left, 0));
  const totalReceber = round(aReceber.reduce((a, r) => a + r.amount, 0) + aindaTransferir);
  const manter = state.settings.keepInAccount ?? 0;
  const previsto = pessoal === null ? null : round(pessoal - totalPagar + totalReceber);

  let aplicarAgora = 0;
  let resgatar = 0;
  let faltaAgora = 0;
  if (pessoal !== null && previsto !== null) {
    const semReceber = pessoal - totalPagar;
    if (previsto < manter) resgatar = round(manter - previsto);
    else aplicarAgora = Math.max(0, round(Math.min(semReceber, previsto) - manter));
    if (semReceber < 0) faltaAgora = round(-semReceber);
  }

  return {
    month,
    pessoal,
    pj,
    aPagar,
    aPagarPJ,
    variaveis,
    aReceber,
    aReceberPJ,
    recebidos: recs.filter((r) => r.received),
    transferencia,
    totalPagar,
    totalReceber,
    previsto,
    manter,
    aplicarAgora,
    resgatar,
    faltaAgora,
  };
}

/** Desfaz um movimento e o que ele gerou (conta paga volta a pendente, receita volta a receber...). */
export function undoMovement(state: AppState, id: string): AppState {
  const m = (state.movements ?? []).find((x) => x.id === id);
  if (!m) return state;
  const ref = m.ref ?? "";
  if (ref.startsWith("bill:")) {
    // O id da conta pode ter ":" (ex.: "line:<id>"): o mês é sempre o último pedaço.
    const parts = ref.split(":");
    const month = parts.pop()!;
    const billId = parts.slice(1).join(":");
    const all = billsForMonth(state, month);
    const bill = [...all.visible, ...all.hidden].find((b) => b.id === billId);
    if (bill) return unpayBill(state, bill, month);
  }
  if (ref.startsWith("rec:")) {
    const [, lineId, month] = ref.split(":");
    return unreceive(state, lineId, month);
  }
  if (ref.startsWith("transfer:")) return removeMovements(state, (x) => x.ref === ref);
  return removeMovements(state, (x) => x.id === id);
}
