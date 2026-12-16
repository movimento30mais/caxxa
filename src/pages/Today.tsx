import { useState } from "react";
import type { PageId } from "../App";
import { BillStatus, PageHead, dueText } from "../components/ui";
import { num } from "../components/FlowGrid";
import type { BillAlert, Snapshot } from "../lib/analytics";
import { payBill } from "../lib/bills";
import { CATEGORY_NAMES } from "../lib/categories";
import { companyEnabled } from "../lib/company";
import { ACCOUNT_LABEL, balanceOf, invest, today, receive, reconcile, setBalance, spend, transfer, type Receivable } from "../lib/ledger";
import { fmt, fmt0, monthLabel } from "../lib/months";
import { parseAmount } from "../lib/parse";
import { uid } from "../lib/seed";
import { useStore } from "../lib/store";
import { todayView, undoMovement } from "../lib/today";
import type { Account, Movement } from "../lib/types";

const KIND_LABEL: Record<Movement["kind"], string> = {
  saldo: "saldo informado",
  pagamento: "conta paga",
  recebimento: "recebido",
  transferencia: "transferência",
  gasto: "gasto",
  ajuste: "ajuste",
  aplicacao: "aplicação",
  resgate: "resgate",
};

const ask = (msg: string, v: number): number | null => {
  const raw = prompt(msg, num.format(v));
  if (raw === null) return null;
  const x = parseAmount(raw);
  return x ? Math.abs(x) : null;
};

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Atualizar o saldo de uma conta com o valor do extrato; se já havia saldo, confere a diferença. */
function BalanceForm({ account, onDone }: { account: Account; onDone: () => void }) {
  const { state, update } = useStore();
  const cur = balanceOf(state, account).value;
  const [raw, setRaw] = useState(cur !== null ? num.format(cur) : "");
  const [mode, setMode] = useState<"gasto" | "ajuste">("gasto");
  const [desc, setDesc] = useState("");
  const [lineId, setLineId] = useState("");
  const [category, setCategory] = useState("Diversos");
  const real = parseAmount(raw);
  const diff = cur !== null && real !== null && raw.trim() ? Math.round((real - cur) * 100) / 100 : 0;
  const lines = state.lines.filter((l) => l.group === "pessoal");

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (real === null || !raw.trim()) return;
    if (cur === null) update((s) => setBalance(s, account, real));
    else if (diff) {
      const line = lines.find((l) => l.id === lineId);
      update((s) =>
        reconcile(
          s,
          account,
          real,
          mode === "ajuste"
            ? { mode: "ajuste" }
            : { mode: "gasto", description: desc.trim() || (diff < 0 ? "Gasto não lançado" : "Entrada não lançada"), category: line?.category ?? category, lineId: line?.id },
        ),
      );
    }
    onDone();
  };

  return (
    <form className="today-form" onSubmit={save}>
      <label className="field">
        {cur === null ? `Quanto tem ${account === "pj" ? "no caixa da PJ" : "na conta"} agora?` : "Saldo do extrato agora"}
        <input autoFocus type="text" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="0,00" aria-label={`Saldo ${ACCOUNT_LABEL[account]}`} />
      </label>
      {diff !== 0 && (
        <div className="reconcile">
          <p>
            Pelo Caxxa seriam <b>{fmt(cur!)}</b>: diferença de <b className={diff < 0 ? "neg" : "pos"}>{fmt(diff)}</b>. O que foi?
          </p>
          <label className="radio">
            <input type="radio" checked={mode === "gasto"} onChange={() => setMode("gasto")} />
            {diff < 0 ? "Um gasto que não lancei" : "Uma entrada que não lancei"}
          </label>
          {mode === "gasto" && (
            <div className="row">
              <input type="text" placeholder={diff < 0 ? "Descrição (ex.: farmácia)" : "Descrição"} value={desc} onChange={(e) => setDesc(e.target.value)} aria-label="Descrição" />
              {account === "pessoal" && diff < 0 && (
                <select value={lineId} onChange={(e) => setLineId(e.target.value)} aria-label="Linha do orçamento">
                  <option value="">Fora do orçamento</option>
                  {lines.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              )}
              {!lineId && (
                <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria">
                  {CATEGORY_NAMES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              )}
            </div>
          )}
          <label className="radio">
            <input type="radio" checked={mode === "ajuste"} onChange={() => setMode("ajuste")} />
            Não sei, só ajustar o saldo
          </label>
        </div>
      )}
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn" onClick={onDone}>
          Cancelar
        </button>
        <button className="btn primary">{cur === null || diff ? "Salvar saldo" : "Saldo confere ✓"}</button>
      </div>
    </form>
  );
}

/** Gasto do dia a dia (mercado, farmácia...): sai da conta e consome o orçamento da linha escolhida. */
function QuickSpend({ snap }: { snap: Snapshot }) {
  const { state, update } = useStore();
  const lines = state.lines.filter((l) => l.group === "pessoal");
  const v = todayView(state, snap.month, snap.company);
  const first = v.variaveis[0]?.line.id ?? "";
  const [f, setF] = useState({ amount: "", desc: "", lineId: first, category: "Diversos", conta: "pessoal" as "pessoal" | "cartao" });

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseAmount(f.amount);
    if (!amount) return;
    const line = lines.find((l) => l.id === f.lineId);
    const description = f.desc.trim() || line?.name || "Gasto";
    const category = line?.category ?? f.category;
    if (f.conta === "cartao") {
      // No cartão, o dinheiro só sai na fatura (que já é uma conta do fluxo): fica só o lançamento.
      update((s) => ({
        ...s,
        transactions: [
          { id: uid("t"), date: today(), description, amount: -Math.abs(amount), category, account: "Cartão de crédito", source: "manual" as const },
          ...s.transactions,
        ],
      }));
    } else update((s) => spend(s, { account: "pessoal", amount: -Math.abs(amount), description, category, lineId: line?.id }));
    setF({ ...f, amount: "", desc: "" });
  };

  return (
    <form className="card" onSubmit={save}>
      <h2>Gasto rápido</h2>
      <p className="sub" style={{ marginBottom: 10 }}>
        Mercado, farmácia, uber… Debitado da conta, entra em Lançamentos e consome o orçamento da linha.
      </p>
      <div className="row quick-spend">
        <input type="text" inputMode="decimal" placeholder="Valor" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} aria-label="Valor do gasto" required />
        <input type="text" placeholder="Descrição (opcional)" value={f.desc} onChange={(e) => setF({ ...f, desc: e.target.value })} aria-label="Descrição do gasto" />
        <select value={f.lineId} onChange={(e) => setF({ ...f, lineId: e.target.value })} aria-label="Orçamento">
          {lines.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
          <option value="">Fora do orçamento</option>
        </select>
        {!f.lineId && (
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Categoria">
            {CATEGORY_NAMES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
        <select value={f.conta} onChange={(e) => setF({ ...f, conta: e.target.value as "pessoal" | "cartao" })} aria-label="Pago com">
          <option value="pessoal">Débito/Pix</option>
          <option value="cartao">Cartão de crédito</option>
        </select>
        <button className="btn primary">Lançar</button>
      </div>
    </form>
  );
}

export default function Today({ snap, go }: { snap: Snapshot; go: (p: PageId) => void }) {
  const { state, update } = useStore();
  const month = snap.month;
  const v = todayView(state, month, snap.company);
  const pj = companyEnabled(state.company);
  const [editing, setEditing] = useState<Account | null>(null);
  const movements = [...(state.movements ?? [])].reverse().slice(0, 12);

  const pay = (a: BillAlert) => {
    const b = a.bill;
    const amount = b.computed ? b.amount : ask(`Valor pago de "${b.name}":`, b.amount);
    if (amount) update((s) => payBill(s, b, month, amount));
  };
  const rec = (r: Receivable) => {
    const amount = ask(`Valor recebido de "${r.name}"${r.account === "pj" ? " (na PJ)" : ""}:`, r.amount);
    if (amount) update((s) => receive(s, r, month, amount));
  };

  const balanceCard = (account: Account, value: number | null) => (
    <div className={`card stat today-balance ${value === null ? "empty-balance" : ""}`}>
      <div className="label">{account === "pj" ? `Caixa da PJ agora` : "Na conta agora"}</div>
      {editing === account ? (
        <BalanceForm account={account} onDone={() => setEditing(null)} />
      ) : value === null ? (
        <>
          <div className="value">—</div>
          <button className="btn primary" onClick={() => setEditing(account)}>
            Informar saldo {account === "pj" ? "da PJ" : "da conta"}
          </button>
        </>
      ) : (
        <>
          <div className={`value ${value < 0 ? "neg" : ""}`}>{fmt(value)}</div>
          <div className="delta">
            {(() => {
              const a = balanceOf(state, account).anchor;
              return a ? `informado em ${ddmm(a.date)} + movimentos` : "";
            })()}
          </div>
          <button className="btn small" onClick={() => setEditing(account)}>
            Atualizar / conferir
          </button>
        </>
      )}
    </div>
  );

  const billRow = (a: BillAlert) => (
    <div className="list-item" key={a.bill.id}>
      <div className="grow">
        <div className="ellipsis">{a.bill.name}</div>
        <div className="sub">{dueText(a)}</div>
      </div>
      <BillStatus alert={a} />
      <b>{fmt0(a.bill.amount)}</b>
      <button className="btn small primary" onClick={() => pay(a)}>
        Pagar
      </button>
    </div>
  );

  const recRow = (r: Receivable) => (
    <div className="list-item" key={r.id}>
      <div className="grow">
        <div className="ellipsis">{r.name}</div>
        <div className="sub">
          {r.account === "pj" ? "entra no caixa da PJ" : "entra na conta"} · previsto dia {r.day}
        </div>
      </div>
      <b className="pos">{fmt0(r.amount)}</b>
      <button className="btn small primary" onClick={() => rec(r)}>
        Recebi
      </button>
    </div>
  );

  const t = v.transferencia;

  return (
    <>
      <PageHead title="Hoje" sub={`Saldo real das contas e o que falta em ${monthLabel(month)}`} />

      <div className={`grid ${pj ? "g4" : "g3"}`}>
        {balanceCard("pessoal", v.pessoal)}
        {pj && balanceCard("pj", v.pj)}
        <div className="card stat">
          <div className="label">Até o fim do mês</div>
          <div className="value">
            <span className="neg">−{fmt0(v.totalPagar)}</span> <span className="pos">+{fmt0(v.totalReceber)}</span>
          </div>
          <div className="delta">a pagar · a receber (conta pessoal)</div>
        </div>
        <div className="card stat">
          <div className="label">Previsto no fim de {monthLabel(month)}</div>
          <div className={`value ${v.previsto !== null && v.previsto < 0 ? "neg" : ""}`}>{v.previsto === null ? "—" : fmt0(v.previsto)}</div>
          <div className="delta">{v.previsto === null ? "informe o saldo da conta" : "saldo agora − a pagar + a receber"}</div>
        </div>
      </div>

      {v.pessoal === null && (
        <div className="card today-tip" style={{ marginTop: 16 }}>
          <b>Comece pelo saldo de agora.</b> Informe quanto tem na conta hoje. A partir daí, cada conta paga, receita recebida e gasto lançado atualiza o
          saldo sozinho. Contas já pagas antes de informar o saldo: marque como pagas e depois atualize o saldo com o valor do extrato.
        </div>
      )}

      {/* Sugestões: transferência da PJ e o que fazer com a sobra (ou a falta) na conta. */}
      {(t.amount > 0 || v.aplicarAgora > 0 || v.resgatar > 0 || v.faltaAgora > 0) && (
        <div className="card today-suggest" style={{ marginTop: 16 }}>
          <h2>Sugestões</h2>
          <div className="list">
            {t.amount > 0 && (
              <div className="list-item">
                <div className="grow">
                  <b>Transferir {fmt(t.amount)} da PJ para a conta pessoal</b>
                  <div className="sub">
                    Pró-labore + lucro de {monthLabel(month)}: {fmt0(t.planned)}
                    {t.done > 0 && ` · já transferido ${fmt0(t.done)}`}
                    {v.pj !== null && t.amount < t.planned - t.done && " · limitado ao caixa da PJ agora"}
                  </div>
                </div>
                <button
                  className="btn small"
                  onClick={() => {
                    const x = ask("Valor a transferir da PJ para a conta pessoal:", t.amount);
                    if (x) update((s) => transfer(s, x));
                  }}
                >
                  Outro valor
                </button>
                <button className="btn small primary" onClick={() => update((s) => transfer(s, t.amount))}>
                  Transferir
                </button>
              </div>
            )}
            {v.faltaAgora > 0 && v.resgatar === 0 && (
              <div className="list-item">
                <div className="grow">
                  <b>Faltam {fmt(v.faltaAgora)} para pagar as contas antes de entrar dinheiro</b>
                  <div className="sub">O mês fecha positivo, mas as contas vencem antes dos recebimentos. Resgate só o necessário ou pague depois de receber.</div>
                </div>
                <button className="btn small" onClick={() => update((s) => invest(s, -v.faltaAgora))}>
                  Resgatar {fmt0(v.faltaAgora)}
                </button>
              </div>
            )}
            {v.resgatar > 0 && (
              <div className="list-item">
                <div className="grow">
                  <b>Resgatar {fmt(v.resgatar)} do investimento</b>
                  <div className="sub">O saldo previsto no fim do mês ({fmt0(v.previsto ?? 0)}) fica abaixo do que você quer manter na conta ({fmt0(v.manter)}).</div>
                </div>
                <button
                  className="btn small primary"
                  onClick={() => {
                    const x = ask("Valor a resgatar do investimento:", v.resgatar);
                    if (x) update((s) => invest(s, -x));
                  }}
                >
                  Resgatar
                </button>
              </div>
            )}
            {v.aplicarAgora > 0 && (
              <div className="list-item">
                <div className="grow">
                  <b>Aplicar {fmt(v.aplicarAgora)}</b>
                  <div className="sub">
                    Sobra depois de todas as contas do mês, mantendo {fmt0(v.manter)} na conta.
                    {v.previsto !== null && v.previsto - v.manter > v.aplicarAgora + 1 && ` Quando entrarem os recebimentos, dá para aplicar mais ${fmt0(v.previsto - v.manter - v.aplicarAgora)}.`}
                  </div>
                </div>
                <button
                  className="btn small primary"
                  onClick={() => {
                    const x = ask("Valor a aplicar no investimento:", v.aplicarAgora);
                    if (x) update((s) => invest(s, x));
                  }}
                >
                  Aplicar
                </button>
              </div>
            )}
          </div>
          <label className="field keep-field">
            Manter na conta (R$)
            <input
              key={v.manter}
              type="text"
              inputMode="decimal"
              defaultValue={num.format(v.manter)}
              onBlur={(e) => {
                const x = parseAmount(e.target.value);
                if (x === null) return;
                update((s) => ({ ...s, settings: { ...s.settings, keepInAccount: Math.abs(x) } }));
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </label>
        </div>
      )}

      <div className="grid g2" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="card-head">
            <h2>A pagar em {monthLabel(month)}</h2>
            <button className="btn ghost small" onClick={() => go("contas")}>
              Todas as contas →
            </button>
          </div>
          <div className="list">{v.aPagar.length ? v.aPagar.map(billRow) : <div className="empty">Tudo pago 🎉</div>}</div>
          {pj && v.aPagarPJ.length > 0 && (
            <>
              <h3 style={{ marginTop: 14 }}>Da empresa (sai do caixa da PJ)</h3>
              <div className="list">{v.aPagarPJ.map(billRow)}</div>
            </>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <h2>A receber em {monthLabel(month)}</h2>
          </div>
          <div className="list">
            {v.aReceber.map(recRow)}
            {pj && t.planned - t.done > 0 && (
              <div className="list-item">
                <div className="grow">
                  <div className="ellipsis">Pró-labore + lucro (da PJ)</div>
                  <div className="sub">entra pela transferência sugerida acima</div>
                </div>
                <b className="pos">{fmt0(t.planned - t.done)}</b>
              </div>
            )}
            {!v.aReceber.length && !(pj && t.planned - t.done > 0) && <div className="empty">Nada mais a receber na conta pessoal.</div>}
          </div>
          {pj && v.aReceberPJ.length > 0 && (
            <>
              <h3 style={{ marginTop: 14 }}>Faturamento da PJ</h3>
              <div className="list">{v.aReceberPJ.map(recRow)}</div>
            </>
          )}
          {v.recebidos.length > 0 && (
            <p className="sub" style={{ marginTop: 10 }}>
              Já recebido: {v.recebidos.map((r) => `${r.name} ${fmt0(r.payment?.amount ?? r.amount)}`).join(" · ")}
            </p>
          )}
        </div>
      </div>

      <div className="grid g2" style={{ marginTop: 16 }}>
        <QuickSpend snap={snap} />
        <div className="card">
          <h2>Orçamento do dia a dia</h2>
          <p className="sub" style={{ marginBottom: 10 }}>
            Despesas que não são contas (ocultas em Contas a pagar). O que sobra do orçamento entra no "a pagar".
          </p>
          <div className="list">
            {v.variaveis.length ? (
              v.variaveis.map((x) => {
                const pct = x.planned ? Math.min(100, (x.spent / x.planned) * 100) : 0;
                return (
                  <div className="list-item budget-item" key={x.line.id}>
                    <div className="grow">
                      <div className="row" style={{ justifyContent: "space-between" }}>
                        <span>{x.line.name}</span>
                        <span className={x.spent > x.planned ? "neg" : "sub"}>
                          {fmt0(x.spent)} de {fmt0(x.planned)}
                        </span>
                      </div>
                      <div className="progress">
                        <div style={{ width: `${pct}%`, background: x.spent > x.planned ? "var(--bad)" : undefined }} />
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="empty">Nenhuma despesa variável. Em Contas a pagar, use ⊘ nas despesas que não são contas (ex.: Mercado).</div>
            )}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h2>Últimos movimentos</h2>
        <div className="list">
          {movements.length ? (
            movements.map((m) => (
              <div className="list-item" key={m.id}>
                <div className="grow">
                  <div className="ellipsis">{m.description}</div>
                  <div className="sub">
                    {ddmm(m.date)} · {ACCOUNT_LABEL[m.account]} · {KIND_LABEL[m.kind]}
                  </div>
                </div>
                <b className={m.kind === "saldo" ? "" : m.amount < 0 ? "neg" : "pos"}>
                  {m.kind === "saldo" ? fmt(m.amount) : `${m.amount > 0 ? "+" : ""}${fmt(m.amount)}`}
                </b>
                <button
                  className="btn ghost small"
                  title="Desfazer"
                  aria-label={`Desfazer ${m.description}`}
                  onClick={() => confirm(`Desfazer "${m.description}"?${m.ref?.startsWith("bill:") ? " A conta volta para em aberto." : m.ref?.startsWith("rec:") ? " A receita volta para a receber." : ""}`) && update((s) => undoMovement(s, m.id))}
                >
                  ↶
                </button>
              </div>
            ))
          ) : (
            <div className="empty">Nenhum movimento ainda.</div>
          )}
        </div>
      </div>
    </>
  );
}
