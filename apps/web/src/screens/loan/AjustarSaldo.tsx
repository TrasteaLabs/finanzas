import { formatCents, loanTexts } from "@finanzas/panel";
import type { LoanDetail, LoanPreview } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../../ApiContext";
import { setLoanBalance } from "../../api";
import { Hoja, Pildora } from "../../cristal";
import { parseMoney } from "../LoanNew";

/** «Ajustar el saldo» (H1): «la app calculaba X; tú dices Y». */
export function AjustarSaldo({
  detail,
  today,
  onClose,
  onDone,
}: {
  detail: LoanDetail;
  today: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const api = useApi();
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(today);
  const [preview, setPreview] = useState<LoanPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cents = parseMoney(amount);

  async function run(confirm: boolean) {
    if (cents === null || !on) {
      setError("Escribe cuánto te queda por pagar, por ejemplo 142518 o 142.518,40.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await setLoanBalance(api, detail.id, { on, pendingCents: cents, confirm });
      if (confirm) onDone("Saldo ajustado.");
      else setPreview(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Hoja titulo="Ajustar el saldo" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(false);
        }}
      >
        <div className="filters">
          <label>
            Lo que te queda por pagar (€)
            <input
              value={amount}
              inputMode="decimal"
              onChange={(e) => {
                setAmount(e.target.value);
                setPreview(null);
              }}
            />
          </label>
          <label>
            A fecha de
            <input
              type="date"
              value={on}
              max={today}
              onChange={(e) => {
                setOn(e.target.value);
                setPreview(null);
              }}
            />
          </label>
          <Pildora type="submit" disabled={busy}>
            Comparar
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
          <p>{loanTexts.calc(preview.computedPendingCents, preview.statedPendingCents)}</p>
          {preview.diffCents === 0 ? (
            <p className="muted">Coinciden: no hay nada que ajustar.</p>
          ) : (
            <p className="muted">Diferencia: {formatCents(preview.diffCents)}.</p>
          )}
          <div className="filters">
            <Pildora
              variante="prim"
              icono="check"
              escribe
              disabled={busy}
              onClick={() => void run(true)}
            >
              Usar el tuyo
            </Pildora>
            <Pildora onClick={onClose}>Usar el de la app</Pildora>
          </div>
        </>
      )}
    </Hoja>
  );
}
