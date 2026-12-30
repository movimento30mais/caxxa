import { addMonths, fmtK } from "./months";
import type { AppState, ChallengeFrequency, ChallengePlan, Goal, MonthKey } from "./types";

/**
 * Desafio de depósitos: uma tabela de valores para marcar conforme se guarda o dinheiro.
 * O plano original é o dos R$ 90 mil (cada valor de R$ 1 a R$ 300, duas vezes); meta, prazo, quantidade de
 * valores e frequência podem ser trocados, e a tabela é refeita só com o que falta guardar.
 */
export const DEFAULT_PLAN: ChallengePlan = { target: 90_000, tableTotal: 90_300, cells: 600, start: "2027-01-01", deadline: "2027-12-31", frequency: "mensal" };
export const MAX_CELLS = 1_000;

/** Depósitos marcados: posição na tabela → data em que foi marcado (AAAA-MM-DD). */
export type ChallengeMarks = Record<string, string>;

export const FREQUENCIES: Record<ChallengeFrequency, { label: string; per: string; this: string }> = {
  diaria: { label: "Todo dia", per: "dia", this: "de hoje" },
  semanal: { label: "Toda semana", per: "semana", this: "desta semana" },
  quinzenal: { label: "A cada quinzena", per: "quinzena", this: "desta quinzena" },
  mensal: { label: "Todo mês", per: "mês", this: "deste mês" },
};

export const challengePlan = (state: AppState): ChallengePlan => state.challengePlan ?? DEFAULT_PLAN;
export const planName = (plan: ChallengePlan) => plan.name || `Desafio dos ${fmtK(plan.target)}`;

const sum = (values: number[]) => values.reduce((a, v) => a + v, 0);

/**
 * Valores da tabela. A 1ª metade sobe e a 2ª desce, de modo que a posição i e a i + metade formam pares com
 * praticamente a mesma soma. Os valores são inteiros e somam exatamente `total`.
 */
export function buildTable(total: number, cells: number): number[] {
  const half = Math.floor(cells / 2);
  if (half < 1 || total < half * 2) return [];
  const low: number[] = [];
  const high: number[] = [];
  for (let i = 0; i < half; i++) {
    const pair = Math.round((total * (i + 1)) / half) - Math.round((total * i) / half);
    const v = Math.min(pair - 1, Math.max(1, Math.round((total * (i + 1)) / half / (half + 1))));
    low.push(v);
    high.push(pair - v);
  }
  return [...low, ...high];
}
export const planTable = (plan: ChallengePlan) => buildTable(plan.tableTotal, plan.cells);

/* ---------- Datas e períodos ---------- */

export const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayNumber = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};

/** Número do período em que a data cai, contando do início do plano (antes do início conta como o primeiro). */
function periodOf(iso: string, plan: ChallengePlan): number {
  const [y, m, d] = iso.split("-").map(Number);
  const [sy, sm, sd] = plan.start.split("-").map(Number);
  const months = (y - sy) * 12 + (m - sm);
  const index =
    plan.frequency === "mensal"
      ? months
      : plan.frequency === "quinzenal"
        ? months * 2 + (d > 15 ? 1 : 0) - (sd > 15 ? 1 : 0)
        : Math.floor((dayNumber(iso) - dayNumber(plan.start)) / (plan.frequency === "semanal" ? 7 : 1));
  return Math.max(0, index);
}

/* ---------- Progresso ---------- */

export interface ChallengeProgress {
  saved: number;
  /** Depósitos feitos, contando os de tabelas anteriores. */
  count: number;
  /** Quanto falta para a meta. */
  missing: number;
  /** 0 a 100. */
  pct: number;
  /** Depositado no mês corrente. */
  thisMonth: number;
  /** Quanto guardar por mês, do mês atual (inclusive) até o prazo. */
  monthly: number;
  /** Quanto guardar por período da frequência escolhida, incluindo o atual. */
  perPeriod: number;
  /** Já passou do prazo sem bater a meta. */
  late: boolean;
}

export function challengeProgress(marks: ChallengeMarks, plan: ChallengePlan = DEFAULT_PLAN, now = new Date()): ChallengeProgress {
  const today = isoDate(now);
  const month = today.slice(0, 7);
  const table = planTable(plan);
  const period = periodOf(today, plan);
  let saved = sum(Object.values(plan.previous ?? {}));
  let thisMonth = plan.previous?.[month] ?? 0;
  let thisPeriod = 0;
  for (const [i, date] of Object.entries(marks)) {
    const v = table[Number(i)] ?? 0;
    saved += v;
    if (date.startsWith(month)) thisMonth += v;
    if (periodOf(date, plan) === period) thisPeriod += v;
  }
  const missing = Math.max(0, plan.target - saved);
  // O que já entrou neste mês (ou período) conta para a parcela dele.
  const first = plan.start.slice(0, 7);
  const from: MonthKey = month > first ? month : first;
  let months = 1;
  while (addMonths(from, months) <= plan.deadline.slice(0, 7)) months++;
  const periods = Math.max(1, periodOf(plan.deadline, plan) - period + 1);
  return {
    saved,
    count: Object.keys(marks).length + (plan.previousCount ?? 0),
    missing,
    pct: Math.min(100, (saved / plan.target) * 100),
    thisMonth,
    monthly: missing === 0 ? 0 : (missing + (from === month ? thisMonth : 0)) / months,
    perPeriod: missing === 0 ? 0 : (missing + thisPeriod) / periods,
    late: missing > 0 && today > plan.deadline,
  };
}

/**
 * Próximas `count` posições em aberto, em pares de um valor baixo com um alto (posições i e i + metade).
 * Quando não há mais pares completos, junta o menor e o maior valor que sobraram.
 */
export function nextCells(marks: ChallengeMarks, table: number[], count: number): number[] {
  const half = table.length / 2;
  const open = (i: number) => !(i in marks);
  const picked: number[] = [];
  for (let i = 0; i < half && picked.length < count; i++) if (open(i) && open(i + half)) picked.push(i, i + half);
  if (picked.length < count) {
    const used = new Set(picked);
    const rest = table
      .map((_, i) => i)
      .filter((i) => open(i) && !used.has(i))
      .sort((a, b) => table[a] - table[b]);
    while (rest.length && picked.length < count) {
      picked.push(rest.shift()!);
      if (rest.length) picked.push(rest.pop()!);
    }
  }
  return picked;
}

export interface Suggestion {
  cells: number[];
  total: number;
  /** O depósito do período atual já foi feito: a sugestão é adiantar o próximo. */
  ahead: boolean;
}

/**
 * Depósito sugerido para o período atual. É refeito a cada marcação: divide o que estava em aberto no começo
 * do período pelos períodos que faltam, então quem atrasa vê a parcela subir e quem adianta vê cair.
 */
export function suggestDeposit(marks: ChallengeMarks, plan: ChallengePlan, now = new Date()): Suggestion {
  const table = planTable(plan);
  const today = isoDate(now);
  const period = periodOf(today, plan);
  const inPeriod = Object.values(marks).filter((d) => periodOf(d, plan) === period).length;
  const open = table.length - Object.keys(marks).length;
  const left = Math.max(1, periodOf(plan.deadline, plan) - period + 1);
  const quota = Math.ceil((open + inPeriod) / left);
  const ahead = inPeriod >= quota && left > 1;
  const count = ahead ? Math.ceil(open / (left - 1)) : Math.max(1, quota - inPeriod);
  const cells = nextCells(marks, table, Math.ceil(count / 2) * 2);
  return { cells, total: sum(cells.map((i) => table[i])), ahead };
}

/* ---------- Alterações ---------- */

/** Meta do desafio em Metas: valor, prazo e nome são lidos do plano e das marcações, nunca copiados. */
const challengeGoal = (): Goal => ({
  id: "g_desafio90",
  kind: "desafio",
  name: "Desafio",
  target: DEFAULT_PLAN.target,
  saved: 0,
  deadline: DEFAULT_PLAN.deadline.slice(0, 7),
  icon: "💵",
});

export const hasChallengeGoal = (state: AppState) => state.goals.some((g) => g.kind === "desafio");

/** Coloca o desafio em Metas (uma vez só). */
export const addChallengeGoal = (state: AppState): AppState => (hasChallengeGoal(state) ? state : { ...state, goals: [...state.goals, challengeGoal()] });

/** Marca posições com a data de hoje (as já marcadas mantêm a data). */
export function markCells(state: AppState, cells: number[], now = new Date()): AppState {
  const marks = { ...state.challenge };
  for (const i of cells) marks[i] ??= isoDate(now);
  const next = { ...state, challenge: marks };
  // A primeira marcação cria a meta. Se a pessoa excluir a meta depois, ela não volta sozinha.
  return state.challenge ? next : addChallengeGoal(next);
}

/** Marca ou desmarca uma posição. */
export function toggleCell(state: AppState, i: number, now = new Date()): AppState {
  if (!state.challenge || !(i in state.challenge)) return markCells(state, [i], now);
  const { [i]: _, ...challenge } = state.challenge;
  return { ...state, challenge };
}

export interface PlanInput {
  name: string;
  target: number;
  cells: number;
  start: string;
  deadline: string;
  frequency: ChallengeFrequency;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** O que impede de salvar o plano, ou null se estiver tudo certo. */
export function planError(input: PlanInput, saved: number, now = new Date()): string | null {
  if (!(input.target >= 1) || input.target > 1_000_000_000) return "Informe a meta em reais.";
  if (!ISO.test(input.start) || !ISO.test(input.deadline)) return "Informe o início e o prazo.";
  if (input.deadline < input.start || input.deadline < isoDate(now)) return "O prazo precisa ser depois do início e de hoje.";
  if (dayNumber(input.deadline) - dayNumber(input.start) > 366 * 30) return "O prazo máximo é de 30 anos.";
  if (!Number.isInteger(input.cells) || input.cells < 2 || input.cells > MAX_CELLS) return `A tabela pode ter de 2 a ${MAX_CELLS} valores.`;
  const missing = Math.round(input.target) - saved;
  if (missing > 0 && missing < input.cells + (input.cells % 2)) return `Faltam só R$ ${missing}: use no máximo ${Math.max(2, Math.floor(missing / 2) * 2)} valores.`;
  return null;
}

/** Aplica um plano novo: o que já foi guardado continua valendo e a tabela é refeita só com o que falta. */
export function applyPlan(state: AppState, input: PlanInput): AppState {
  const old = challengePlan(state);
  const table = planTable(old);
  const previous = { ...old.previous };
  for (const [i, date] of Object.entries(state.challenge ?? {})) previous[date.slice(0, 7)] = (previous[date.slice(0, 7)] ?? 0) + (table[Number(i)] ?? 0);
  const target = Math.round(input.target);
  const plan: ChallengePlan = {
    name: input.name.trim() || undefined,
    target,
    tableTotal: Math.max(0, target - sum(Object.values(previous))),
    cells: input.cells + (input.cells % 2),
    start: input.start,
    deadline: input.deadline,
    frequency: input.frequency,
    previous,
    previousCount: (old.previousCount ?? 0) + Object.keys(state.challenge ?? {}).length,
  };
  return addChallengeGoal({ ...state, challenge: {}, challengePlan: plan });
}

/** Zera o que foi guardado e recomeça com a mesma configuração. */
export function restartChallenge(state: AppState): AppState {
  const plan = state.challengePlan;
  if (!plan) return { ...state, challenge: {} };
  return { ...state, challenge: {}, challengePlan: { ...plan, tableTotal: plan.target, previous: undefined, previousCount: undefined } };
}
