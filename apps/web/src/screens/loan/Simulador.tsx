import { formatCents, formatEuros, loanTexts, TEXTS } from "@finanzas/panel";
import type { LoanDetail, SimulateResult } from "@finanzas/schema";
import { useEffect, useState } from "react";
import { useApi } from "../../ApiContext";
import { simulateLoan } from "../../api";
import { Banda, Cristal, Icono } from "../../cristal";
import { formatDate } from "../../format";
import { parseMoney } from "../LoanNew";

/** Dos opciones excluyentes; la elegida lleva check y está marcada (no solo color). */
function SelectorDos({
  value,
  onChange,
}: {
  value: "REDUCE_PAYMENT" | "REDUCE_TERM";
  onChange: (v: "REDUCE_PAYMENT" | "REDUCE_TERM") => void;
}) {
  const options = [
    ["REDUCE_PAYMENT", "Bajar la cuota"],
    ["REDUCE_TERM", "Acortar el plazo"],
  ] as const;
  return (
    <fieldset className="selector-dos">
      <legend>¿Qué prefieres?</legend>
      {options.map(([v, label]) => (
        <label key={v} className={value === v ? "on" : ""}>
          <input type="radio" name="modo" checked={value === v} onChange={() => onChange(v)} />
          {value === v && <Icono name="check" size={16} />}
          {label}
        </label>
      ))}
    </fieldset>
  );
}

/** «¿Y si amortizo X?»: solo calcula, no apunta nada (H10). */
export function Simulador({ detail, today }: { detail: LoanDetail; today: string }) {
  const api = useApi();
  const next = detail.rows.find((r) => r.next)?.dueOn ?? today;
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(next);
  const [mode, setMode] = useState<"REDUCE_PAYMENT" | "REDUCE_TERM">("REDUCE_TERM");
  const [result, setResult] = useState<SimulateResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cents = parseMoney(amount);
  const wrong = amount.trim() !== "" && cents === null;

  useEffect(() => {
    setError(null);
    if (cents === null || cents === 0 || !on) {
      setResult(null);
      return;
    }
    let live = true;
    simulateLoan(api, detail.id, { amountCents: cents, on, mode }).then(
      (r) => live && setResult(r),
      (e) => {
        if (!live) return;
        setResult(null);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      live = false;
    };
  }, [api, detail.id, cents, on, mode]);

  return (
    <Cristal as="section" aria-labelledby="sim-t" className="simulador">
      <div className="t-cab">
        <h3 id="sim-t">¿Y si amortizo?</h3>
      </div>
      <div className="filters">
        <label>
          Importe a amortizar (€)
          <input
            value={amount}
            inputMode="decimal"
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={wrong}
          />
        </label>
        <label>
          Fecha (se aplica en la próxima cuota)
          <input type="date" value={on} onChange={(e) => setOn(e.target.value)} />
        </label>
        <SelectorDos value={mode} onChange={setMode} />
      </div>
      {wrong && (
        <p role="alert" className="error">
          Escribe un importe, por ejemplo 5000 o 5.000,50.
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!wrong && (cents === null || cents === 0) && <p className="muted">{TEXTS.zeroAmount}</p>}
      {result?.paysOff && <Banda icono="info">{TEXTS.paysOff}</Banda>}
      {result && !result.paysOff && result.after && (
        <div className="sim-res">
          <table>
            <thead>
              <tr>
                <th>
                  <span className="sr-only">Dato</span>
                </th>
                <th className="num">Sin amortizar</th>
                <th className="num">Amortizando</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Cuota</th>
                <td className="num">{formatCents(result.before.paymentCents)}</td>
                <td className="num">{formatCents(result.after.paymentCents)}</td>
              </tr>
              <tr>
                <th scope="row">Acabas</th>
                <td className="num">{formatDate(result.before.endsOn)}</td>
                <td className="num">{formatDate(result.after.endsOn)}</td>
              </tr>
              <tr>
                <th scope="row">Intereses por pagar</th>
                <td className="num">{formatCents(result.before.interestLeftCents)}</td>
                <td className="num">{formatCents(result.after.interestLeftCents)}</td>
              </tr>
            </tbody>
          </table>
          <p className="ahorro">
            <Icono name="trending_down" size={18} />
            <strong>{loanTexts.saved(result.savedInterestCents)}</strong>
            {result.installmentsSaved > 0 &&
              ` · ${result.installmentsSaved} ${result.installmentsSaved === 1 ? "cuota" : "cuotas"} menos`}
          </p>
          {result.feeCents > 0 && (
            <p className="muted">
              Comisión por amortizar:{" "}
              {result.feeIsMax ? loanTexts.feeMax(result.feeCents) : formatEuros(result.feeCents)}.
            </p>
          )}
        </div>
      )}
      <p className="muted small">{TEXTS.onlyCalc}</p>
    </Cristal>
  );
}
