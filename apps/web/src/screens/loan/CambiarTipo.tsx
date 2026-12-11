import { formatCents } from "@finanzas/panel";
import type { LoanDetail, RateChangeResult } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import { changeLoanRate } from "../../api";
import { Banda, Hoja, Pildora } from "../../cristal";
import { parsePercentE6 } from "../LoanNew";

/** «Cambiar el tipo» (H7): enseña la cuota nueva con el mismo plazo antes de aplicar. */
export function CambiarTipo({
  detail,
  onClose,
  onDone,
}: {
  detail: LoanDetail;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const api = useApi();
  const next = detail.rows.find((r) => r.next)?.n ?? detail.rows.length;
  const [rate, setRate] = useState("");
  const [from, setFrom] = useState(String(next));
  const [preview, setPreview] = useState<RateChangeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rateE6 = parsePercentE6(rate);
  const n = /^\d{1,3}$/.test(from.trim()) ? Number(from.trim()) : null;

  async function run(confirm: boolean) {
    if (rateE6 === null || n === null || n < 1) {
      setError("Escribe el tipo (por ejemplo 2,35) y el número de cuota.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await changeLoanRate(api, detail.id, { rateE6, fromInstallment: n, confirm });
      if (confirm) onDone("Tipo cambiado.");
      else setPreview(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Hoja titulo="Cambiar el tipo" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(false);
        }}
      >
        <div className="filters">
          <label>
            Tipo nuevo (%)
            <input
              value={rate}
              inputMode="decimal"
              onChange={(e) => {
                setRate(e.target.value);
                setPreview(null);
              }}
            />
          </label>
          <label>
            Desde la cuota
            <input
              value={from}
              inputMode="numeric"
              onChange={(e) => {
                setFrom(e.target.value);
                setPreview(null);
              }}
            />
          </label>
          <Pildora type="submit" disabled={busy}>
            Ver la cuota nueva
          </Pildora>
        </div>
      </form>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {preview && (
        <>
          <p>
            Tu cuota pasa de <strong>{formatCents(preview.paymentBeforeCents)}</strong> a{" "}
            <strong>{formatCents(preview.paymentAfterCents)}</strong>, con el mismo plazo. Lo
            anterior no cambia.
          </p>
          {preview.rewritesPast && (
            <Banda icono="info">Esa cuota ya venció: se rehace el cuadro desde ahí.</Banda>
          )}
          <Pildora
            variante="prim"
            icono="check"
            escribe
            disabled={busy}
            onClick={() => void run(true)}
          >
            Aplicar el cambio
          </Pildora>
        </>
      )}
    </Hoja>
  );
}
