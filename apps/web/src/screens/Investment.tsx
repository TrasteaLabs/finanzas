import {
  explainFund,
  explainGain,
  formatCents,
  fundView,
  SIN_CONEXION_ESCRIBIR,
} from "@finanzas/panel";
import type { AdjustmentPreview, FundResponse, PlannedBuy } from "@finanzas/schema";
import { useCallback, useState } from "react";
import { useApi } from "../ApiContext";
import { getFund, pauseFundRule, postFundAdjustment, putFundRule } from "../api";
import { useSinServidor } from "../conexion";
import { Aviso, Cifra, Cristal, LineaDatos, Pildora } from "../cristal";
import { Explica } from "../explica";
import { formatDate } from "../format";
import { Cabecera, Empty, Money, Status } from "../ui";
import { useLoad } from "../useLoad";

const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
const STATUS_LABEL: Record<PlannedBuy["status"], string> = {
  PLANNED: "Prevista",
  CONFIRMED: "Confirmada por el extracto",
  MISSED: "No hecha",
};

/** «50», «50,5» o «50.25» → céntimos, sin pasar por decimales. `null` si no es un importe. */
export function parseEuros(text: string): number | null {
  const m = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/** «695,513» → millonésimas de participación (hasta 6 decimales). `null` si no es un número. */
export function parseUnits(text: string): number | null {
  const m = /^(\d{1,9})(?:[.,](\d{1,6}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 1_000_000 + Number((m[2] ?? "").padEnd(6, "0"));
}

/** Millonésimas → «695,513» (3 decimales, redondeo a la mitad hacia arriba), como la app de MyInvestor. */
export function formatUnits(unitsE6: number): string {
  const negative = unitsE6 < 0;
  const thousandths = Math.floor((Math.abs(unitsE6) + 500) / 1000);
  const whole = Math.floor(thousandths / 1000);
  const frac = String(thousandths % 1000).padStart(3, "0");
  return `${negative && thousandths > 0 ? "−" : ""}${new Intl.NumberFormat("es-ES").format(whole)},${frac}`;
}

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

function summaryLine(d: FundResponse): string {
  if (!d.rule) return "Aún no hay ninguna aportación programada.";
  const euros = formatCents(d.rule.amountCents);
  const day = WEEKDAYS[d.rule.weekday - 1];
  return d.rule.paused
    ? `Aportación de ${euros} cada ${day}: pausada.`
    : `Aportación de ${euros} cada ${day}.`;
}

export function Investment({ today = new Date() }: { today?: Date } = {}) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const s = useLoad(() => getFund(api), "fund");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const closeMessage = useCallback(() => setMessage(null), []);
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState<string | null>(null);
  const [weekday, setWeekday] = useState<number | null>(null);
  const [asOf, setAsOf] = useState(() => today.toISOString().slice(0, 10));
  const [units, setUnits] = useState("");
  const [invested, setInvested] = useState("");
  const [preview, setPreview] = useState<AdjustmentPreview | null>(null);

  async function act(run: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await run());
      s.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pantalla">
      <Cabecera titulo="Inversión">
        <Pildora mini href="#/patrimonio">
          Volver a Patrimonio
        </Pildora>
      </Cabecera>
      {message && <Aviso className="ok" texto={message} onClose={closeMessage} />}
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <Status s={s}>
        {(d) => {
          const rule = d.rule;
          const amountText =
            amount ?? (rule ? (rule.amountCents / 100).toFixed(2).replace(".", ",") : "");
          const day = weekday ?? rule?.weekday ?? 1;
          const cents = parseEuros(amountText);
          const fondo = fundView(d.position);
          return (
            <>
              <Cristal as="section" halo className="hero tarjeta" aria-labelledby="inv-vale">
                <div className="izq">
                  <div className="ex-zona">
                    <div className="ex-tit">
                      <h3 className="que" id="inv-vale">
                        Lo que vale tu fondo
                      </h3>
                      <Explica e={explainFund(d.position)} cubre />
                    </div>
                    <Cifra cents={fondo.worthCents} />
                  </div>
                  {fondo.gain && (
                    <span className="pat-lado">
                      <b>{capital(fondo.gain)}</b>
                      <Explica e={explainGain(d.position)} cubre />
                    </span>
                  )}
                  <LineaDatos tramos={[fondo.put, fondo.price]} />
                </div>
              </Cristal>

              <Cristal as="section" aria-labelledby="inv-fondo">
                <h3 id="inv-fondo">{d.position.name}</h3>
                <ul className="datos">
                  <li>
                    Participaciones: <strong>{formatUnits(d.position.unitsE6)}</strong>
                    {d.position.plannedUnitsE6 > 0 ? (
                      <span className="muted">
                        {" "}
                        · previstas: {formatUnits(d.position.plannedUnitsE6)}
                      </span>
                    ) : null}
                  </li>
                  <li>
                    Aportado: <Money cents={d.position.contributedCents} />
                    {d.position.plannedCents > 0 ? (
                      <span className="muted">
                        {" "}
                        · previsto: <Money cents={d.position.plannedCents} />
                      </span>
                    ) : null}
                  </li>
                  <li className="muted">
                    {d.position.price
                      ? `Precio del ${formatDate(d.position.price.date)}.`
                      : "Aún no hay precio del fondo."}{" "}
                    {d.position.lastStatementDate
                      ? `Último extracto: ${formatDate(d.position.lastStatementDate)}.`
                      : "Aún no has importado el extracto de MyInvestor."}
                  </li>
                  {d.position.pendingPriceCount > 0 ? (
                    <li className="warning">
                      {d.position.pendingPriceCount} compras pendientes de precio.
                    </li>
                  ) : null}
                </ul>
              </Cristal>

              <Cristal as="section" aria-labelledby="inv-regla">
                <h3 id="inv-regla">Aportación semanal</h3>
                <p role="status">{summaryLine(d)}</p>
                <form
                  className="inline"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (cents === null || cents <= 0) {
                      setError("Escribe un importe válido, por ejemplo 50 o 50,50.");
                      return;
                    }
                    void act(async () => {
                      await putFundRule(api, { amountCents: cents, weekday: day });
                      setAmount(null);
                      setWeekday(null);
                      return "Aportación guardada.";
                    });
                  }}
                >
                  <label>
                    Importe (€)
                    <input
                      inputMode="decimal"
                      value={amountText}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  <label>
                    Cada
                    <select value={day} onChange={(e) => setWeekday(Number(e.target.value))}>
                      {WEEKDAYS.map((name, i) => (
                        <option key={name} value={i + 1}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="submit"
                    disabled={busy || sinServidor}
                    title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                  >
                    {rule ? "Cambiar" : "Programar"}
                  </button>
                  {rule ? (
                    <button
                      type="button"
                      disabled={busy || sinServidor}
                      title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                      onClick={() =>
                        void act(async () => {
                          await pauseFundRule(api, !rule.paused);
                          return rule.paused ? "Aportación reanudada." : "Aportación pausada.";
                        })
                      }
                    >
                      {rule.paused ? "Reanudar" : "Pausar"}
                    </button>
                  ) : null}
                </form>
                <p className="muted small">
                  Cada semana se apunta la compra como prevista. No cuenta en tus cuentas hasta que
                  el extracto de MyInvestor la confirme.
                </p>
              </Cristal>

              <Cristal as="section" aria-labelledby="inv-previstas">
                <h3 id="inv-previstas">Compras previstas</h3>
                {d.planned.length === 0 ? (
                  <Empty>Aún no hay ninguna compra prevista.</Empty>
                ) : (
                  <div className="tabla">
                    <table>
                      <thead>
                        <tr>
                          <th>Día</th>
                          <th className="num">Importe</th>
                          <th className="num">Participaciones</th>
                          <th>Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.planned.map((p) => (
                          <tr key={p.id}>
                            <td>{formatDate(p.dueDate)}</td>
                            <td className="num">
                              <Money cents={p.amountCents} />
                            </td>
                            <td className="num">
                              {p.unitsE6 === null ? "—" : formatUnits(p.unitsE6)}
                            </td>
                            <td>{STATUS_LABEL[p.status]}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Cristal>

              <Cristal as="section" aria-labelledby="inv-ajuste">
                <h3 id="inv-ajuste">Mis participaciones</h3>
                <p className="muted small">
                  Escribe las participaciones que ves en la app de MyInvestor. Antes de guardar te
                  enseño la diferencia con lo que calcula esta app.
                </p>
                <form
                  className="inline"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const unitsE6 = parseUnits(units);
                    if (unitsE6 === null) {
                      setError("Escribe las participaciones como un número, por ejemplo 695,513.");
                      return;
                    }
                    // Lo invertido es opcional (H4b): vacío, no se manda.
                    const investedCents = invested.trim() === "" ? undefined : parseEuros(invested);
                    if (investedCents === null) {
                      setError("Escribe lo invertido como un importe, por ejemplo 1450 o 1450,50.");
                      return;
                    }
                    void act(async () => {
                      setPreview(
                        await postFundAdjustment(api, {
                          asOf,
                          unitsE6,
                          ...(investedCents === undefined ? {} : { investedCents }),
                          confirm: false,
                        }),
                      );
                      return "";
                    });
                  }}
                >
                  <label>
                    A fecha de
                    <input
                      type="date"
                      value={asOf}
                      max={today.toISOString().slice(0, 10)}
                      onChange={(e) => {
                        setAsOf(e.target.value);
                        setPreview(null);
                      }}
                    />
                  </label>
                  <label>
                    Participaciones
                    <input
                      inputMode="decimal"
                      value={units}
                      onChange={(e) => {
                        setUnits(e.target.value);
                        setPreview(null);
                      }}
                    />
                  </label>
                  <label>
                    Invertido (€, opcional)
                    <input
                      inputMode="decimal"
                      value={invested}
                      onChange={(e) => {
                        setInvested(e.target.value);
                        setPreview(null);
                      }}
                    />
                  </label>
                  <button type="submit" disabled={busy}>
                    Ver la diferencia
                  </button>
                </form>
                {preview ? (
                  <div role="status" data-testid="ajuste">
                    <p>
                      La app calculaba <strong>{formatUnits(preview.computedUnitsE6)}</strong>, tú
                      dices <strong>{formatUnits(preview.unitsE6)}</strong> (diferencia:{" "}
                      {preview.diffUnitsE6 > 0 ? "+" : ""}
                      {formatUnits(preview.diffUnitsE6)}).
                    </p>
                    {preview.investedCents !== undefined &&
                    preview.computedContributedCents !== undefined &&
                    preview.diffInvestedCents !== undefined ? (
                      <p>
                        Aportado: la app calculaba{" "}
                        <strong>{formatCents(preview.computedContributedCents)}</strong>, tú dices{" "}
                        <strong>{formatCents(preview.investedCents)}</strong> (diferencia:{" "}
                        {preview.diffInvestedCents > 0 ? "+" : ""}
                        {formatCents(preview.diffInvestedCents)}).
                      </p>
                    ) : null}
                    <Pildora
                      variante="prim"
                      escribe
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          await postFundAdjustment(api, {
                            asOf: preview.asOf,
                            unitsE6: preview.unitsE6,
                            ...(preview.investedCents === undefined
                              ? {}
                              : { investedCents: preview.investedCents }),
                            confirm: true,
                          });
                          setPreview(null);
                          setUnits("");
                          setInvested("");
                          return "Participaciones guardadas.";
                        })
                      }
                    >
                      Guardar
                    </Pildora>{" "}
                    <Pildora disabled={busy} onClick={() => setPreview(null)}>
                      Cancelar
                    </Pildora>
                  </div>
                ) : null}
              </Cristal>
            </>
          );
        }}
      </Status>
    </section>
  );
}
