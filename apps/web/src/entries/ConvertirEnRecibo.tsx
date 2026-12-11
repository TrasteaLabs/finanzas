import { BILL_PERIOD_OPTIONS as PERIODS } from "@finanzas/panel";
import { useState } from "react";
import { useApi } from "../ApiContext";
import { createBill } from "../api";
import { Pildora } from "../cristal";

/** «Convertir en recibo» (encargo 007): un cargo se vuelve recibo, con su periodo de mensual a anual. */
export function ConvertirEnRecibo({ entryId }: { entryId: string }) {
  const api = useApi();
  const [period, setPeriod] = useState<(typeof PERIODS)[number][0]>("MONTHLY");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [done, setDone] = useState(false);
  async function convert() {
    setMsg(null);
    try {
      const bill = await createBill(api, { entryId, period });
      setDone(true);
      setMsg({ ok: true, text: `«${bill.name}» ya es un recibo.` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  }
  return (
    <div className="convertir">
      <label>
        Periodo
        <select value={period} onChange={(e) => setPeriod(e.target.value as typeof period)}>
          {PERIODS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <Pildora mini escribe disabled={done} onClick={convert}>
        Convertir en recibo
      </Pildora>
      {msg &&
        (msg.ok ? (
          <span role="status">
            {msg.text} <a href="#/recibos">Ver Recibos</a>
          </span>
        ) : (
          <span role="alert" className="error">
            {msg.text}
          </span>
        ))}
    </div>
  );
}
