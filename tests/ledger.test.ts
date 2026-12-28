import { describe, expect, it } from "vitest";
import { billsForMonth, payBill } from "../src/lib/bills";
import { closeMonth } from "../src/lib/closeMonth";
import { computeCompany } from "../src/lib/company";
import { balanceOf, invest, receivablesForMonth, receive, reconcile, setBalance, spend, suggestedTransfer, transfer } from "../src/lib/ledger";
import { demoState } from "../src/lib/seed";
import { todayView, undoMovement } from "../src/lib/today";
import type { AppState } from "../src/lib/types";
import { snapshot } from "../src/lib/analytics";

const view = (s: AppState) => {
  const snap = snapshot(s, now);
  return todayView(s, month, snap.company, snap.flow, now);
};

const now = new Date(2026, 11, 16, 10); // 16/dez/2026
const month = "2026-12";
/** Exemplo sem nada pago nem recebido no mês. */
const base = (): AppState => {
  const s = demoState(now);
  return { ...s, receipts: {}, lineBills: Object.fromEntries(Object.entries(s.lineBills!).map(([k, v]) => [k, { ...v, paid: [] }])) };
};
const pj = (): AppState => {
  const s = base();
  return { ...s, company: { ...s.company, enabled: true } };
};
const bill = (s: AppState, name: string) => {
  const all = billsForMonth(s, month);
  return [...all.visible, ...all.hidden].find((b) => b.name === name)!;
};

describe("saldo agora e movimentos", () => {
  it("sem saldo informado, o saldo é desconhecido", () => {
    expect(balanceOf(base(), "pessoal").value).toBeNull();
  });

  it("saldo informado + contas pagas + gastos", () => {
    let s = setBalance(base(), "pessoal", 5000, now);
    s = payBill(s, bill(s, "Aluguel + condomínio"), month, 1800, now);
    s = spend(s, { account: "pessoal", amount: -120, description: "Farmácia", category: "Saúde" }, now);
    expect(balanceOf(s, "pessoal").value).toBe(3080);
    // O gasto também vira lançamento.
    expect(s.transactions.some((t) => t.description === "Farmácia" && t.amount === -120)).toBe(true);
  });

  it("despesa da empresa sai do caixa da PJ, não da conta pessoal", () => {
    let s = setBalance(pj(), "pessoal", 1000, now);
    s = setBalance(s, "pj", 2000, now);
    s = payBill(s, bill(s, "Contabilidade"), month, 300, now);
    expect(balanceOf(s, "pj").value).toBe(1700);
    expect(balanceOf(s, "pessoal").value).toBe(1000);
  });

  it("desfazer o pagamento pelo movimento volta a conta para em aberto e o saldo", () => {
    let s = setBalance(base(), "pessoal", 5000, now);
    s = payBill(s, bill(s, "Cartão de crédito"), month, 1250, now);
    const mv = s.movements!.find((m) => m.kind === "pagamento")!;
    s = undoMovement(s, mv.id);
    expect(balanceOf(s, "pessoal").value).toBe(5000);
    expect(bill(s, "Cartão de crédito").paid).not.toContain(month);
    expect(s.lines.find((l) => l.name === "Cartão de crédito")!.values[month]).toBe(-1200);
  });
});

describe("conferência do saldo", () => {
  it("diferença vira gasto não lançado, ligado ao orçamento", () => {
    let s = setBalance(base(), "pessoal", 5000, now);
    const mercado = s.lines.find((l) => l.name === "Mercado")!;
    s = reconcile(s, "pessoal", 4700, { mode: "gasto", description: "Mercado da semana", category: "Alimentação", lineId: mercado.id }, now);
    expect(balanceOf(s, "pessoal").value).toBe(4700);
    const v = view(s);
    expect(v.variaveis.find((x) => x.line.id === mercado.id)?.spent).toBe(300);
  });

  it("ou só ajusta o saldo", () => {
    let s = setBalance(base(), "pessoal", 5000, now);
    s = reconcile(s, "pessoal", 5100, { mode: "ajuste" }, now);
    expect(balanceOf(s, "pessoal").value).toBe(5100);
    expect(s.movements!.filter((m) => m.kind === "saldo")).toHaveLength(2);
  });
});

describe("a receber", () => {
  it("receber o salário entra na conta e em Lançamentos; valor diferente passa a valer no fluxo", () => {
    let s = setBalance(base(), "pessoal", 100, now);
    const sal = receivablesForMonth(s, month).find((r) => r.name === "Salário")!;
    s = receive(s, sal, month, 6400, now);
    expect(balanceOf(s, "pessoal").value).toBe(6500);
    expect(s.lines.find((l) => l.name === "Salário")!.values[month]).toBe(6400);
    expect(receivablesForMonth(s, month).find((r) => r.name === "Salário")!.received).toBe(true);
    // Desfazer restaura o previsto.
    s = undoMovement(s, s.movements!.find((m) => m.kind === "recebimento")!.id);
    expect(balanceOf(s, "pessoal").value).toBe(100);
    expect(s.lines.find((l) => l.name === "Salário")!.values[month]).toBe(6500);
    expect(s.transactions.some((t) => t.externalId?.startsWith("rec:"))).toBe(false);
  });

  it("faturamento entra no caixa da PJ e a transferência para a pessoa é sugerida", () => {
    let s = setBalance(pj(), "pessoal", 0, now);
    s = setBalance(s, "pj", 0, now);
    const fat = receivablesForMonth(s, month).find((r) => r.account === "pj")!;
    s = receive(s, fat, month, 8000, now);
    expect(balanceOf(s, "pj").value).toBe(8000);
    const company = computeCompany(s.settings, s.company);
    const sug = suggestedTransfer(s, month, company);
    // 8000 − 6% Simples − 300 contabilidade = 7220 (pró-labore 1500 + lucro 5720)
    expect(sug.planned).toBe(7220);
    expect(sug.amount).toBe(7220);
    s = transfer(s, sug.amount, now);
    expect(balanceOf(s, "pj").value).toBe(780);
    expect(balanceOf(s, "pessoal").value).toBe(7220);
    expect(suggestedTransfer(s, month, company).amount).toBe(0);
    // Desfazer a transferência tira dos dois lados.
    s = undoMovement(s, s.movements!.find((m) => m.kind === "transferencia")!.id);
    expect(balanceOf(s, "pj").value).toBe(8000);
    expect(balanceOf(s, "pessoal").value).toBe(0);
  });

  it("transferência sugerida é limitada ao caixa da PJ agora", () => {
    const s = setBalance(pj(), "pj", 1000, now);
    expect(suggestedTransfer(s, month, computeCompany(s.settings, s.company)).amount).toBe(1000);
  });
});

describe("tela Hoje: previsto no fim do mês e sugestões", () => {
  it("saldo − a pagar + a receber; sugere aplicar a sobra mantendo um valor na conta", () => {
    let s = setBalance(base(), "pessoal", 10000, now);
    s = { ...s, settings: { ...s.settings, keepInAccount: 1000 } };
    const v = view(s);
    // A pagar: aluguel 1800 + cartão 1200 + luz 250 (contas) + mercado 900 + transporte 400 + lazer 300 (orçamento) = 4850
    expect(v.totalPagar).toBe(4850);
    // A receber: salário 6500 + 13º 6500
    expect(v.totalReceber).toBe(13000);
    expect(v.previsto).toBe(18150);
    // Menor saldo: hoje, depois das contas atrasadas e do orçamento e antes das receitas: 10000 − 3000 − 1600
    expect(v.minimo).toEqual({ value: 5400, day: 16 });
    expect(v.aplicarAgora).toBe(4400);
    expect(v.resgatar).toBe(0);
    s = invest(s, v.aplicarAgora, now);
    expect(balanceOf(s, "pessoal").value).toBe(5600);
  });

  it("sugere resgatar quando o fim do mês fica abaixo do que se quer manter", () => {
    let s = base();
    s = { ...s, lines: s.lines.filter((l) => l.group !== "renda") };
    s = setBalance(s, "pessoal", 3000, now);
    const v = view(s);
    expect(v.previsto).toBe(3000 - 4850);
    expect(v.resgatar).toBe(1850);
    expect(v.minimo?.day).toBe(20);
    expect(v.aplicarAgora).toBe(0);
  });

  it("empresa: faturamento e pró-labore + lucro no dia 28, em ordem", () => {
    let s = setBalance(pj(), "pessoal", 1000, now);
    s = setBalance(s, "pj", 0, now);
    const v = view(s);
    const d28 = v.agenda.filter((a) => a.day === 28);
    expect(d28.map((a) => a.kind)).toEqual(["receber", "transferir", "transferir"]);
    // As despesas da PJ (Simples 480 + contabilidade 300) vencem dia 20, antes do faturamento.
    expect(v.agenda.find((x) => x.day === 20 && x.account === "pj" && x.kind === "pagar")).toBeTruthy();
    expect(d28[0]).toMatchObject({ account: "pj", amount: 8000, pjAfter: 7220 });
    expect(d28.slice(1).map((a) => a.title).sort()).toEqual(["Lucro distribuído", "Pró-labore"]);
    // Pró-labore 1500 + lucro 5720 saem da PJ e entram na conta pessoal no dia 28.
    expect(d28[1].amount + d28[2].amount).toBe(7220);
    expect(d28[2].pjAfter).toBe(0);
    expect(d28[2].pessoalAfter! - d28[0].pessoalAfter!).toBe(7220);
    expect(v.previstoPJ).toBe(0);
  });

  it("o dia pode ser trocado na empresa", () => {
    let s = pj();
    s = { ...s, company: { ...s.company, receiveDay: 10, withdrawDay: 12 } };
    s = setBalance(s, "pessoal", 0, now);
    const v = view(s);
    expect(v.agenda.find((a) => a.kind === "receber" && a.account === "pj")?.dueDay).toBe(10);
    expect(v.agenda.find((a) => a.kind === "transferir")?.dueDay).toBe(12);
  });
});

describe("sem saldo informado, valem os dados do app", () => {
  it("saldo inicial do mês pelo fluxo − contas pagas ± recebimentos", () => {
    let s = base();
    expect(view(s).pessoal).toEqual({ value: 6500, source: "app" });
    s = payBill(s, bill(s, "Aluguel + condomínio"), month, 1800, now);
    expect(view(s).pessoal.value).toBe(4700);
    s = receive(s, receivablesForMonth(s, month).find((r) => r.name === "Salário")!, month, 6500, now);
    expect(view(s).pessoal.value).toBe(11200);
  });

  it("conferir com o extrato parte do saldo do app", () => {
    let s = base();
    s = reconcile(s, "pessoal", 6400, { mode: "gasto", description: "Padaria", category: "Alimentação" }, now, view(s).pessoal.value);
    expect(view(s).pessoal).toMatchObject({ value: 6400, source: "informado" });
    expect(s.transactions.some((t) => t.description === "Padaria" && t.amount === -100)).toBe(true);
  });
});

describe("fechar mês com o saldo real", () => {
  it("o saldo da conta continua valendo depois do fechamento", () => {
    let s = setBalance(base(), "pessoal", 4321, now);
    s = closeMonth(s, { saldoConta: 4321, investimentos: {}, caixaPJ: undefined }, now);
    expect(s.settings.openingBalance).toBe(4321);
    expect(balanceOf(s, "pessoal").value).toBe(4321);
  });
});
