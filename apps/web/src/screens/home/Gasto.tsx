import {
  type ChartSlot,
  type Explanation,
  LOANS_CATEGORY,
  type SpendingPlace,
  type SpendingTarget,
  type SpendingView,
  segmentGrow,
  spoken,
  YEAR_CHART_TITLE,
  type YearChartView,
} from "@finanzas/panel";
import { useState } from "react";
import { Cristal, Icono } from "../../cristal";
import { Explica } from "../../explica";

/** Adónde lleva cada ficha del gasto (encargo 014). */
export const SPENDING_HREF: Record<SpendingPlace, string> = {
  LOANS: `#/mes?categoria=${LOANS_CATEGORY}`,
  LOAN_BILLS: "#/recibos?ver=prestamos",
  SUBSCRIPTIONS: "#/recibos?ver=suscripciones",
  MONTH: "#/mes",
};

/** La clase de color de un tramo: `s0`…`s4` las categorías, `so` «Otras», `sn` «Sin categoría». */
export const slotClass = (slot: ChartSlot) =>
  slot === "OTHER" ? "so" : slot === "NONE" ? "sn" : `s${slot}`;

/** El aviso que abre la campana desde la franja de Inicio (lo escucha `BurbujaAvisos`). */
export const OPEN_ALERTS = "finanzas:abrir-avisos";

/**
 * «Gasto de <mes>» (014): la cifra neta del mes con «lo normal» y sus tres fichas (préstamos,
 * suscripciones y el resto), cada una a la página que la explica. Debajo, si hay un aviso
 * importante, una franja con el primero. Las fichas son filas, no cajas dentro de la caja (024).
 */
export function GastoMes({
  view,
  aviso,
  explica,
}: {
  view: SpendingView;
  aviso: string | null;
  /** De dónde sale cada cifra (022). */
  explica: {
    total: Explanation;
    normal: Explanation | null;
    ficha: (target: SpendingTarget) => Explanation;
  };
}) {
  return (
    <Cristal
      as="section"
      className="gasto-mes"
      aria-labelledby="gasto-mes-t"
      data-testid="gasto-mes"
    >
      <div className="gm-cifra">
        <div className="ex-zona">
          <div className="ex-tit">
            <h2 className="zona-t" id="gasto-mes-t">
              {view.title}
            </h2>
            <Explica e={explica.total} cubre />
          </div>
          <span className="gm-v">{view.amount}</span>
        </div>
        {view.normal && (
          <span className="gm-normal ex-tit">
            {view.normal}
            <Explica e={explica.normal} />
          </span>
        )}
      </div>
      {view.range && <p className="gm-rango">{view.range}</p>}
      <ul className="gm-fichas">
        {view.cards.map((c) => (
          <li key={c.target} className="gm-fila">
            <a
              className="gm-ficha t"
              href={c.entries ?? SPENDING_HREF[c.goesTo]}
              data-testid={`ficha-${c.target}`}
            >
              <span className="gm-ficha-n">{c.title}</span>
              <span className="gm-ficha-s">{c.line}</span>
              <span className="gm-ficha-v">{c.amount}</span>
            </a>
            <Explica e={explica.ficha(c.target)} />
          </li>
        ))}
      </ul>
      {aviso && (
        <div className="gm-aviso" data-testid="franja-aviso">
          <Icono name="notifications" filled size={20} />
          <span>{aviso}</span>
          <button
            type="button"
            className="pildora sec t"
            onClick={() => window.dispatchEvent(new Event(OPEN_ALERTS))}
          >
            Ver
          </button>
        </div>
      )}
    </Cristal>
  );
}

const pct = (part: number, whole: number) =>
  `${whole <= 0 ? 0 : Math.max(0, (part / whole) * 100)}%`;

/**
 * «Gasto de los últimos 12 meses» (014): barras apiladas por categoría de los últimos 12 meses, con el mes en curso
 * marcado y la media punteada. Vive en el detalle del mes (024): `mes` es el que se ve. Al pasar el
 * ratón o con el foco, el desglose del mes; al hacer clic, su detalle. Una tabla oculta repite las cifras para el lector de pantalla.
 */
export function GastoAno({ chart, mes }: { chart: YearChartView; mes?: string }) {
  const [activo, setActivo] = useState<number | null>(null);
  const top = chart.axis.topCents;
  const conDatos = chart.months.filter((m) => !m.noData);
  return (
    <Cristal
      as="section"
      className="anual"
      aria-labelledby="anual-t"
      data-testid="gasto-anual"
      titulo={
        <>
          <h2 className="zona-t" id="anual-t">
            {YEAR_CHART_TITLE}
          </h2>
          {chart.averageNote && <small>{chart.averageNote}</small>}
        </>
      }
    >
      {chart.empty ? (
        <p className="vacio-txt">
          Aún no hay gastos que enseñar. Importa un extracto y saldrán aquí.
        </p>
      ) : (
        <>
          <ul className="anual-leyenda">
            {chart.legend.map((l) => (
              <li key={String(l.slot)}>
                <i className={`serie ${slotClass(l.slot)}`} aria-hidden="true" />
                {l.name}
              </li>
            ))}
          </ul>
          <div className="anual-graf">
            <div className="anual-eje" aria-hidden="true">
              {chart.axis.ticks.map((t) => (
                <span key={t.cents} style={{ bottom: pct(t.cents, top) }}>
                  {t.text}
                </span>
              ))}
            </div>
            <div className="anual-plano">
              {chart.axis.ticks.map((t) => (
                <i key={t.cents} className="anual-guia" style={{ bottom: pct(t.cents, top) }} />
              ))}
              {chart.averageCents !== null && (
                <div
                  className="anual-media"
                  style={{ bottom: pct(chart.averageCents, top) }}
                  aria-hidden="true"
                >
                  <span>{chart.averageText}</span>
                </div>
              )}
              <ol className="anual-barras">
                {chart.months.map((m, i) => (
                  <li
                    key={m.month}
                    className={[
                      m.current && "hoy",
                      m.month === mes && "visto",
                      i >= chart.months.length - 3 && "der",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {m.noData ? (
                      <span className="anual-col sin" title="Sin datos" />
                    ) : (
                      <button
                        type="button"
                        className="anual-col"
                        aria-current={m.month === mes ? "true" : undefined}
                        aria-label={spoken(
                          `${m.title}${m.segments.length > 0 ? `: ${m.segments.map((s) => `${s.name} ${s.text}`).join(", ")}` : ""}. Abrir el detalle del mes`,
                        )}
                        onMouseEnter={() => setActivo(i)}
                        onMouseLeave={() => setActivo((a) => (a === i ? null : a))}
                        onFocus={() => setActivo(i)}
                        onBlur={() => setActivo((a) => (a === i ? null : a))}
                        onClick={() => {
                          window.location.hash = `#/mes?mes=${m.month}`;
                        }}
                      >
                        <span className="anual-pila" style={{ height: pct(m.totalCents, top) }}>
                          {m.segments.map((s) => (
                            <i
                              key={String(s.slot)}
                              className={slotClass(s.slot)}
                              style={{ flexGrow: segmentGrow(s) }}
                            />
                          ))}
                        </span>
                      </button>
                    )}
                    <span className="anual-mes" aria-hidden="true">
                      {m.label}
                    </span>
                    {activo === i && (
                      <div className="anual-tip" role="tooltip" data-testid="anual-tip">
                        <strong>{m.title}</strong>
                        <ul>
                          {[...m.segments].reverse().map((s) => (
                            <li key={String(s.slot)}>
                              <i className={`serie ${slotClass(s.slot)}`} aria-hidden="true" />
                              <span>{s.name}</span>
                              <span className="v">{s.text}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </div>
          <div className="sr-only">
            <table>
              <caption>Gasto de cada mes por categoría</caption>
              <thead>
                <tr>
                  <th scope="col">Mes</th>
                  <th scope="col">Total</th>
                  {chart.legend.map((l) => (
                    <th key={String(l.slot)} scope="col">
                      {l.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {conDatos.map((m) => (
                  <tr key={m.month}>
                    <th scope="row">{m.title.split(":")[0]}</th>
                    <td>{spoken(m.totalText)}</td>
                    {chart.legend.map((l) => {
                      const s = m.segments.find((x) => x.slot === l.slot);
                      return <td key={String(l.slot)}>{s ? spoken(s.text) : "0"}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Cristal>
  );
}
