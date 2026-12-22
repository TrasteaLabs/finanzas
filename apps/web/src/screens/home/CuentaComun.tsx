import {
  GOAL_TEXTS,
  goalsProgress,
  goalText,
  parsePositiveMoney,
  sharedText,
} from "@finanzas/panel";
import type { GoalView, PlanResponse } from "@finanzas/schema";
import { useId, useState } from "react";
import { useApi } from "../../ApiContext";
import {
  createGoal,
  deleteGoal,
  patchGoal,
  putAppSettings,
  releaseFromGoal,
  restoreGoal,
  saveToGoal,
} from "../../api";
import { Cristal, Hoja, Pildora } from "../../cristal";

const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Una frase de error con su rol, para que el lector de pantalla la lea. */
const Error_ = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="error">
      {text}
    </p>
  ) : null;

function GoalRowView({ goal, onOpen }: { goal: GoalView; onOpen: () => void }) {
  const t = goalText(goal);
  return (
    <li className="objetivo">
      <button type="button" className="objetivo-fila" onClick={onOpen}>
        <span className="objetivo-nombre">{goal.name}</span>{" "}
        <span className="objetivo-cifras">{t.amounts}</span>
        <span className="sr-only">, el {goal.pct} %.</span>
        <span className="techo-barra" aria-hidden="true">
          <i className={goal.done ? "ok" : "meta"} style={{ width: `${goal.pct}%` }} />
        </span>
        {t.rate && (
          <>
            {" "}
            <span className="pie">{t.rate}</span>
          </>
        )}
      </button>
    </li>
  );
}

/** Crear un objetivo (nombre, meta y fecha opcional). */
function NuevoObjetivo({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const api = useApi();
  const ids = [useId(), useId(), useId()];
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [due, setDue] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const cents = parsePositiveMoney(target);
    if (name.trim() === "") return setError("Ponle un nombre al objetivo");
    if (cents === null) return setError("La meta tiene que ser mayor que 0");
    try {
      await createGoal(api, { name, targetCents: cents, dueOn: due === "" ? null : due });
      onDone();
      onClose();
    } catch (e) {
      setError(problem(e));
    }
  }

  return (
    <Hoja titulo={GOAL_TEXTS.newGoal} onClose={onClose}>
      <div className="campos">
        <div className="campo">
          <label htmlFor={ids[0]}>Nombre</label>
          <input
            id={ids[0]}
            className="entrada"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="campo">
          <label htmlFor={ids[1]}>Meta (€)</label>
          <input
            id={ids[1]}
            className="entrada"
            inputMode="decimal"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
        </div>
        <div className="campo">
          <label htmlFor={ids[2]}>Para cuándo (opcional)</label>
          <input
            id={ids[2]}
            className="entrada"
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </div>
      </div>
      <Error_ text={error} />
      <Pildora variante="prim" escribe onClick={submit}>
        Crear objetivo
      </Pildora>
    </Hoja>
  );
}

/** Cantidades rápidas de la hoja de un objetivo (euros): rellenan el importe. */
const QUICK_EUROS = [50, 100, 250] as const;

/** Un objetivo: apartar, quitar, editar y borrar (con «Deshacer» en la tarjeta). */
function ObjetivoHoja({
  goal,
  onClose,
  onChanged,
  onDeleted,
}: {
  goal: GoalView;
  onClose: () => void;
  onChanged: () => void;
  onDeleted: (g: GoalView) => void;
}) {
  const api = useApi();
  const ids = [useId(), useId(), useId(), useId()];
  const t = goalText(goal);
  const [move, setMove] = useState("");
  const [name, setName] = useState(goal.name);
  const [target, setTarget] = useState(String(goal.targetCents / 100).replace(".", ","));
  const [due, setDue] = useState(goal.dueOn ?? "");
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>, close = false) {
    setError(null);
    try {
      await fn();
      onChanged();
      if (close) onClose();
    } catch (e) {
      setError(problem(e));
    }
  }

  function moveAmount(kind: "save" | "release") {
    const cents = parsePositiveMoney(move);
    if (cents === null) return setError("El importe tiene que ser mayor que 0");
    void run(async () => {
      await (kind === "save" ? saveToGoal : releaseFromGoal)(api, goal.id, cents);
      setMove("");
    });
  }

  function edit() {
    const cents = parsePositiveMoney(target);
    if (cents === null) return setError("La meta tiene que ser mayor que 0");
    void run(
      () => patchGoal(api, goal.id, { name, targetCents: cents, dueOn: due === "" ? null : due }),
      true,
    );
  }

  return (
    <Hoja titulo={goal.name} onClose={onClose}>
      <p className="techo-linea">{t.amounts}</p>
      {t.rate && <p className="pie">{t.rate}</p>}
      <div className="campo">
        <label htmlFor={ids[0]}>Importe (€)</label>
        <input
          id={ids[0]}
          className="entrada"
          inputMode="decimal"
          value={move}
          onChange={(e) => setMove(e.target.value)}
        />
      </div>
      <fieldset className="techo-acciones cantidades">
        <legend className="sr-only">Cantidades rápidas</legend>
        {QUICK_EUROS.map((euros) => (
          <Pildora key={euros} mini onClick={() => setMove(String(euros))}>
            {`${euros} €`}
          </Pildora>
        ))}
      </fieldset>
      <div className="techo-acciones">
        <Pildora mini variante="prim" escribe onClick={() => moveAmount("save")}>
          Apartar
        </Pildora>
        <Pildora mini escribe onClick={() => moveAmount("release")}>
          Quitar
        </Pildora>
      </div>
      <div className="campos">
        <div className="campo">
          <label htmlFor={ids[1]}>Nombre</label>
          <input
            id={ids[1]}
            className="entrada"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="campo">
          <label htmlFor={ids[2]}>Meta (€)</label>
          <input
            id={ids[2]}
            className="entrada"
            inputMode="decimal"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
        </div>
        <div className="campo">
          <label htmlFor={ids[3]}>Para cuándo</label>
          <input
            id={ids[3]}
            className="entrada"
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
        </div>
      </div>
      <Error_ text={error} />
      <div className="techo-acciones">
        <Pildora mini variante="prim" escribe onClick={edit}>
          Guardar cambios
        </Pildora>
        <Pildora
          mini
          escribe
          onClick={() =>
            void run(async () => {
              await deleteGoal(api, goal.id);
              onDeleted(goal);
            }, true)
          }
        >
          Borrar objetivo
        </Pildora>
      </div>
    </Hoja>
  );
}

/** Elegir cuál de las cuentas propias es la común. */
function ElegirCuenta({
  candidates,
  onClose,
  onDone,
}: {
  candidates: PlanResponse["candidates"];
  onClose: () => void;
  onDone: () => void;
}) {
  const api = useApi();
  const id = useId();
  const [chosen, setChosen] = useState(candidates[0]?.accountId ?? "");
  const [error, setError] = useState<string | null>(null);
  return (
    <Hoja titulo={GOAL_TEXTS.chooseShared} onClose={onClose}>
      {candidates.length === 0 ? (
        <p className="pie">No hay ninguna cuenta propia entre las que elegir.</p>
      ) : (
        <div className="campo">
          <label htmlFor={id}>Mi cuenta común</label>
          <select id={id} value={chosen} onChange={(e) => setChosen(e.target.value)}>
            {candidates.map((c) => (
              <option key={c.accountId} value={c.accountId}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <Error_ text={error} />
      {candidates.length > 0 && (
        <Pildora
          variante="prim"
          escribe
          onClick={async () => {
            try {
              await putAppSettings(api, { sharedAccountId: chosen });
              onDone();
              onClose();
            } catch (e) {
              setError(problem(e));
            }
          }}
        >
          Usar esta cuenta
        </Pildora>
      )}
    </Hoja>
  );
}

/**
 * La cuenta común y sus objetivos (encargo 010, P3; H11-H13): saldo, apartado y libre, y la lista
 * de objetivos. Nada de esto toca el libro.
 */
export function CuentaComunCard({
  plan,
  onChanged,
}: {
  plan: PlanResponse;
  onChanged: () => void;
}) {
  const api = useApi();
  const [open, setOpen] = useState<
    { kind: "goal"; id: string } | { kind: "new" } | { kind: "choose" } | null
  >(null);
  const [undo, setUndo] = useState<GoalView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shared = plan.shared === null ? null : sharedText(plan.shared);
  const progress = goalsProgress(plan.goals);
  const goal = open?.kind === "goal" ? plan.goals.find((g) => g.id === open.id) : undefined;
  const close = () => setOpen(null);

  return (
    <Cristal
      as="section"
      data-area="comun"
      data-testid="cuenta-comun"
      {...(shared ? { "aria-label": shared.label } : {})}
      titulo={<h4>{shared ? shared.title : GOAL_TEXTS.sharedTitle}</h4>}
    >
      {shared ? (
        <>
          <p className="techo-linea">{shared.line}</p>
          {shared.used && <p className="pie">{shared.used}</p>}
          {plan.goals.length === 0 ? (
            <p className="vacio-txt">{GOAL_TEXTS.noGoals}</p>
          ) : (
            <ul className="objetivos">
              {plan.goals.map((g) => (
                <GoalRowView
                  key={g.id}
                  goal={g}
                  onOpen={() => setOpen({ kind: "goal", id: g.id })}
                />
              ))}
            </ul>
          )}
          {progress && <p className="pie">{progress}</p>}
          <Pildora mini variante="prim" onClick={() => setOpen({ kind: "new" })}>
            {GOAL_TEXTS.newGoal}
          </Pildora>
        </>
      ) : (
        <>
          <p className="vacio-txt">{GOAL_TEXTS.noShared}</p>
          <Pildora mini variante="prim" onClick={() => setOpen({ kind: "choose" })}>
            {GOAL_TEXTS.chooseShared}
          </Pildora>
        </>
      )}
      {undo && (
        <p role="status" className="pie">
          Objetivo «{undo.name}» borrado.{" "}
          <Pildora
            mini
            escribe
            onClick={async () => {
              try {
                await restoreGoal(api, undo.id);
                setUndo(null);
                onChanged();
              } catch (e) {
                setError(problem(e));
              }
            }}
          >
            Deshacer
          </Pildora>
        </p>
      )}
      <Error_ text={error} />
      {open?.kind === "new" && <NuevoObjetivo onClose={close} onDone={onChanged} />}
      {open?.kind === "choose" && (
        <ElegirCuenta candidates={plan.candidates} onClose={close} onDone={onChanged} />
      )}
      {goal && (
        <ObjetivoHoja goal={goal} onClose={close} onChanged={onChanged} onDeleted={setUndo} />
      )}
    </Cristal>
  );
}
