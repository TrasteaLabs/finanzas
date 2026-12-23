import { periodLabel, periodNote, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import type { MonthStart, Period } from "@finanzas/schema";
import type { PaydayCandidate } from "@finanzas/schema/api";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import {
  getAppSettings,
  getPaydayCandidates,
  getPeriod,
  putAppSettings,
  setPayday,
} from "../../api";
import { useSinServidor } from "../../conexion";
import { Hoja, Pildora } from "../../cristal";
import { useLoad } from "../../useLoad";

const OPTIONS: readonly { value: MonthStart; label: string }[] = [
  { value: "DAY_1", label: "El día 1" },
  { value: "PAYDAY", label: "El día que cobro" },
];

const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** La ruta de Movimientos con el periodo (la lee `Entries`). */
export const entriesHref = (p: Pick<Period, "from" | "to">) =>
  `#/movimientos?desde=${p.from}&hasta=${p.to}`;

/**
 * «El mes empieza» (encargo 010, H22): elegir entre el día 1 y el día que cobro, con el mes que
 * sale, y «Marcar mi nómina» si aún no se sabe cuál es. La usan la hoja de Inicio y Ajustes.
 * `sinMarcar` quita ese botón donde la nómina ya se elige al lado (Ajustes, 023).
 */
export function MesEmpieza({
  onChanged,
  sinMarcar = false,
}: {
  onChanged?: () => void;
  sinMarcar?: boolean;
}) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const settings = useLoad(() => getAppSettings(api), "app-settings");
  const period = useLoad(() => getPeriod(api), "app-period");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [candidates, setCandidates] = useState<PaydayCandidate[] | null>(null);
  const [chosen, setChosen] = useState("");

  async function choose(monthStart: MonthStart) {
    setError(null);
    setSaving(true);
    try {
      await putAppSettings(api, { monthStart });
      settings.reload();
      period.reload();
      onChanged?.();
    } catch (e) {
      setError(problem(e));
    } finally {
      setSaving(false);
    }
  }

  async function showCandidates() {
    setError(null);
    try {
      const r = await getPaydayCandidates(api);
      setCandidates(r.candidates);
      setChosen(r.candidates[0]?.key ?? "");
    } catch (e) {
      setError(problem(e));
    }
  }

  async function markPayday() {
    setError(null);
    try {
      await setPayday(api, chosen);
      setCandidates(null);
      period.reload();
      onChanged?.();
    } catch (e) {
      setError(problem(e));
    }
  }

  const current = period.data;
  const note = current ? periodNote(current) : null;
  return (
    <div className="mes-empieza">
      <fieldset
        className="opciones"
        disabled={saving || settings.data === null || sinServidor}
        title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
      >
        {/* El título ya lo dice la tarjeta o la hoja: aquí, solo para el lector (024). */}
        <legend className="sr-only">El mes empieza</legend>
        {OPTIONS.map((o) => (
          <label key={o.value} className="opcion">
            <input
              type="radio"
              name="mes-empieza"
              value={o.value}
              checked={settings.data?.monthStart === o.value}
              onChange={() => choose(o.value)}
            />
            {o.label}
          </label>
        ))}
      </fieldset>
      {current && (
        <p className="pie" data-testid="mes-resultante">
          Ahora: {periodLabel(current)}
        </p>
      )}
      {note && <p className="pie">{note}.</p>}
      {current?.note === "NO_PAYDAY" && candidates === null && !sinMarcar && (
        <Pildora mini onClick={showCandidates}>
          Marcar mi nómina
        </Pildora>
      )}
      {candidates !== null &&
        (candidates.length === 0 ? (
          <p className="pie">No encuentro ningún ingreso que pueda ser tu nómina.</p>
        ) : (
          <div className="marcar-nomina">
            <label>
              Mi nómina
              <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
                {candidates.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <Pildora mini variante="prim" escribe onClick={markPayday}>
              Usar esta nómina
            </Pildora>
          </div>
        ))}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

/** El chip del mes de Inicio: «Noviembre · 30 oct – 27 nov». Abre la hoja «El mes empieza». */
export function ChipMes({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <button type="button" className="chip-mes" onClick={onOpen} aria-haspopup="dialog">
      {label}
    </button>
  );
}

/** La hoja del chip: el ajuste y el enlace a los movimientos del periodo. */
export function PeriodoHoja({
  period,
  onClose,
  onChanged,
}: {
  period: Period;
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <Hoja titulo="El mes empieza" onClose={onClose}>
      <MesEmpieza onChanged={onChanged} />
      <Pildora mini href={entriesHref(period)}>
        Ver los movimientos del mes
      </Pildora>
    </Hoja>
  );
}
