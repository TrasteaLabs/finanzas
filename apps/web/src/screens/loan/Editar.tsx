import type { EditLoanResult, LoanDetail } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import { editLoan } from "../../api";
import { Banda, Pildora } from "../../cristal";
import { formatDate } from "../../format";

/** Lo que cambia al mover el día de cobro, y los cargos que pasan a ser cuotas. */
export function frasesEdicion(r: EditLoanResult): string[] {
  const out: string[] = [];
  if (r.before.nextOn !== r.after.nextOn && r.before.nextOn && r.after.nextOn) {
    out.push(
      `La próxima cuota pasa del ${formatDate(r.before.nextOn)} al ${formatDate(r.after.nextOn)}.`,
    );
  }
  if (r.before.endsOn !== r.after.endsOn && r.before.endsOn && r.after.endsOn) {
    out.push(`La última pasa del ${formatDate(r.before.endsOn)} al ${formatDate(r.after.endsOn)}.`);
  }
  if (r.matchedPayments > 0) {
    out.push(
      r.matchedPayments === 1
        ? "1 cargo que ya tenías pasa a ser su cuota."
        : `${r.matchedPayments} cargos que ya tenías pasan a ser sus cuotas.`,
    );
  }
  return out;
}

/**
 * «Editar» (024): el nombre, el texto que reconoce sus cargos y el día de cobro de un préstamo mal
 * dado de alta. Si mueve fechas o cargos, lo enseña antes de guardarlo.
 */
export function Editar({
  detail,
  onDone,
}: {
  detail: LoanDetail;
  onDone: (message: string) => void;
}) {
  const api = useApi();
  const [name, setName] = useState(detail.name);
  const [concept, setConcept] = useState(detail.conceptPattern ?? "");
  const [rule, setRule] = useState(detail.terms.dueRule);
  const [day, setDay] = useState(String(detail.terms.dueDay ?? ""));
  const [preview, setPreview] = useState<EditLoanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dueDay = rule === "DAY" && /^\d{1,2}$/.test(day.trim()) ? Number(day) : null;
  const moves = rule !== detail.terms.dueRule || (rule === "DAY" && dueDay !== detail.terms.dueDay);
  const newConcept = concept.trim() !== (detail.conceptPattern ?? "");
  const changed = moves || newConcept || name.trim() !== detail.name;

  const touch = () => {
    setPreview(null);
    setError(null);
  };

  async function send(confirm: boolean) {
    if (name.trim() === "") return setError("Escribe el nombre del préstamo.");
    if (newConcept && concept.trim() === "") {
      return setError("Escribe el texto del concepto que identifica sus cargos.");
    }
    if (rule === "DAY" && (dueDay === null || dueDay < 1 || dueDay > 31)) {
      return setError("El día de cobro es un número del 1 al 31.");
    }
    setBusy(true);
    setError(null);
    const ask = (yes: boolean) =>
      editLoan(api, detail.id, {
        name: name.trim(),
        ...(newConcept ? { conceptPattern: concept.trim() } : {}),
        ...(moves ? { due: { rule, day: rule === "DAY" ? dueDay : null } } : {}),
        confirm: yes,
      });
    try {
      if (!confirm && (moves || newConcept)) {
        const seen = await ask(false);
        // Sin nada que avisar (un concepto que aún no casa con ningún cargo), se guarda ya.
        if (frasesEdicion(seen).length > 0) return setPreview(seen);
      }
      await ask(true);
      onDone("Préstamo guardado.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="hoja-zona" aria-labelledby="editar-t">
      <h3 id="editar-t">Sus datos</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(false);
        }}
      >
        <div className="filters">
          <label>
            Nombre
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                touch();
              }}
            />
          </label>
          <label>
            Texto del concepto que lo identifica
            <input
              value={concept}
              aria-describedby="editar-concepto"
              onChange={(e) => {
                setConcept(e.target.value);
                touch();
              }}
            />
          </label>
          <label>
            Cobro
            <select
              value={rule}
              onChange={(e) => {
                setRule(e.target.value as typeof rule);
                touch();
              }}
            >
              <option value="EOM">A fin de mes</option>
              <option value="DAY">Un día fijo</option>
            </select>
          </label>
          {rule === "DAY" && (
            <label>
              Día de cobro
              <input
                value={day}
                inputMode="numeric"
                onChange={(e) => {
                  setDay(e.target.value);
                  touch();
                }}
              />
            </label>
          )}
        </div>
        <p id="editar-concepto" className="muted small">
          Con el texto reconozco sus cargos en el banco. Lo que ya es una cuota no cambia.
        </p>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {preview === null ? (
          <Pildora type="submit" variante="prim" escribe disabled={busy || !changed}>
            Guardar los datos
          </Pildora>
        ) : (
          <>
            <Banda icono="info">{frasesEdicion(preview).join(" ")}</Banda>
            <div className="ficha-acciones">
              <Pildora
                variante="prim"
                icono="check"
                escribe
                disabled={busy}
                onClick={() => void send(true)}
              >
                Guardar así
              </Pildora>
              <Pildora onClick={() => setPreview(null)}>Cancelar</Pildora>
            </div>
          </>
        )}
      </form>
    </section>
  );
}
