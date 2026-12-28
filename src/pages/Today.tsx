import { useState } from "react";
import type { PageId } from "../App";
import { num } from "../components/FlowGrid";
import { PageHead } from "../components/ui";
import type { Snapshot } from "../lib/analytics";
import { payBill } from "../lib/bills";
import { CATEGORY_NAMES } from "../lib/categories";
import { ACCOUNT_LABEL, invest, receive, reconcile, setBalance, spend, today, transfer } from "../lib/ledger";
import { fmt, fmt0, monthLabel } from "../lib/months";
import { parseAmount } from "../lib/parse";
import { uid } from "../lib/seed";
import { useStore } from "../lib/store";
import { todayView, undoMovement, type AgendaItem, type NowBalance } from "../lib/today";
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
const pad = (n: number) => String(n).padStart(2, "0");

/** Conferir o saldo de uma conta com o extrato; a diferença vira gasto não lançado ou ajuste. */
function BalanceForm({ account, current, onDone }: { account: Account; current: number | null; onDone: () => void }) {
  const { state, update } = useStore();
  const [raw, setRaw] = useState(current !== null ? num.format(current) : "");
  const [mode, setMode] = useState<"gasto" | "ajuste">("gasto");
  const [desc, setDesc] = useState("");
  const [lineId, setLineId] = useState("");
  const [category, setCategory] = useState("Diversos");
  const real = parseAmount(raw);
  const diff = current !== null && real !== null && raw.trim() ? Math.round((real - current) * 100) / 100 : 0;
  const lines = state.lines.filter((l) => l.group === "pessoal");

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (real === null || !raw.trim()) return;
    if (current === null || !diff) update((s) => setBalance(s, account, real));
    else {
      const line = lines.find((l) => l.id === lineId);
      update((s) =>
        reconcile(
          s,
          account,
          real,
          mode === "ajuste"
            ? { mode: "ajuste" }
            : { mode: "gasto", description: desc.trim() || (diff < 0 ? "Gasto não lançado" : "Entrada não lançada"), category: line?.category ?? category, lineId: line?.id },
          new Date(),
          current,
        ),
      );
    }
    onDone();
  };

  return (
    <form className="today-form" onSubmit={save}>
      <label className="field">
        Saldo do extrato agora
        <input autoFocus type="text" inputMode="decimal" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="0,00" aria-label={`Saldo ${ACCOUNT_LABEL[account]}`} />
      </label>
      {diff !== 0 && (
        <div className="reconcile">
          <p>
            Pelo app seriam <b>{fmt(current!)}</b>: diferença de <b className={diff < 0 ? "neg" : "pos"}>{fmt(diff)}</b>. O que foi?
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
        <button className="btn primary">{current === null || diff ? "Salvar saldo" : "Saldo confere ✓"}</button>
      </div>
    </form>
  );
}

/** Gasto do dia a dia (mercado, farmácia...): sai da conta e consome o orçamento da linha escolhida. */
function QuickSpend({ defaultLine }: { defaultLine: string }) {
  const { state, update } = useStore();
  const lines = state.lines.filter((l) => l.group === "pessoal");
  const [f, setF] = useState({ amount: "", desc: "", lineId: defaultLine, category: "Diversos", conta: "pessoal" as "pessoal" | "cartao" });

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
        transactions: [{ id: uid("t"), date: today(), description, amount: -Math.abs(amount), category, account: "Cartão de crédito", source: "manual" as const }, ...s.transactions],
      }));
    } else update((s) => spend(s, { account: "pessoal", amount: -Math.abs(amount), description, category, lineId: line?.id }));
    setF({ ...f, amount: "", desc: "" });
  };

  return (
    <form className="card" onSubmit={save}>
      <h2>Lançar um gasto</h2>
      <p className="sub" style={{ marginBottom: 10 }}>
        Mercado, farmácia, uber… No débito/Pix sai da conta; no cartão, só entra em Lançamentos (a fatura já está na agenda).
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

const ACTION: Record<AgendaItem["kind"], string> = { pagar: "Pagar", receber: "Recebi", transferir: "Transferir", orcamento: "" };

export default function Today({ snap, go }: { snap: Snapshot; go: (p: PageId) => void }) {
  const { state, update } = useStore();
  const month = snap.month;
  const v = todayView(state, month, snap.company, snap.flow);
  const [editing, setEditing] = useState<Account | null>(null);
  const movements = [...(state.movements ?? [])].reverse().slice(0, 15);
  const pj = v.pj !== null;

  const act = (it: AgendaItem) => {
    if (it.kind === "pagar" && it.bill) {
      const amount = it.computed ? it.amount : ask(`Valor pago de "${it.title}":`, it.amount);
      if (amount) update((s) => payBill(s, it.bill!, month, amount));
    } else if (it.kind === "receber" && it.receivable) {
      const amount = ask(`Valor recebido de "${it.title}"${it.account === "pj" ? " (no caixa da PJ)" : ""}:`, it.amount);
      if (amount) update((s) => receive(s, it.receivable!, month, amount));
    } else if (it.kind === "transferir" && it.withdrawal) {
      const amount = ask(`Transferir "${it.title}" da PJ para a conta pessoal:`, it.amount);
      if (amount) update((s) => transfer(s, amount, new Date(), { id: it.withdrawal!.lineId, name: it.withdrawal!.name }));
    }
  };

  const balanceCard = (account: Account, b: NowBalance, previsto: number | null) => (
    <div className="card account-card">
      <div className="card-head">
        <h2>{account === "pj" ? `Caixa da PJ` : "Conta pessoal"}</h2>
        {editing !== account && (
          <button className="btn small" onClick={() => setEditing(account)}>
            Conferir com o extrato
          </button>
        )}
      </div>
      {editing === account ? (
        <BalanceForm account={account} current={b.value} onDone={() => setEditing(null)} />
      ) : (
        <div className="account-nums">
          <div>
            <div className="label">Agora</div>
            <div className={`value ${b.value !== null && b.value < 0 ? "neg" : ""}`}>{b.value === null ? "—" : fmt(b.value)}</div>
            <div className="sub">{b.source === "informado" ? `extrato de ${ddmm(b.date!)} + movimentos` : "pelos dados do app"}</div>
          </div>
          <div className="arrow" aria-hidden>
            →
          </div>
          <div>
            <div className="label">Fim de {monthLabel(month)}</div>
            <div className={`value ${previsto !== null && previsto < 0 ? "neg" : ""}`}>{previsto === null ? "—" : fmt0(previsto)}</div>
            <div className="sub">depois da agenda abaixo</div>
          </div>
        </div>
      )}
    </div>
  );

  // Agenda agrupada por dia.
  const days: { day: number; items: AgendaItem[] }[] = [];
  for (const it of v.agenda) {
    const g = days[days.length - 1];
    if (g && g.day === it.day) g.items.push(it);
    else days.push({ day: it.day, items: [it] });
  }
  const [y, m] = month.split("-");
  const dayLabel = (d: number) => {
    const wd = new Date(Number(y), Number(m) - 1, d).toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "");
    return d === v.day ? `Hoje · ${pad(d)}/${m}` : `${wd} · ${pad(d)}/${m}`;
  };

  const effect = (it: AgendaItem) => {
    if (it.kind === "transferir") return <span className="agenda-amount">{fmt0(it.amount)}</span>;
    const plus = it.kind === "receber";
    return <span className={`agenda-amount ${plus ? "pos" : "neg"}`}>{`${plus ? "+" : "−"}${fmt0(it.amount)}`}</span>;
  };

  const where = (it: AgendaItem) =>
    it.kind === "transferir" ? "PJ → conta pessoal" : it.kind === "orcamento" ? "Mercado, transporte, lazer… ao longo do mês" : it.account === "pj" ? "caixa da PJ" : "conta pessoal";

  return (
    <>
      <PageHead title="Hoje" sub={`${monthLabel(month)}: quanto tem agora, o que falta pagar e receber, e com quanto termina o mês`} />

      <div className={`grid ${pj ? "g2" : ""}`}>
        {balanceCard("pessoal", v.pessoal, v.previsto)}
        {pj && balanceCard("pj", v.pj!, v.previstoPJ)}
      </div>

      {v.minimo && (v.aplicarAgora > 0 || v.resgatar > 0) && (
        <div className={`card today-suggest ${v.resgatar > 0 ? "warn" : ""}`} style={{ marginTop: 16 }}>
          <div className="grow">
            {v.resgatar > 0 ? (
              <>
                <b>Resgate {fmt(v.resgatar)} do investimento até o dia {v.minimo.day}</b>
                <div className="sub">
                  No dia {v.minimo.day} a conta chega a {fmt0(v.minimo.value)}
                  {v.manter ? `, abaixo dos ${fmt0(v.manter)} que você quer manter` : ""}.
                </div>
              </>
            ) : (
              <>
                <b>Dá para aplicar {fmt(v.aplicarAgora)} agora</b>
                <div className="sub">
                  Mesmo pagando tudo da agenda, a conta não fica abaixo de {fmt0(v.manter)} em nenhum dia do mês (menor saldo: {fmt0(v.minimo.value)}, dia {v.minimo.day}).
                </div>
              </>
            )}
          </div>
          <label className="field keep-field">
            Manter na conta
            <input
              key={v.manter}
              type="text"
              inputMode="decimal"
              defaultValue={num.format(v.manter)}
              onBlur={(e) => {
                const x = parseAmount(e.target.value);
                if (x !== null) update((s) => ({ ...s, settings: { ...s.settings, keepInAccount: Math.abs(x) } }));
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </label>
          <button
            className="btn primary"
            onClick={() => {
              const res = v.resgatar > 0;
              const x = ask(res ? "Valor a resgatar do investimento:" : "Valor a aplicar no investimento:", res ? v.resgatar : v.aplicarAgora);
              if (x) update((s) => invest(s, res ? -x : x));
            }}
          >
            {v.resgatar > 0 ? "Resgatar" : "Aplicar"}
          </button>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>Agenda de {monthLabel(month)}</h2>
          <span className="sub">
            a pagar {fmt0(v.totalPagar)} · a receber {fmt0(v.totalReceber)}
          </span>
        </div>
        {days.length ? (
          days.map((g) => (
            <div className="agenda-day" key={g.day}>
              <div className={`agenda-date ${g.day === v.day ? "today" : ""}`}>{dayLabel(g.day)}</div>
              {g.items.map((it) => (
                <div className={`agenda-item ${it.kind}`} key={it.key}>
                  <div className="grow">
                    <div className="ellipsis">
                      {it.title}
                      {it.late && <span className="chip atrasada">venceu dia {it.dueDay}</span>}
                    </div>
                    <div className="sub">{where(it)}</div>
                  </div>
                  {effect(it)}
                  <div className="agenda-after sub" title="Saldo da conta pessoal depois deste item">
                    {it.pessoalAfter !== null && (it.account === "pessoal" || it.kind === "transferir") ? `fica ${fmt0(it.pessoalAfter)}` : it.pjAfter !== null ? `PJ fica ${fmt0(it.pjAfter)}` : ""}
                  </div>
                  {ACTION[it.kind] ? (
                    <button className="btn small primary" onClick={() => act(it)}>
                      {ACTION[it.kind]}
                    </button>
                  ) : (
                    <span className="agenda-btn-space" />
                  )}
                </div>
              ))}
            </div>
          ))
        ) : (
          <div className="empty">Nada mais a pagar ou receber neste mês 🎉</div>
        )}
        {(v.recebidos.length > 0 || v.retiradas.some((w) => w.done > 0)) && (
          <p className="sub" style={{ marginTop: 12 }}>
            Já feito: {[...v.recebidos.map((r) => `${r.name} ${fmt0(r.payment?.amount ?? r.amount)}`), ...v.retiradas.filter((w) => w.done > 0).map((w) => `${w.name} ${fmt0(w.done)}`)].join(" · ")}
            {" · "}
            <button className="btn ghost small" style={{ padding: 0 }} onClick={() => go("contas")}>
              contas pagas →
            </button>
          </p>
        )}
      </div>

      <div className="grid g2" style={{ marginTop: 16 }}>
        <QuickSpend defaultLine={v.variaveis[0]?.line.id ?? ""} />
        <div className="card">
          <h2>Orçamento do dia a dia</h2>
          <p className="sub" style={{ marginBottom: 10 }}>
            Despesas que não são contas. O que ainda não foi gasto entra na agenda como "gastos do dia a dia".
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

      <details className="card" style={{ marginTop: 16 }}>
        <summary>
          <b>Movimentos registrados ({(state.movements ?? []).length})</b> <span className="sub">— para conferir ou desfazer</span>
        </summary>
        <div className="list" style={{ marginTop: 8 }}>
          {movements.length ? (
            movements.map((mv) => (
              <div className="list-item" key={mv.id}>
                <div className="grow">
                  <div className="ellipsis">{mv.description}</div>
                  <div className="sub">
                    {ddmm(mv.date)} · {ACCOUNT_LABEL[mv.account]} · {KIND_LABEL[mv.kind]}
                  </div>
                </div>
                <b className={mv.kind === "saldo" ? "" : mv.amount < 0 ? "neg" : "pos"}>{mv.kind === "saldo" ? fmt(mv.amount) : `${mv.amount > 0 ? "+" : ""}${fmt(mv.amount)}`}</b>
                <button
                  className="btn ghost small"
                  title="Desfazer"
                  aria-label={`Desfazer ${mv.description}`}
                  onClick={() =>
                    confirm(`Desfazer "${mv.description}"?${mv.ref?.startsWith("bill:") ? " A conta volta para em aberto." : mv.ref?.startsWith("rec:") ? " A receita volta para a receber." : ""}`) &&
                    update((s) => undoMovement(s, mv.id))
                  }
                >
                  ↶
                </button>
              </div>
            ))
          ) : (
            <div className="empty">Nenhum movimento ainda.</div>
          )}
        </div>
      </details>
    </>
  );
}
