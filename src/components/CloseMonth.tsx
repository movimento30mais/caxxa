import { useState } from "react";
import { balanceOf } from "../lib/ledger";
import { closeMonth, projectedClosing, reopenLastMonth } from "../lib/closeMonth";
import { addMonths, currentMonth, fmt0, monthLabel } from "../lib/months";
import { parseAmount } from "../lib/parse";
import { useStore } from "../lib/store";
import { num } from "./FlowGrid";

const diff = (real: number, prev: number) => {
  const d = Math.round((real - prev) * 100) / 100;
  if (!d) return <span className="sub">= previsto</span>;
  return <span className={d > 0 ? "pos" : "neg"}>{`${d > 0 ? "+" : ""}${fmt0(d)} vs previsto`}</span>;
};

/** Fechamento do mês: informa os saldos reais do fim do primeiro mês do fluxo e avança o fluxo. */
export function CloseMonth() {
  const { state, update } = useStore();
  const month = state.settings.startMonth;
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const closed = state.closedMonths ?? [];
  const over = month < currentMonth();

  const proj = projectedClosing(state);
  // Saldos reais da tela Hoje (quando informados) já preenchem o fechamento; senão, vale o previsto.
  const agora: Record<string, number | null> = { conta: balanceOf(state, "pessoal").value, pj: balanceOf(state, "pj").value };
  // Só depois que o mês acabou: no meio do mês o saldo de agora ainda não é o do fim do mês.
  const fromToday = (key: string) => (month < currentMonth() ? (agora[key] ?? null) : null);
  const field = (key: string, prev: number) => values[key] ?? num.format(fromToday(key) ?? prev);
  const read = (key: string, prev: number) => parseAmount(field(key, prev)) ?? prev;

  const start = () => {
    setValues({});
    setOpen(true);
  };

  const confirmClose = () => {
    const real = {
      saldoConta: read("conta", proj.saldoConta),
      investimentos: Object.fromEntries(state.investments.map((i) => [i.id, read(i.id, proj.investimentos[i.id] ?? 0)])),
      caixaPJ: proj.caixaPJ !== undefined ? read("pj", proj.caixaPJ) : undefined,
    };
    update((s) => closeMonth(s, real));
    setOpen(false);
  };

  const input = (key: string, label: string, prev: number) => {
    const v = read(key, prev);
    return (
      <label className="field close-field" key={key}>
        {label}
        <input type="text" inputMode="decimal" value={field(key, prev)} onChange={(e) => setValues((x) => ({ ...x, [key]: e.target.value }))} />
        <span className="sub">
          previsto {fmt0(prev)} · {diff(v, prev)}
          {fromToday(key) !== null && values[key] === undefined && " · saldo de Hoje"}
        </span>
      </label>
    );
  };

  return (
    <div className={`card close-month ${over && !open ? "due" : ""}`} style={{ marginBottom: 16 }}>
      <div className="card-head">
        <h2>
          {open ? `Fechar ${monthLabel(month)}` : over ? `${monthLabel(month)} já terminou` : `Mês em andamento: ${monthLabel(month)}`}
        </h2>
        {!open && (
          <button className={`btn ${over ? "primary" : ""}`} onClick={start}>
            Fechar {monthLabel(month)}
          </button>
        )}
      </div>

      {!open && (
        <p className="sub" style={{ fontSize: 13 }}>
          {over
            ? `Feche o mês com os saldos reais do extrato para o fluxo começar em ${monthLabel(currentMonth())} com os números certos.`
            : "No fim do mês, informe os saldos reais do extrato: o fluxo avança um mês e passa a partir deles."}
        </p>
      )}

      {open && (
        <>
          <p className="sub" style={{ fontSize: 13, marginBottom: 10 }}>
            Informe os saldos do <b>fim de {monthLabel(month)}</b> conforme o extrato (já vêm preenchidos com o saldo atual da tela Hoje, quando informado, ou
            com o previsto). O fluxo passa a começar em{" "}
            {monthLabel(addMonths(month, 1))} a partir deles, e o novo último mês recebe a Base de cada linha.
          </p>
          <div className="grid g3 close-grid">
            {input("conta", "Saldo em conta", proj.saldoConta)}
            {state.investments.map((i) => input(i.id, i.name, proj.investimentos[i.id] ?? 0))}
            {proj.caixaPJ !== undefined && input("pj", `Caixa da PJ (${state.company.name})`, proj.caixaPJ)}
          </div>
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
            <button className="btn" onClick={() => setOpen(false)}>
              Cancelar
            </button>
            <button className="btn primary" onClick={confirmClose}>
              Fechar {monthLabel(month)}
            </button>
          </div>
        </>
      )}

      {closed.length > 0 && (
        <details className="close-history">
          <summary>Meses fechados ({closed.length}) — previsto x realizado</summary>
          <div className="list">
            {[...closed].reverse().map((c, k) => {
              const invPrev = Object.values(c.previsto.investimentos).reduce((a, b) => a + b, 0);
              const invReal = Object.values(c.realizado.investimentos).reduce((a, b) => a + b, 0);
              const tot = c.realizado.saldoConta + invReal + (c.realizado.caixaPJ ?? 0) - (c.previsto.saldoConta + invPrev + (c.previsto.caixaPJ ?? 0));
              return (
                <div className="list-item" key={c.month}>
                  <div className="grow">
                    <b>{monthLabel(c.month)}</b>
                    <div className="sub">
                      Conta {fmt0(c.realizado.saldoConta)} ({diff(c.realizado.saldoConta, c.previsto.saldoConta)}) · Investimentos {fmt0(invReal)} ({diff(invReal, invPrev)})
                      {c.realizado.caixaPJ !== undefined && <> · Caixa PJ {fmt0(c.realizado.caixaPJ)}</>}
                    </div>
                    <div className="sub">
                      Total: {tot === 0 ? "igual ao previsto" : <span className={tot > 0 ? "pos" : "neg"}>{`${tot > 0 ? "+" : ""}${fmt0(tot)} em relação ao previsto`}</span>}
                    </div>
                  </div>
                  {k === 0 && (
                    <button
                      className="btn small"
                      onClick={() =>
                        confirm(`Reabrir ${monthLabel(c.month)}? O fluxo volta a começar nele, com os saldos de antes do fechamento.`) &&
                        update((s) => reopenLastMonth(s))
                      }
                    >
                      Reabrir
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}

