import { loanTexts, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import type { LoanDetail } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import { setLoanHome } from "../../api";
import { useSinServidor } from "../../conexion";
import { Banda, Cristal, Pildora } from "../../cristal";

/** «Esta deuda es de la vivienda» (P9): un interruptor con teclado y el enlace a la vivienda. */
export function Vivienda({
  detail,
  onDone,
}: {
  detail: LoanDetail;
  onDone: (text: string) => void;
}) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function toggle(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      await setLoanHome(api, detail.id, next);
      onDone(
        next ? "Apuntado: esta deuda es de la vivienda." : "Esta deuda ya no es de la vivienda.",
      );
    } catch {
      setError("No he podido guardarlo. Prueba otra vez.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Cristal as="section" aria-labelledby="viv-t">
      <div className="t-cab">
        <h3 id="viv-t">Vivienda</h3>
      </div>
      <label className="interruptor">
        <input
          type="checkbox"
          role="switch"
          checked={detail.securesHome}
          aria-checked={detail.securesHome}
          disabled={busy || sinServidor}
          title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
          aria-describedby="viv-ayuda"
          onChange={(e) => void toggle(e.target.checked)}
        />
        <span>{loanTexts.homeSwitch}</span>
      </label>
      <p id="viv-ayuda" className="muted">
        {loanTexts.homeSwitchHelp}
      </p>
      {error && <Banda icono="info">{error}</Banda>}
      {detail.securesHome && (
        <div className="filters">
          <Pildora mini href="#/patrimonio">
            {loanTexts.homeLink}
          </Pildora>
        </div>
      )}
    </Cristal>
  );
}
