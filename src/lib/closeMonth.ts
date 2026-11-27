import { computeCashflow } from "./cashflow";
import { companyEnabled, computeCompany } from "./company";
import { addMonths } from "./months";
import type { AppState, ClosedMonth } from "./types";

export interface MonthClosing {
  month: string;
  /** Saldos previstos para o fim do mês (início do mês seguinte). */
  saldoConta: number;
  investimentos: Record<string, number>;
  caixaPJ?: number;
}

/** O que o fluxo prevê para o fim do primeiro mês: ponto de partida do formulário de fechamento. */
export function projectedClosing(state: AppState): MonthClosing {
  const company = computeCompany(state.settings, state.company);
  const pj = companyEnabled(state.company);
  const retiradas = pj ? Object.fromEntries(company.map((c) => [c.month, c.retiradas])) : {};
  const [first] = computeCashflow(state.settings, state.lines, state.investments, retiradas);
  return {
    month: state.settings.startMonth,
    saldoConta: first.saldoFinal,
    investimentos: { ...first.investimentos },
    caixaPJ: pj ? company[0]?.saldoFinal : undefined,
  };
}

/**
 * Fecha o primeiro mês do fluxo com os saldos reais do fim do mês:
 * - o fluxo passa a começar no mês seguinte, com o saldo real em conta como saldo inicial;
 * - cada investimento (e o caixa da PJ) começa do saldo real informado;
 * - o novo último mês é preenchido com a Base das linhas que não têm valor nele;
 * - o mês fechado entra no histórico (previsto x realizado) e pode ser reaberto.
 */
export function closeMonth(state: AppState, real: Omit<MonthClosing, "month">, now = new Date()): AppState {
  const prev = projectedClosing(state);
  const month = state.settings.startMonth;
  const newLast = addMonths(month, state.settings.months);
  const preenchidos: ClosedMonth["antes"]["preenchidos"] = [];

  const lines = state.lines.map((l) => {
    if (l.base === undefined || l.base === 0 || l.values[newLast] !== undefined) return l;
    preenchidos.push({ lineId: l.id, month: newLast });
    return { ...l, values: { ...l.values, [newLast]: l.base } };
  });
  const companyLines = state.company.lines.map((l) => {
    if (l.base === undefined || l.base === 0 || l.auto || l.pctFaturamento !== undefined || l.values[newLast] !== undefined) return l;
    preenchidos.push({ lineId: l.id, month: newLast, company: true });
    return { ...l, values: { ...l.values, [newLast]: l.base } };
  });

  const entry: ClosedMonth = {
    month,
    closedAt: now.toISOString(),
    previsto: { saldoConta: prev.saldoConta, investimentos: prev.investimentos, caixaPJ: prev.caixaPJ },
    realizado: { saldoConta: real.saldoConta, investimentos: { ...real.investimentos }, caixaPJ: real.caixaPJ },
    nomes: Object.fromEntries(state.investments.map((i) => [i.id, i.name])),
    antes: {
      openingBalance: state.settings.openingBalance,
      investimentos: Object.fromEntries(state.investments.map((i) => [i.id, i.balance])),
      caixaPJ: state.company.openingBalance,
      preenchidos,
    },
  };

  return {
    ...state,
    settings: { ...state.settings, startMonth: addMonths(month, 1), openingBalance: real.saldoConta },
    investments: state.investments.map((i) => ({ ...i, balance: real.investimentos[i.id] ?? prev.investimentos[i.id] ?? i.balance })),
    lines,
    company: { ...state.company, lines: companyLines, openingBalance: real.caixaPJ ?? state.company.openingBalance },
    closedMonths: [...(state.closedMonths ?? []), entry],
  };
}

/** Reabre o último mês fechado: volta o fluxo para ele, com os saldos de antes do fechamento. */
export function reopenLastMonth(state: AppState): AppState {
  const closed = state.closedMonths ?? [];
  const last = closed[closed.length - 1];
  if (!last || addMonths(last.month, 1) !== state.settings.startMonth) return state;
  const drop = <T extends { id: string; values: Record<string, number> }>(ls: T[], company: boolean) =>
    ls.map((l) => {
      const keys = last.antes.preenchidos.filter((p) => p.lineId === l.id && Boolean(p.company) === company);
      if (!keys.length) return l;
      const values = { ...l.values };
      for (const k of keys) delete values[k.month];
      return { ...l, values };
    });
  return {
    ...state,
    settings: { ...state.settings, startMonth: last.month, openingBalance: last.antes.openingBalance },
    investments: state.investments.map((i) => ({ ...i, balance: last.antes.investimentos[i.id] ?? i.balance })),
    lines: drop(state.lines, false),
    company: { ...state.company, lines: drop(state.company.lines, true), openingBalance: last.antes.caixaPJ },
    closedMonths: closed.slice(0, -1),
  };
}
