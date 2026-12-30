import { addMonths } from "./months";
import type { AppState, Goal, MonthKey } from "./types";

/** Desafio dos R$ 90 mil: 600 depósitos, com cada valor de R$ 1 a R$ 300 duas vezes. */
export const CHALLENGE_TARGET = 90_000;
export const CHALLENGE_START = "2027-01-01";
export const CHALLENGE_END = "2027-12-31";
const HALF = 300;
export const CHALLENGE_CELLS = HALF * 2;

/** Depósitos marcados: posição na tabela (0 a 599) → data em que foi marcado (AAAA-MM-DD). */
export type ChallengeMarks = Record<string, string>;

/** Valor da posição: a 1ª metade sobe de 1 a 300; a 2ª desce de 300 a 1, como na tabela original. */
export const cellValue = (i: number) => (i < HALF ? i + 1 : CHALLENGE_CELLS - i);

/** Soma de todos os valores da tabela (R$ 90.300: passa R$ 300 da meta). */
export const CHALLENGE_TOTAL = Array.from({ length: CHALLENGE_CELLS }, (_, i) => cellValue(i)).reduce((a, v) => a + v, 0);

export const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export interface ChallengeProgress {
  saved: number;
  count: number;
  /** Quanto falta para R$ 90 mil. */
  missing: number;
  /** 0 a 100. */
  pct: number;
  /** Depositado no mês corrente. */
  thisMonth: number;
  /** Quanto guardar por mês, do mês atual (inclusive) até dez/2027. */
  monthly: number;
}

export function challengeProgress(marks: ChallengeMarks, now = new Date()): ChallengeProgress {
  const today = isoDate(now);
  const month = today.slice(0, 7);
  let saved = 0;
  let thisMonth = 0;
  let count = 0;
  for (const [i, date] of Object.entries(marks)) {
    const v = cellValue(Number(i));
    saved += v;
    count++;
    if (date.startsWith(month)) thisMonth += v;
  }
  const missing = Math.max(0, CHALLENGE_TARGET - saved);
  // O que já entrou neste mês conta para a parcela do mês.
  const from: MonthKey = month > CHALLENGE_START.slice(0, 7) ? month : CHALLENGE_START.slice(0, 7);
  let months = 1;
  while (addMonths(from, months) <= CHALLENGE_END.slice(0, 7)) months++;
  const already = from === month ? thisMonth : 0;
  const monthly = missing === 0 ? 0 : (missing + already) / months;
  return { saved, count, missing, pct: Math.min(100, (saved / CHALLENGE_TARGET) * 100), thisMonth, monthly };
}

/**
 * Próximos `pairs` pares em aberto. Cada par soma R$ 301 (1 + 300, 2 + 299...): é a posição i com a i + 300.
 * Quando não há mais pares completos, junta o menor e o maior valor que sobraram.
 */
export function nextPairs(marks: ChallengeMarks, pairs: number): number[] {
  const open = (i: number) => !(i in marks);
  const picked: number[] = [];
  for (let i = 0; i < HALF && picked.length < pairs * 2; i++) if (open(i) && open(i + HALF)) picked.push(i, i + HALF);
  if (picked.length < pairs * 2) {
    const used = new Set(picked);
    const rest = Array.from({ length: CHALLENGE_CELLS }, (_, i) => i)
      .filter((i) => open(i) && !used.has(i))
      .sort((a, b) => cellValue(a) - cellValue(b));
    while (rest.length && picked.length < pairs * 2) {
      picked.push(rest.shift()!);
      if (rest.length) picked.push(rest.pop()!);
    }
  }
  return picked;
}

/** Meta do desafio em Metas: o valor guardado é lido das marcações, nunca copiado para a meta. */
const challengeGoal = (): Goal => ({
  id: "g_desafio90",
  kind: "desafio",
  name: "Desafio dos R$ 90 mil",
  target: CHALLENGE_TARGET,
  saved: 0,
  deadline: CHALLENGE_END.slice(0, 7),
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
