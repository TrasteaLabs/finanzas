import {
  BILL_TEXTS,
  dayName,
  explainFree,
  formatCents,
  SIN_CONEXION_ESCRIBIR,
} from "@finanzas/panel";
import type { FreeUntilPayday, Payday } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import { clearPayday, getPaydayCandidates, setPayday } from "../../api";
import { useSinServidor } from "../../conexion";
import { Hoja, Pildora } from "../../cristal";
import { CuerpoExplica } from "../../explica";
import { Status } from "../../ui";
import { useLoad } from "../../useLoad";

/** Los ingresos entre los que elegir la nómina; también en Ajustes > El mes y el techo. */
export function Candidatos({ onPick }: { onPick: (key: string) => void }) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const s = useLoad(() => getPaydayCandidates(api), "candidatos");
  return (
    <Status s={s} filas={3}>
      {(r) => (
        <div role="toolbar" aria-label="Elegir mi nómina" className="cargos-l">
          {r.candidates.length === 0 && (
            <p className="nota">Todavía no hay ingresos entre los que elegir.</p>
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
        <>{payday && <CuerpoExplica e={explainFree(free, payday)} onIr={onClose} />}</>
      ) : (
        <p className="muted">{payday ? BILL_TEXTS.noBalance : BILL_TEXTS.noPayday}</p>
      )}
      {payday && (
        <p className="muted">
          {!free && `Cobras el ${dayName(payday.on)} (estimada). `}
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
