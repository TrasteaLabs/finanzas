import { formatCents, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import type { SpendCapView } from "@finanzas/schema";
import { useId, useState } from "react";
import { useApi } from "../../ApiContext";
import { putAppSettings } from "../../api";
import { useSinServidor } from "../../conexion";
import { Pildora } from "../../cristal";

/** «450» o «450,50» → céntimos; `null` si no es un importe mayor que 0. */
export function eurosToCents(text: string): number | null {
  const t = text.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 ? cents : null;
}

const euros = (cents: number) =>
  cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace(".", ",");

const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * «Techo de gasto del mes» de Ajustes: encender o apagar, el importe y, si hay tres meses de
 * historia, «Usar la media» (sugerencia a 50 €).
 */
export function TechoAjuste({ cap, onChanged }: { cap: SpendCapView; onChanged: () => void }) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const id = useId();
  const [text, setText] = useState(cap.cents === null ? "" : euros(cap.cents));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(on: boolean, cents: number | null) {
    setError(null);
    setSaved(false);
    try {
      await putAppSettings(api, { spendCap: { on, cents } });
      setSaved(true);
      onChanged();
    } catch (e) {
      setError(problem(e));
    }
  }

  function saveAmount() {
    const cents = eurosToCents(text);
    if (cents === null) {
      setError("Escribe un importe mayor que 0, por ejemplo 800.");
      return;
    }
    void save(true, cents);
  }

  return (
    <div className="techo-ajuste">
      <button
        type="button"
        role="switch"
        aria-checked={cap.on}
        disabled={sinServidor}
        title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
        className={cap.on ? "interruptor t on" : "interruptor t"}
        onClick={() => {
          if (cap.on) void save(false, cap.cents);
          else {
            const cents = cap.cents ?? eurosToCents(text) ?? cap.suggestedCents;
            if (cents === null) setError("Escribe primero el importe del techo.");
            else void save(true, cents);
          }
        }}
      >
        <span className="int-n">Techo de gasto del mes</span>
        <span className="int-e">{cap.on ? "Activado" : "Apagado"}</span>
        <span className="int-p" aria-hidden="true" />
      </button>
      <div className="campo">
        <label htmlFor={id}>Importe del techo (€)</label>
        <input
          id={id}
          className="entrada"
          inputMode="decimal"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <div className="techo-acciones">
        <Pildora mini variante="prim" escribe onClick={saveAmount}>
          Guardar techo
        </Pildora>
        {cap.suggestedCents !== null && (
          <Pildora
            mini
            escribe
            onClick={() => {
              setText(euros(cap.suggestedCents as number));
              void save(true, cap.suggestedCents);
            }}
          >
            {`Usar la media de los 3 últimos meses (${formatCents(cap.suggestedCents)})`}
          </Pildora>
        )}
      </div>
      {saved && (
        <p role="status" className="pie">
          Guardado.
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
