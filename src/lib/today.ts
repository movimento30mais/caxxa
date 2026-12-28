import { billAlerts } from "./analytics";
import { billsForMonth, paidTotals, unpayBill } from "./bills";
import type { MonthResult } from "./cashflow";
import { companyEnabled, type CompanyMonth } from "./company";
import {
  balanceOf,
  receivablesForMonth,
  removeMovements,
  spentByLine,
  unreceive,
  withdrawDay,
  withdrawalsForMonth,
  type Receivable,
  type Withdrawal,
} from "./ledger";
import { currentMonth } from "./months";
import type { Account, AppState, Bill, FlowLine, MonthKey, Movement } from "./types";

const round = (v: number) => Math.round(v * 100) / 100;

export interface Variable {
  line: FlowLine;
  /** Orçamento do mês (positivo). */
  planned: number;
  spent: number;
  /** Ainda previsto (orçamento − gasto, mínimo 0). */
  left: number;
}

/** Saldo agora de uma conta e de onde ele vem. */
export interface NowBalance {
  value: number | null;
  /** informado = saldo do extrato informado na tela Hoje; app = calculado com os dados do app (fluxo + movimentos). */
  source: "informado" | "app";
  /** Data do saldo informado. */
  date?: string;
}

/** Um item da agenda do mês: algo a pagar, receber ou transferir num dia. */
export interface AgendaItem {
  key: string;
  /** Dia em que acontece (atrasados ficam no dia de hoje). */
  day: number;
  /** Dia previsto original. */
  dueDay: number;
  late: boolean;
  kind: "pagar" | "receber" | "transferir" | "orcamento";
  /** Conta afetada (na transferência, a de origem é a PJ). */
  account: Account;
  title: string;
  amount: number;
  bill?: Bill;
  computed?: boolean;
  receivable?: Receivable;
  withdrawal?: Withdrawal;
  /** Saldo de cada conta depois deste item. */
  pessoalAfter: number | null;
  pjAfter: number | null;
}

export interface TodayView {
  month: MonthKey;
  /** Dia de hoje no mês. */
  day: number;
  pessoal: NowBalance;
  pj: NowBalance | null;
  agenda: AgendaItem[];
  /** Despesas do fluxo que não são contas (Mercado, Lazer...): orçamento e quanto já foi gasto. */
  variaveis: Variable[];
  recebidos: Receivable[];
  retiradas: Withdrawal[];
  totalPagar: number;
  totalReceber: number;
  /** Saldo previsto na conta pessoal no fim do mês. */
  previsto: number | null;
  previstoPJ: number | null;
  /** Menor saldo da conta pessoal até o fim do mês e o dia em que acontece. */
  minimo: { value: number; day: number } | null;
  manter: number;
  /** Pode aplicar agora sem a conta ficar abaixo do "manter" em nenhum dia do mês. */
  aplicarAgora: number;
  /** Quanto resgatar para a conta não ficar abaixo do "manter" (até o dia do menor saldo). */
  resgatar: number;
}

/**
 * Ordem dentro do mesmo dia, conservadora para a conta pessoal (saídas antes das entradas): o faturamento entra na PJ,
 * as contas pessoais saem, chegam a transferência da PJ e as receitas, e por fim saem as despesas da PJ.
 */
const order = (it: { kind: AgendaItem["kind"]; account: Account }) =>
  it.kind === "receber" ? (it.account === "pj" ? 0 : 4) : it.kind === "pagar" ? (it.account === "pj" ? 5 : 1) : it.kind === "orcamento" ? 2 : 3;

/** Movimentos do mês que já não estão no fluxo (os pagamentos de despesas do fluxo já entram como "pagas"). */
const monthMoves = (state: AppState, account: Account, month: MonthKey) =>
  (state.movements ?? []).filter((m) => m.account === account && m.kind !== "saldo" && m.date.startsWith(month) && !m.ref?.startsWith("bill:line:"));

/**
 * Saldo agora. Com saldo do extrato informado, vale ele + os movimentos seguintes. Sem ele, os dados do app são
 * os mais atuais: saldo inicial do mês pelo fluxo − despesas já pagas ± movimentos do mês (recebimentos,
 * transferências, gastos, aplicações).
 */
export function nowBalance(state: AppState, account: Account, month: MonthKey, flow: MonthResult[], company: CompanyMonth[]): NowBalance {
  const b = balanceOf(state, account);
  if (b.value !== null) return { value: b.value, source: "informado", date: b.anchor?.date };
  const paid = paidTotals(state);
  const start = account === "pj" ? company.find((c) => c.month === month)?.saldoInicial : flow.find((m) => m.month === month)?.saldoInicial;
  if (start === undefined) return { value: null, source: "app" };
  const pagas = (account === "pj" ? paid.empresa : paid.pessoal)[month] ?? 0;
  const moves = monthMoves(state, account, month).reduce((a, m) => a + m.amount, 0);
  return { value: round(start - pagas + moves), source: "app" };
}

function dayOf(month: MonthKey, now: Date) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  const cur = currentMonth(now);
  return { today: cur === month ? now.getDate() : cur > month ? last : 1, last };
}

/** Tudo o que a tela Hoje mostra: saldos agora e a agenda do resto do mês, em ordem de data, com o saldo depois de cada item. */
export function todayView(state: AppState, month: MonthKey, company: CompanyMonth[], flow: MonthResult[], now = new Date()): TodayView {
  const pjOn = companyEnabled(state.company);
  const { today, last } = dayOf(month, now);
  const at = (due: number) => {
    const d = Math.min(due, last);
    return { day: Math.max(d, today), dueDay: d, late: d < today };
  };
  const items: Omit<AgendaItem, "pessoalAfter" | "pjAfter">[] = [];

  const { visible, hidden } = billsForMonth(state, month, company);
  for (const a of billAlerts(visible, now, month)) {
    if (a.status === "paga") continue;
    const b = a.bill;
    items.push({ key: b.id, ...at(b.dueDay), kind: "pagar", account: b.source === "empresa" ? "pj" : "pessoal", title: b.name, amount: b.amount, bill: b, computed: b.computed });
  }

  const spent = spentByLine(state, month);
  const variaveis: Variable[] = hidden
    .filter((b) => b.source === "pessoal" && b.lineId)
    .map((b) => {
      const line = state.lines.find((l) => l.id === b.lineId)!;
      const s = spent[line.id] ?? 0;
      return { line, planned: b.amount, spent: s, left: Math.max(0, round(b.amount - s)) };
    });
  const restoOrcamento = round(variaveis.reduce((a, v) => a + v.left, 0));
  if (restoOrcamento > 0)
    items.push({ key: "orcamento", day: today, dueDay: today, late: false, kind: "orcamento", account: "pessoal", title: "Gastos do dia a dia ainda previstos", amount: restoOrcamento });

  const recs = receivablesForMonth(state, month, company);
  for (const r of recs) if (!r.received && r.amount > 0) items.push({ key: r.id, ...at(r.day), kind: "receber", account: r.account, title: r.name, amount: r.amount, receivable: r });

  const retiradas = withdrawalsForMonth(state, month, company);
  for (const w of retiradas)
    if (w.left > 0) items.push({ key: `w:${w.lineId}`, ...at(withdrawDay(state.company)), kind: "transferir", account: "pj", title: w.name, amount: w.left, withdrawal: w });

  items.sort((a, b) => a.day - b.day || order(a) - order(b) || a.title.localeCompare(b.title));

  const pessoal = nowBalance(state, "pessoal", month, flow, company);
  const pj = pjOn ? nowBalance(state, "pj", month, flow, company) : null;
  let p = pessoal.value;
  let q = pj?.value ?? null;
  let minimo = p === null ? null : { value: p, day: today };
  const agenda: AgendaItem[] = items.map((it) => {
    const pDelta = it.kind === "transferir" ? it.amount : it.account === "pessoal" ? (it.kind === "receber" ? it.amount : -it.amount) : 0;
    const qDelta = it.kind === "transferir" ? -it.amount : it.account === "pj" ? (it.kind === "receber" ? it.amount : -it.amount) : 0;
    if (p !== null) p = round(p + pDelta);
    if (q !== null) q = round(q + qDelta);
    if (p !== null && minimo && p < minimo.value) minimo = { value: p, day: it.day };
    return { ...it, pessoalAfter: p, pjAfter: q };
  });

  const pessoalItems = agenda.filter((a) => a.account === "pessoal" || a.kind === "transferir");
  const totalPagar = round(pessoalItems.filter((a) => a.kind === "pagar" || a.kind === "orcamento").reduce((s, a) => s + a.amount, 0));
  const totalReceber = round(pessoalItems.filter((a) => a.kind === "receber" || a.kind === "transferir").reduce((s, a) => s + a.amount, 0));
  const manter = state.settings.keepInAccount ?? 0;

  let aplicarAgora = 0;
  let resgatar = 0;
  if (minimo) {
    if (minimo.value < manter) resgatar = round(manter - minimo.value);
    else aplicarAgora = round(minimo.value - manter);
  }

  return {
    month,
    day: today,
    pessoal,
    pj,
    agenda,
    variaveis,
    recebidos: recs.filter((r) => r.received),
    retiradas,
    totalPagar,
    totalReceber,
    previsto: p,
    previstoPJ: q,
    minimo,
    manter,
    aplicarAgora,
    resgatar,
  };
}

/** Desfaz um movimento e o que ele gerou (conta paga volta a pendente, receita volta a receber...). */
export function undoMovement(state: AppState, id: string): AppState {
  const m: Movement | undefined = (state.movements ?? []).find((x) => x.id === id);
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
