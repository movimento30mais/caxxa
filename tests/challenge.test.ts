import { describe, expect, it } from "vitest";
import { goalsProgress, snapshot } from "../src/lib/analytics";
import { applyPlan, buildTable, challengePlan, challengeProgress, DEFAULT_PLAN, markCells, nextCells, planError, planTable, restartChallenge, suggestDeposit, toggleCell, type PlanInput } from "../src/lib/challenge";
import { demoState } from "../src/lib/seed";
import type { AppState, ChallengePlan } from "../src/lib/types";

const now = new Date(2027, 0, 10, 10);
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const input = (p: Partial<PlanInput> = {}): PlanInput => ({ name: "", target: 90_000, cells: 600, start: "2027-01-01", deadline: "2027-12-31", frequency: "mensal", ...p });

describe("tabela do desafio", () => {
  it("a original segue igual: sobe até 300, desce até 1 e soma R$ 90.300", () => {
    const t = planTable(DEFAULT_PLAN);
    expect(t).toEqual([...Array.from({ length: 300 }, (_, i) => i + 1), ...Array.from({ length: 300 }, (_, i) => 300 - i)]);
    expect(sum(t)).toBe(90_300);
  });

  it("qualquer meta e quantidade: inteiros positivos com soma exata", () => {
    for (const total of [2, 100, 999, 5_000, 12_345, 90_000, 1_000_000])
      for (const cells of [2, 10, 52, 100, 366, 1_000]) {
        if (total < cells) continue;
        const t = buildTable(total, cells);
        expect(t).toHaveLength(cells);
        expect(sum(t)).toBe(total);
        expect(t.every((v) => Number.isInteger(v) && v >= 1)).toBe(true);
      }
    expect(buildTable(10, 12)).toEqual([]);
  });
});

describe("depósito sugerido", () => {
  const follow = (plan: ChallengePlan, dates: Date[]) => {
    let marks: Record<string, string> = {};
    const totals = dates.map((d) => {
      const s = suggestDeposit(marks, plan, d);
      marks = { ...marks, ...Object.fromEntries(s.cells.map((i) => [i, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`])) };
      return s.total;
    });
    return { marks, totals };
  };
  const months = Array.from({ length: 12 }, (_, m) => new Date(2027, m, 5));

  it("mensal no plano original: R$ 7.525 por mês e termina em dezembro", () => {
    const { marks, totals } = follow(DEFAULT_PLAN, months);
    expect(totals.every((t) => t === 7_525)).toBe(true);
    expect(Object.keys(marks)).toHaveLength(600);
    expect(challengeProgress(marks, DEFAULT_PLAN, new Date(2027, 11, 6))).toMatchObject({ missing: 0, monthly: 0, perPeriod: 0, pct: 100 });
  });

  it("toda frequência fecha a tabela até o prazo", () => {
    const days = Array.from({ length: 365 }, (_, d) => new Date(2027, 0, 1 + d));
    const base = applyPlan(demoState(now), input()).challengePlan!;
    const dates = {
      diaria: days,
      semanal: days.filter((_, i) => i % 7 === 0),
      quinzenal: days.filter((d) => d.getDate() === 1 || d.getDate() === 16),
      mensal: months,
    };
    for (const f of ["diaria", "semanal", "quinzenal", "mensal"] as const) expect(Object.keys(follow({ ...base, frequency: f }, dates[f]).marks)).toHaveLength(600);
  });

  it("sobe para quem atrasa e avisa quem já fez o do período", () => {
    expect(suggestDeposit({}, DEFAULT_PLAN, new Date(2027, 6, 1)).total).toBe(15_050);
    const { marks } = follow(DEFAULT_PLAN, [months[0]]);
    expect(suggestDeposit(marks, DEFAULT_PLAN, new Date(2027, 0, 20))).toMatchObject({ ahead: true, total: 7_525 });
    expect(suggestDeposit(marks, DEFAULT_PLAN, new Date(2027, 1, 1)).ahead).toBe(false);
  });

  it("aproveita as sobras quando não há par completo", () => {
    const t = planTable(DEFAULT_PLAN);
    const marks = Object.fromEntries(Array.from({ length: 598 }, (_, i) => [i + 2, "2027-01-01"]));
    expect(nextCells(marks, t, 50)).toEqual([0, 1]);
  });
});

describe("personalizar", () => {
  it("mantém o que já foi guardado e refaz a tabela só com o que falta", () => {
    let s = markCells(demoState(now), [299, 300], now); // R$ 600 em janeiro
    s = applyPlan(s, input({ target: 24_600, cells: 120, deadline: "2028-12-31", name: " Carro " }));
    const plan = challengePlan(s);
    expect(sum(planTable(plan))).toBe(24_000);
    expect(s.challenge).toEqual({});
    expect(challengeProgress(s.challenge!, plan, now)).toMatchObject({ saved: 600, count: 2, thisMonth: 600, missing: 24_000 });
    // Refazer de novo acumula, e marcar tudo fecha exatamente a meta.
    s = markCells(s, [0], new Date(2027, 1, 3));
    s = applyPlan(s, input({ target: 10_000, cells: 51 }));
    expect(challengePlan(s).cells).toBe(52);
    s = markCells(s, planTable(challengePlan(s)).map((_, i) => i), now);
    expect(challengeProgress(s.challenge!, challengePlan(s), now).saved).toBe(10_000);
    expect(challengeProgress({}, challengePlan(restartChallenge(s)), now)).toMatchObject({ saved: 0, missing: 10_000 });
  });

  it("meta menor que o guardado já está batida", () => {
    const s = applyPlan(markCells(demoState(now), [299], now), input({ target: 200, cells: 10 }));
    expect(challengeProgress({}, challengePlan(s), now)).toMatchObject({ saved: 300, missing: 0, pct: 100 });
    expect(suggestDeposit({}, challengePlan(s), now).cells).toEqual([]);
  });

  it("recusa configurações impossíveis", () => {
    expect(planError(input(), 0, now)).toBeNull();
    expect(planError(input({ target: 0 }), 0, now)).toMatch(/meta/);
    expect(planError(input({ deadline: "2026-12-31" }), 0, now)).toMatch(/prazo/);
    expect(planError(input({ cells: 2_000 }), 0, now)).toMatch(/1000/);
    expect(planError(input({ target: 500 }), 0, now)).toMatch(/no máximo 500/);
  });

  it("a meta em Metas acompanha o plano e as marcações, sem recriar se excluída", () => {
    const demo = demoState(now);
    let s: AppState = toggleCell(demo, 299, now);
    const goal = () => goalsProgress(s, snapshot(s, now)).filter((p) => p.goal.kind === "desafio");
    expect(goal()[0]).toMatchObject({ saved: 300, monthly: 7_500, goal: { target: 90_000, deadline: "2027-12" } });
    s = applyPlan(s, input({ target: 12_300, cells: 100, name: "Viagem", deadline: "2027-06-30" }));
    expect(goal()).toHaveLength(1);
    expect(goal()[0]).toMatchObject({ saved: 300, goal: { name: "Viagem", target: 12_300, deadline: "2027-06" } });
    s = toggleCell({ ...s, goals: demo.goals }, 0, now);
    expect(goal()).toHaveLength(0);
  });
});
