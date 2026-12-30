import { useState } from "react";
import { PageHead, Stat } from "../components/ui";
import { addChallengeGoal, CHALLENGE_CELLS, CHALLENGE_TOTAL, cellValue, challengeProgress, hasChallengeGoal, markCells, nextPairs, toggleCell, type ChallengeMarks } from "../lib/challenge";
import { fmt0 } from "../lib/months";
import { useStore } from "../lib/store";

const HALVES = [0, CHALLENGE_CELLS / 2];
const br = (iso: string) => iso.split("-").reverse().join("/");

export default function Challenge() {
  const { state, update } = useStore();
  const marks: ChallengeMarks = state.challenge ?? {};
  /** Marcações antes da última ação, para desfazer. */
  const [last, setLast] = useState<{ before: ChallengeMarks; text: string } | null>(null);
  const p = challengeProgress(marks);
  const suggestions = [1, 25].map((n) => {
    const cells = nextPairs(marks, n);
    return { n, cells, total: cells.reduce((a, i) => a + cellValue(i), 0) };
  });
  const next = suggestions[0];

  function deposit(cells: number[], total: number) {
    setLast({ before: marks, text: `${fmt0(total)} em ${cells.length} depósitos marcados.` });
    update((s) => markCells(s, cells));
  }
  function toggle(i: number) {
    setLast({ before: marks, text: `${fmt0(cellValue(i))} ${i in marks ? "desmarcado" : "marcado"}.` });
    update((s) => toggleCell(s, i));
  }
  function undo() {
    if (!last) return;
    const { before } = last;
    update((s) => ({ ...s, challenge: before }));
    setLast(null);
  }

  return (
    <>
      <PageHead title="Desafio dos R$ 90 mil" sub="600 depósitos em 2027. Toque no valor que você guardou.">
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

      <div className="grid g4">
        <Stat label="Já guardei" value={fmt0(p.saved)} delta={`${p.count} de ${CHALLENGE_CELLS} depósitos`} tone={p.saved ? "pos" : undefined} />
        <Stat label="Falta" value={fmt0(p.missing)} delta="para R$ 90 mil" />
        <Stat label="Neste mês" value={fmt0(p.thisMonth)} delta="marcado no mês" />
        <Stat label="Ritmo necessário" value={`${fmt0(p.monthly)}/mês`} delta="até dez/2027" />
      </div>

      <div className="card challenge-next">
        <div className="card-head">
          <h2>{p.missing === 0 ? "Meta atingida! 🎉" : "Próximo depósito"}</h2>
          <span className="sub">{p.pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% da meta</span>
        </div>
        <div className="progress" role="progressbar" aria-label="Progresso do desafio" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.pct)}>
          <div style={{ width: `${p.pct}%` }} />
        </div>
        {next.cells.length > 0 && (
          <>
            <p className="challenge-hint">
              Sugestão: <b>{next.cells.map((i) => fmt0(cellValue(i))).join(" + ")}</b>. Um valor baixo com um alto mantém o depósito igual o ano todo.
            </p>
            <div className="row">
              {suggestions
                .filter((s, k) => k === 0 || s.cells.length > next.cells.length)
                .map((s, k) => (
                  <button key={s.n} className={`btn ${k === 0 ? "primary" : ""}`} onClick={() => deposit(s.cells, s.total)}>
                    {k === 0 ? "Guardei" : "Guardei o mês:"} {fmt0(s.total)}
                  </button>
                ))}
            </div>
          </>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Tabela de depósitos</h2>
          <span className="sub">A tabela soma {fmt0(CHALLENGE_TOTAL)}: você chega à meta pouco antes de completar tudo.</span>
        </div>
        {HALVES.map((start) => (
          <div className="challenge-grid" key={start} role="group" aria-label={start ? "Segunda metade, de 300 a 1" : "Primeira metade, de 1 a 300"}>
            {Array.from({ length: CHALLENGE_CELLS / 2 }, (_, k) => start + k).map((i) => {
              const date = marks[i];
              return (
                <button
                  key={i}
                  className={`challenge-cell ${date ? "done" : ""}`}
                  aria-pressed={!!date}
                  aria-label={`${fmt0(cellValue(i))}${date ? `, guardado em ${br(date)}` : ""}`}
                  title={date ? `Guardado em ${br(date)}` : undefined}
                  onClick={() => toggle(i)}
                >
                  {cellValue(i)}
                </button>
              );
            })}
          </div>
        ))}
        <p className="sub">Marcar aqui não mexe no saldo da conta nem no Fluxo. Registre a transferência na tela Hoje, se quiser acompanhá-la lá.</p>
      </div>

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
