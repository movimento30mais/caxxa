import { companyEnabled, computeCompany, type CompanyMonth } from "./company";
import { uid } from "./seed";
import type { Account, AppState, CompanyState, FlowLine, LineReceipt, MonthKey, Movement, Payment, Transaction } from "./types";

/** Dia padrão em que o faturamento entra na PJ e em que pró-labore e lucro vão para a conta pessoal. */
export const COMPANY_DAY = 28;
export const receiveDay = (c: CompanyState) => c.receiveDay ?? COMPANY_DAY;
export const withdrawDay = (c: CompanyState) => c.withdrawDay ?? COMPANY_DAY;

/*
 * Movimentos reais das contas. O usuário informa quanto tem na conta agora ("saldo") e, a partir daí,
 * cada conta paga, receita recebida, transferência da PJ, gasto avulso ou aplicação vira um movimento.
 * Saldo agora = último saldo informado + movimentos registrados depois dele.
 */

const pad = (n: number) => String(n).padStart(2, "0");
export const today = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const round = (v: number) => Math.round(v * 100) / 100;

export const ACCOUNT_LABEL: Record<Account, string> = { pessoal: "Conta pessoal", pj: "Caixa da PJ" };

export interface Balance {
  /** Saldo agora (null = ainda não informado). */
  value: number | null;
  /** Último saldo informado. */
  anchor?: Movement;
  /** Movimentos depois do último saldo informado. */
  since: Movement[];
}

/** Saldo atual de uma conta: último saldo informado + movimentos posteriores. */
export function balanceOf(state: AppState, account: Account): Balance {
  const ms = (state.movements ?? []).filter((m) => m.account === account);
  let k = -1;
  for (let i = ms.length - 1; i >= 0; i--)
    if (ms[i].kind === "saldo") {
      k = i;
      break;
    }
  if (k < 0) return { value: null, since: ms };
  const since = ms.slice(k + 1);
  return { value: round(ms[k].amount + since.reduce((a, m) => a + m.amount, 0)), anchor: ms[k], since };
}

export function addMovements(state: AppState, ...ms: Movement[]): AppState {
  return { ...state, movements: [...(state.movements ?? []), ...ms] };
}

export function newMovement(p: Omit<Movement, "id" | "at" | "date"> & { date?: string }, now = new Date()): Movement {
  return { id: uid("m"), at: now.toISOString(), date: p.date ?? today(now), ...p, amount: round(p.amount) };
}

/** Remove movimentos (por id ou ref) e os lançamentos criados com eles. */
export function removeMovements(state: AppState, match: (m: Movement) => boolean): AppState {
  const ms = state.movements ?? [];
  const gone = ms.filter(match);
  if (!gone.length) return state;
  const txs = new Set(gone.map((m) => m.transactionId).filter(Boolean));
  return {
    ...state,
    movements: ms.filter((m) => !match(m)),
    transactions: txs.size ? state.transactions.filter((t) => !txs.has(t.id)) : state.transactions,
  };
}

const addTx = (state: AppState, tx: Transaction): AppState => ({
  ...state,
  transactions: [tx, ...state.transactions].sort((a, b) => b.date.localeCompare(a.date)),
});

/** "Tenho R$ X na conta agora." */
export function setBalance(state: AppState, account: Account, amount: number, now = new Date()): AppState {
  return addMovements(state, newMovement({ account, kind: "saldo", amount, description: "Saldo informado" }, now));
}

/* ---------- Conferência ---------- */

export type Reconcile =
  /** Só passa a valer o saldo informado (a diferença não é explicada). */
  | { mode: "ajuste" }
  /** A diferença foi um gasto (ou receita) que não tinha sido lançado. */
  | { mode: "gasto"; description: string; category: string; lineId?: string };

/**
 * Atualiza o saldo com o valor real do extrato. Se for diferente do calculado, a diferença vira um gasto
 * não lançado (com categoria, entra em Lançamentos) ou um ajuste.
 */
export function reconcile(state: AppState, account: Account, real: number, how: Reconcile, now = new Date(), current?: number | null): AppState {
  let cur = balanceOf(state, account).value;
  // Sem saldo informado ainda: parte do saldo calculado pelo app (current), se houver.
  if (cur === null && current !== undefined && current !== null) {
    state = setBalance(state, account, current, now);
    cur = current;
  }
  if (cur === null) return setBalance(state, account, real, now);
  const diff = round(real - cur);
  if (!diff) return state;
  if (how.mode === "ajuste") return setBalance(state, account, real, now);
  return spend(state, { account, amount: diff, description: how.description, category: how.category, lineId: how.lineId }, now);
}

/* ---------- Gasto avulso ---------- */

/**
 * Gasto (ou entrada, com valor positivo) feito agora: vira movimento na conta e lançamento.
 * Ligado a uma linha do fluxo (ex.: Mercado), consome o orçamento dela no mês.
 */
export function spend(
  state: AppState,
  p: { account: Account; amount: number; description: string; category: string; lineId?: string; date?: string },
  now = new Date(),
): AppState {
  const amount = round(p.amount);
  const date = p.date ?? today(now);
  let next = state;
  let transactionId: string | undefined;
  if (p.account === "pessoal") {
    const tx: Transaction = { id: uid("t"), date, description: p.description, amount, category: p.category, account: "Conta corrente", source: "manual" };
    transactionId = tx.id;
    next = addTx(next, tx);
  }
  return addMovements(
    next,
    newMovement({ account: p.account, kind: amount < 0 ? "gasto" : "recebimento", amount, description: p.description, category: p.category, lineId: p.lineId, transactionId, date }, now),
  );
}

/** Gasto do mês já feito em cada linha do fluxo (pelos gastos avulsos). */
export function spentByLine(state: AppState, month: MonthKey): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of state.movements ?? []) if (m.lineId && m.kind === "gasto" && m.date.startsWith(month)) out[m.lineId] = round((out[m.lineId] ?? 0) - m.amount);
  return out;
}

/* ---------- Aplicação / resgate ---------- */

/** Aplica (valor > 0) ou resgata (valor < 0) do investimento de resgate, pela conta pessoal. */
export function invest(state: AppState, amount: number, now = new Date()): AppState {
  const inv = state.investments.find((i) => i.sweepTarget && i.kind === "investimento") ?? state.investments[0];
  const name = inv?.name ?? "investimento";
  const v = round(Math.abs(amount));
  return addMovements(
    state,
    newMovement(
      amount > 0
        ? { account: "pessoal", kind: "aplicacao", amount: -v, description: `Aplicação em ${name}` }
        : { account: "pessoal", kind: "resgate", amount: v, description: `Resgate de ${name}` },
      now,
    ),
  );
}

/* ---------- A receber ---------- */

export interface Receivable {
  id: string;
  lineId: string;
  name: string;
  /** Valor previsto no fluxo. */
  amount: number;
  account: Account;
  category: string;
  day: number;
  received: boolean;
  payment?: Payment;
}

export const DEFAULT_RECEIVE_DAY = 5;

/** Receitas previstas no mês: renda do fluxo pessoal e faturamento da empresa (quando ligada). */
export function receivablesForMonth(state: AppState, month: MonthKey, company?: CompanyMonth[]): Receivable[] {
  const cfg = state.receipts ?? {};
  const out: Receivable[] = [];
  const push = (l: FlowLine<string>, amount: number, account: Account) => {
    const r = cfg[l.id];
    const payment = r?.payments?.[month];
    if (!(amount > 0) && !payment) return;
    out.push({
      id: `rec:${l.id}`,
      lineId: l.id,
      name: l.name,
      amount,
      account,
      category: l.category,
      day: r?.day ?? (account === "pj" ? receiveDay(state.company) : DEFAULT_RECEIVE_DAY),
      received: r?.received.includes(month) ?? false,
      payment,
    });
  };
  for (const l of state.lines) if (l.group === "renda") push(l, l.values[month] ?? 0, "pessoal");
  if (companyEnabled(state.company)) {
    const cm = (company ?? computeCompany(state.settings, state.company)).find((c) => c.month === month);
    for (const l of state.company.lines) if (l.group === "faturamento") push(l, cm?.values[l.id] ?? l.values[month] ?? 0, "pj");
  }
  return out.sort((a, b) => a.day - b.day);
}

function setLine<T extends FlowLine<string>>(ls: T[], id: string, month: MonthKey, v: number): T[] {
  return ls.map((l) => (l.id === id ? { ...l, values: { ...l.values, [month]: v } } : l));
}

function setLineValue(state: AppState, r: Receivable, month: MonthKey, v: number): AppState {
  return r.account === "pj"
    ? { ...state, company: { ...state.company, lines: setLine(state.company.lines, r.lineId, month, v) } }
    : { ...state, lines: setLine(state.lines, r.lineId, month, v) };
}

/**
 * Recebe uma receita no mês: entra na conta (pessoal ou PJ), vira lançamento (pessoal) e, se o valor recebido
 * for diferente do previsto, ele passa a valer no fluxo.
 */
export function receive(state: AppState, r: Receivable, month: MonthKey, amount: number, now = new Date()): AppState {
  amount = round(Math.abs(amount));
  const date = today(now).startsWith(month) ? today(now) : `${month}-${pad(Math.min(r.day, 28))}`;
  const ref = `rec:${r.lineId}:${month}`;
  let next = amount !== r.amount ? setLineValue(state, r, month, amount) : state;

  let transactionId: string | undefined;
  if (r.account === "pessoal") {
    const tx: Transaction = { id: uid("t"), date, description: r.name, amount, category: r.category, account: "Conta corrente", source: "manual", externalId: ref };
    transactionId = tx.id;
    next = addTx(next, tx);
  }
  const mv = newMovement({ account: r.account, kind: "recebimento", amount, description: r.name, ref, date, category: r.category }, now);
  next = addMovements(next, mv);

  const payment: Payment = { amount, date, planned: r.amount, transactionId, movementId: mv.id };
  const cur: LineReceipt = next.receipts?.[r.lineId] ?? { received: [] };
  return {
    ...next,
    receipts: {
      ...next.receipts,
      [r.lineId]: { ...cur, received: [...cur.received.filter((m) => m !== month), month], payments: { ...cur.payments, [month]: payment } },
    },
  };
}

/** Desfaz o recebimento: volta a pendente, restaura o previsto e apaga o movimento e o lançamento. */
export function unreceive(state: AppState, lineId: string, month: MonthKey): AppState {
  const cur = state.receipts?.[lineId];
  const payment = cur?.payments?.[month];
  const ref = `rec:${lineId}:${month}`;
  let next = removeMovements(state, (m) => m.ref === ref);
  next = { ...next, transactions: next.transactions.filter((t) => t.externalId !== ref) };
  if (payment && payment.amount !== payment.planned) {
    const pj = state.company.lines.some((l) => l.id === lineId);
    next = pj
      ? { ...next, company: { ...next.company, lines: setLine(next.company.lines, lineId, month, payment.planned) } }
      : { ...next, lines: setLine(next.lines, lineId, month, payment.planned) };
  }
  if (!cur) return next;
  const payments = { ...cur.payments };
  delete payments[month];
  return { ...next, receipts: { ...next.receipts, [lineId]: { ...cur, received: cur.received.filter((m) => m !== month), payments } } };
}

/* ---------- Transferência PJ → pessoal ---------- */

/** Já transferido da PJ para a conta pessoal no mês. */
export function transferredIn(state: AppState, month: MonthKey): number {
  return round((state.movements ?? []).filter((m) => m.kind === "transferencia" && m.account === "pessoal" && m.date.startsWith(month)).reduce((a, m) => a + m.amount, 0));
}

/**
 * Transferência sugerida da PJ para a conta pessoal: pró-labore + lucro previstos no mês menos o que já foi
 * transferido, limitada ao caixa da PJ agora (quando informado).
 */
export function suggestedTransfer(state: AppState, month: MonthKey, company: CompanyMonth[]): { amount: number; planned: number; done: number } {
  if (!companyEnabled(state.company)) return { amount: 0, planned: 0, done: 0 };
  const planned = company.find((c) => c.month === month)?.retiradas ?? 0;
  const done = transferredIn(state, month);
  const caixa = balanceOf(state, "pj").value;
  let amount = Math.max(0, planned - done);
  if (caixa !== null) amount = Math.min(amount, Math.max(0, caixa));
  return { amount: round(amount), planned, done };
}

/** Transfere da PJ para a conta pessoal (pró-labore + lucro): sai do caixa da PJ e entra como receita pessoal. */
export function transfer(state: AppState, amount: number, now = new Date(), line?: { id: string; name: string }): AppState {
  amount = round(Math.abs(amount));
  const id = uid("tr");
  const ref = `transfer:${id}`;
  const description = line ? `${line.name} (PJ → pessoal)` : "Pró-labore + lucro (PJ → pessoal)";
  const tx: Transaction = { id: uid("t"), date: today(now), description, amount, category: "Renda", account: "Conta corrente", source: "manual", externalId: ref };
  return addMovements(
    addTx(state, tx),
    newMovement({ account: "pj", kind: "transferencia", amount: -amount, description, ref, lineId: line?.id }, now),
    newMovement({ account: "pessoal", kind: "transferencia", amount, description, ref, transactionId: tx.id, category: "Renda", lineId: line?.id }, now),
  );
}

export interface Withdrawal {
  lineId: string;
  name: string;
  /** Previsto no mês pelo fluxo da empresa. */
  planned: number;
  /** Já transferido. */
  done: number;
  /** Ainda a transferir. */
  left: number;
}

/**
 * Retiradas do mês (pró-labore, lucro...), cada uma com o que já foi transferido. Transferências sem linha
 * (de versões anteriores) abatem as retiradas na ordem em que aparecem.
 */
export function withdrawalsForMonth(state: AppState, month: MonthKey, company: CompanyMonth[]): Withdrawal[] {
  if (!companyEnabled(state.company)) return [];
  const cm = company.find((c) => c.month === month);
  const ms = (state.movements ?? []).filter((m) => m.kind === "transferencia" && m.account === "pessoal" && m.date.startsWith(month));
  let loose = round(ms.filter((m) => !m.lineId).reduce((a, m) => a + m.amount, 0));
  return state.company.lines
    .filter((l) => l.group === "retirada")
    .map((l) => {
      const planned = round(cm?.values[l.id] ?? 0);
      let done = round(ms.filter((m) => m.lineId === l.id).reduce((a, m) => a + m.amount, 0));
      const fromLoose = Math.min(loose, Math.max(0, planned - done));
      loose = round(loose - fromLoose);
      done = round(done + fromLoose);
      return { lineId: l.id, name: l.name, planned, done, left: Math.max(0, round(planned - done)) };
    })
    .filter((w) => w.planned > 0 || w.done > 0);
}
