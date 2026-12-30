import { useMemo, useState, type FormEvent } from "react";
import { PageHead, Stat } from "../components/ui";
import {
  addChallengeGoal,
  applyPlan,
  challengePlan,
  challengeProgress,
  FREQUENCIES,
  hasChallengeGoal,
  markCells,
  MAX_CELLS,
  nextCells,
  planError,
  planName,
  planTable,
  restartChallenge,
  suggestDeposit,
  toggleCell,
  type ChallengeMarks,
  type PlanInput,
} from "../lib/challenge";
import { fmt0 } from "../lib/months";
import { parseAmount } from "../lib/parse";
import { useStore } from "../lib/store";
import type { AppState, ChallengeFrequency } from "../lib/types";

const br = (iso: string) => iso.split("-").reverse().join("/");

/** Configuração do desafio, com a conta nova mostrada antes de salvar. */
function PlanForm({ state, onSave, onRestart, onClose }: { state: AppState; onSave: (input: PlanInput) => void; onRestart: () => void; onClose: () => void }) {
  const plan = challengePlan(state);
  const marks = state.challenge ?? {};
  const { saved } = challengeProgress(marks, plan);
  const open = planTable(plan).length - Object.keys(marks).length;
  const [form, setForm] = useState({
    name: plan.name ?? "",
    target: plan.target.toLocaleString("pt-BR"),
    cells: String(open >= 2 ? open + (open % 2) : 100),
    start: plan.start,
    deadline: plan.deadline,
    frequency: plan.frequency,
  });
  const input: PlanInput = { ...form, target: Math.round(parseAmount(form.target) ?? 0), cells: Number(form.cells) };
  const error = planError(input, saved);
  const preview = useMemo(() => {
    if (error) return null;
    const next = applyPlan(state, input);
    const table = planTable(next.challengePlan!);
    return { deposit: suggestDeposit({}, next.challengePlan!), min: Math.min(...table), max: Math.max(...table), size: table.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error, form, state]);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!error) onSave(input);
  }

  return (
    <form className="card challenge-form" onSubmit={submit}>
      <div className="card-head">
        <h2>Personalizar desafio</h2>
      </div>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <label className="field">
          Meta (R$)
          <input type="text" inputMode="decimal" value={form.target} onChange={(e) => set({ target: e.target.value })} style={{ width: 120 }} />
        </label>
        <label className="field">
          Início
          <input type="date" value={form.start} onChange={(e) => set({ start: e.target.value })} />
        </label>
        <label className="field">
          Prazo
          <input type="date" value={form.deadline} onChange={(e) => set({ deadline: e.target.value })} />
        </label>
        <label className="field">
          Quando vou guardar
          <select value={form.frequency} onChange={(e) => set({ frequency: e.target.value as ChallengeFrequency })}>
            {Object.entries(FREQUENCIES).map(([id, f]) => (
              <option key={id} value={id}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Valores na tabela (até {MAX_CELLS})
          <input type="number" min={2} max={MAX_CELLS} step={2} value={form.cells} onChange={(e) => set({ cells: e.target.value })} style={{ width: 120 }} />
        </label>
        <label className="field">
          Nome (opcional)
          <input type="text" maxLength={40} value={form.name} placeholder="ex.: Viagem em família" onChange={(e) => set({ name: e.target.value })} />
        </label>
      </div>
      <div className={`notice ${error ? "warn" : ""}`} role="status" style={{ margin: "12px 0" }}>
        {error ??
          (preview!.size ? (
            <>
              Nova conta: <b>{fmt0(preview!.deposit.total)} por {FREQUENCIES[form.frequency].per}</b>, com {preview!.size} valores de {fmt0(preview!.min)} a {fmt0(preview!.max)}.
              {saved > 0 && ` Os ${fmt0(saved)} já guardados continuam contando.`}
            </>
          ) : (
            `Você já guardou ${fmt0(saved)}: essa meta já está batida.`
          ))}
      </div>
      <div className="row">
        <button className="btn primary" disabled={!!error}>
          Salvar e refazer a conta
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancelar
        </button>
        {saved > 0 && (
          <button type="button" className="btn ghost" onClick={() => confirm(`Zerar os ${fmt0(saved)} marcados e recomeçar o desafio?`) && onRestart()}>
            Zerar marcações
          </button>
        )}
      </div>
    </form>
  );
}

export default function Challenge() {
  const { state, update } = useStore();
  const marks: ChallengeMarks = state.challenge ?? {};
  const plan = challengePlan(state);
  const table = useMemo(() => planTable(plan), [plan]);
  const [editing, setEditing] = useState(false);
  /** Desafio antes da última ação, para desfazer. */
  const [last, setLast] = useState<{ before: Pick<AppState, "challenge" | "challengePlan">; text: string } | null>(null);
  const p = challengeProgress(marks, plan);
  const freq = FREQUENCIES[plan.frequency];
  const deposit = suggestDeposit(marks, plan);
  const pair = nextCells(marks, table, 2);
  const total = (cells: number[]) => cells.reduce((a, i) => a + table[i], 0);

  function act(text: string, fn: (s: AppState) => AppState) {
    setLast({ before: { challenge: marks, challengePlan: state.challengePlan }, text });
    update(fn);
  }
  const mark = (cells: number[]) => act(`${fmt0(total(cells))} em ${cells.length} ${cells.length === 1 ? "valor marcado" : "valores marcados"}.`, (s) => markCells(s, cells));
  function undo() {
    if (!last) return;
    const { before } = last;
    update((s) => ({ ...s, ...before }));
    setLast(null);
  }

  return (
    <>
      <PageHead title={planName(plan)} sub={`De ${br(plan.start)} a ${br(plan.deadline)}. Toque no valor que você guardou.`}>
        <button className="btn small" aria-expanded={editing} onClick={() => (setLast(null), setEditing((v) => !v))}>
          Personalizar
        </button>
        {hasChallengeGoal(state) ? (
          <a className="btn small" href="#metas">
            Ver em Metas
          </a>
        ) : (
          <button className="btn small" onClick={() => update(addChallengeGoal)}>
            Adicionar às Metas
          </button>
        )}
      </PageHead>

      {editing && (
        <PlanForm
          state={state}
          onClose={() => setEditing(false)}
          onRestart={() => {
            act("Marcações zeradas.", restartChallenge);
            setEditing(false);
          }}
          onSave={(input) => {
            act("Conta refeita.", (s) => applyPlan(s, input));
            setEditing(false);
          }}
        />
      )}

      <div className="grid g4">
        <Stat label="Já guardei" value={fmt0(p.saved)} delta={`${p.count} ${p.count === 1 ? "depósito" : "depósitos"}`} tone={p.saved ? "pos" : undefined} />
        <Stat label="Falta" value={fmt0(p.missing)} delta={`para ${fmt0(plan.target)}`} />
        <Stat label="Neste mês" value={fmt0(p.thisMonth)} delta="marcado no mês" />
        <Stat label="Ritmo necessário" value={`${fmt0(p.perPeriod)}/${freq.per}`} delta={`até ${br(plan.deadline)}`} />
      </div>

      <div className="card challenge-next">
        <div className="card-head">
          <h2>{p.missing === 0 ? "Meta atingida! 🎉" : deposit.ahead ? `Depósito ${freq.this} feito ✓` : `Depósito ${freq.this}`}</h2>
          <span className="sub">{p.pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% da meta</span>
        </div>
        <div className="progress" role="progressbar" aria-label="Progresso do desafio" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.pct)}>
          <div style={{ width: `${p.pct}%` }} />
        </div>
        {p.late && (
          <p className="notice warn" style={{ marginTop: 12 }}>
            O prazo terminou em {br(plan.deadline)}. Toque em Personalizar para escolher outro e refazer a conta.
          </p>
        )}
        {p.missing > 0 && deposit.cells.length > 0 && (
          <>
            <p className="challenge-hint">
              {deposit.ahead ? "Se quiser, adiante o próximo: " : "Guarde "}
              <b>{fmt0(deposit.total)}</b> ({deposit.cells.length} valores da tabela). A conta se refaz quando você adianta ou atrasa.
            </p>
            <div className="row">
              <button className={`btn ${deposit.ahead ? "" : "primary"}`} onClick={() => mark(deposit.cells)}>
                {deposit.ahead ? "Adiantar" : "Guardei"} {fmt0(deposit.total)}
              </button>
              {pair.length < deposit.cells.length && (
                <button className="btn" onClick={() => mark(pair)}>
                  Só {pair.map((i) => fmt0(table[i])).join(" + ")}
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {table.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h2>Tabela de depósitos</h2>
            <span className="sub">
              {Object.keys(marks).length} de {table.length} marcados · soma {fmt0(plan.tableTotal)}
            </span>
          </div>
          {[0, table.length / 2].map((start) => (
            <div className={`challenge-grid ${table.some((v) => v >= 1000) ? "wide" : ""}`} key={start} role="group" aria-label={start ? "Segunda metade" : "Primeira metade"}>
              {table.slice(start, start + table.length / 2).map((value, k) => {
                const i = start + k;
                const date = marks[i];
                return (
                  <button
                    key={i}
                    className={`challenge-cell ${date ? "done" : ""}`}
                    aria-pressed={!!date}
                    aria-label={`${fmt0(value)}${date ? `, guardado em ${br(date)}` : ""}`}
                    title={date ? `Guardado em ${br(date)}` : undefined}
                    onClick={() => act(`${fmt0(value)} ${date ? "desmarcado" : "marcado"}.`, (s) => toggleCell(s, i))}
                  >
                    {value.toLocaleString("pt-BR")}
                  </button>
                );
              })}
            </div>
          ))}
          <p className="sub">Marcar aqui não transfere dinheiro nem mexe no saldo da conta ou no Fluxo. Registre a transferência na tela Hoje, se quiser acompanhá-la lá.</p>
        </div>
      )}

      {last && (
        <div className="challenge-undo" role="status">
          <span>{last.text}</span>
          <button className="btn small" onClick={undo}>
            Desfazer
          </button>
          <button className="btn small ghost" aria-label="Fechar aviso" onClick={() => setLast(null)}>
            ✕
          </button>
        </div>
      )}
    </>
  );
}
