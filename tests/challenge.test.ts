import { describe, expect, it } from "vitest";
import { CHALLENGE_CELLS, CHALLENGE_TOTAL, cellValue, challengeProgress, markCells, nextPairs, toggleCell } from "../src/lib/challenge";
import { goalsProgress, snapshot } from "../src/lib/analytics";
import { demoState } from "../src/lib/seed";

const now = new Date(2027, 0, 10, 10);
const sum = (cells: number[]) => cells.reduce((a, i) => a + cellValue(i), 0);

describe("desafio dos R$ 90 mil", () => {
  it("segue a tabela: sobe até 300, desce até 1 e soma R$ 90.300", () => {
    expect([0, 299, 300, 599].map(cellValue)).toEqual([1, 300, 300, 1]);
    expect(CHALLENGE_TOTAL).toBe(90_300);
  });

  it("sugere pares de R$ 301 e 25 pares por mês fecham em 12 meses", () => {
    let s = demoState(now);
    expect(nextPairs({}, 1).map(cellValue)).toEqual([1, 300]);
    for (let m = 0; m < 12; m++) {
      const cells = nextPairs(s.challenge ?? {}, 25);
      expect(sum(cells)).toBe(7_525);
      s = markCells(s, cells, new Date(2027, m, 5));
    }
    expect(Object.keys(s.challenge!)).toHaveLength(CHALLENGE_CELLS);
    expect(nextPairs(s.challenge!, 1)).toEqual([]);
    expect(challengeProgress(s.challenge!, new Date(2027, 11, 6))).toMatchObject({ missing: 0, monthly: 0, pct: 100 });
  });

  it("aproveita as sobras quando não há par completo, sem repetir posições", () => {
    // Só restam R$ 1 (posição 0) e R$ 2 (posição 1).
    const marks = Object.fromEntries(Array.from({ length: CHALLENGE_CELLS - 2 }, (_, i) => [i + 2, "2027-01-01"]));
    expect(nextPairs(marks, 25)).toEqual([0, 1]);
  });

  it("marca, desmarca e calcula o ritmo", () => {
    let s = toggleCell(demoState(now), 299, now);
    expect(s.challenge).toEqual({ 299: "2027-01-10" });
    expect(challengeProgress(s.challenge!, now)).toMatchObject({ saved: 300, count: 1, thisMonth: 300, missing: 89_700, monthly: 7_500 });
    s = toggleCell(s, 299, now);
    expect(s.challenge).toEqual({});
    // Antes de começar, o ritmo considera os 12 meses de 2027.
    expect(challengeProgress({}, new Date(2026, 11, 30)).monthly).toBe(7_500);
  });

  it("cria a meta na primeira marcação e acompanha as marcações, sem recriar se excluída", () => {
    const demo = demoState(now);
    let s = toggleCell(demo, 299, now);
    const goal = () => goalsProgress(s, snapshot(s, now)).filter((p) => p.goal.kind === "desafio");
    expect(goal()).toHaveLength(1);
    expect(goal()[0]).toMatchObject({ saved: 300, monthly: 7_500 });
    s = toggleCell(s, 300, now);
    expect(goal()).toHaveLength(1);
    expect(goal()[0].saved).toBe(600);
    s = toggleCell({ ...s, goals: demo.goals }, 0, now);
    expect(goal()).toHaveLength(0);
  });
});
