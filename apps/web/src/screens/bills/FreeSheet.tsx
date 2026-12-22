import {
  BILL_TEXTS,
  dayName,
  formatCents,
  freeBreakdown,
  freeLines,
  freeSummary,
  SIN_CONEXION_ESCRIBIR,
  spoken,
} from "@finanzas/panel";
import type { FreeUntilPayday, Payday } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import { clearPayday, getPaydayCandidates, setPayday } from "../../api";
import { useSinServidor } from "../../conexion";
import { Hoja, Pildora } from "../../cristal";
import { Status } from "../../ui";
import { useLoad } from "../../useLoad";

function Candidatos({ onPick }: { onPick: (key: string) => void }) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const s = useLoad(() => getPaydayCandidates(api), "candidatos");
  return (
    <Status s={s} filas={3}>
      {(r) => (
        <div role="toolbar" aria-label="Elegir mi nómina" className="cargos-l">
          {r.candidates.length === 0 && (
            <p className="nota">Todavía no hay ingresos en el libro entre los que elegir.</p>
          )}
          {[...r.candidates]
            .sort((a, b) => Number(b.payroll) - Number(a.payroll))
            .map((c) => (
              <button
                key={c.key}
                type="button"
                className="fila-recibo t"
                disabled={sinServidor}
                title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                onClick={() => onPick(c.key)}
              >
                <span />
                <span className="fr-txt">
                  <span className="n" title={c.name}>
                    {c.name}
                  </span>
                  <span className="s">
                    Último cobro el {dayName(c.lastOn)} · {c.count} en total
                  </span>
                </span>
                <span className="fr-v">
                  <span className="v">{formatCents(c.lastCents)}</span>
                </span>
              </button>
            ))}
        </div>
      )}
    </Status>
  );
}

/**
 * «Libre hasta la nómina» (H8): el desglose (saldo − recibos − cuotas − a tus cuentas = libre),
 * por qué esa nómina y, en la web, «Esa no es mi nómina» / «Elegir mi nómina».
 */
export function FreeSheet({
  free,
  payday,
  onChanged,
  onClose,
}: {
  free: FreeUntilPayday | null;
  payday: Payday | null;
  onChanged: () => void;
  onClose: () => void;
}) {
  const api = useApi();
  const [picking, setPicking] = useState(payday === null);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <Hoja titulo={BILL_TEXTS.free} onClose={onClose}>
      {free ? (
        <>
          <p className="h-resumen">{freeSummary(free)}</p>
          <dl className="des-libre" aria-label={spoken(freeBreakdown(free))}>
            {freeLines(free).map((l) => (
              <div key={l.key} className={l.key === "FREE" ? "total" : undefined}>
                <dt>{l.key === "FREE" ? `= ${l.label}` : l.label}</dt>
                <dd>{formatCents(l.cents)}</dd>
              </div>
            ))}
          </dl>
          <p className="muted">
            Mira solo la cuenta donde cobras, y no cuenta el gasto del día a día.
          </p>
        </>
      ) : (
        <p className="muted">{payday ? BILL_TEXTS.noBalance : BILL_TEXTS.noPayday}</p>
      )}
      {payday && (
        <p className="muted">
          {payday.late
            ? `La nómina se retrasa: esperaba cobrarla el ${dayName(payday.on)}. `
            : `Cobras el ${dayName(payday.on)} (estimada, según tus últimos cobros de ${payday.name}). `}
          Una prestación temporal u otro ingreso suelto no la mueve.
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {picking ? (
        <Candidatos onPick={(key) => run(() => setPayday(api, key))} />
      ) : (
        <div className="acciones-h">
          <Pildora onClick={() => setPicking(true)}>Esa no es mi nómina</Pildora>
          {payday?.chosen && (
            <Pildora escribe onClick={() => run(() => clearPayday(api))}>
              Volver a la automática
            </Pildora>
          )}
        </div>
      )}
    </Hoja>
  );
}
