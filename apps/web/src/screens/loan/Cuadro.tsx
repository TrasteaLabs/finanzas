import { formatCents } from "@finanzas/panel";
import type { LoanDetail, LoanRowState } from "@finanzas/schema";
import { useState } from "react";
import { Cristal, Hoja, Icono, Pildora } from "../../cristal";
import { formatDate } from "../../format";
import { BarraPagado } from "../Worth";

/** El detalle de una cuota del cuadro (panel por la derecha). */
export function CuotaDetalle({
  row,
  principal,
  onClose,
}: {
  row: LoanRowState;
  principal: number;
  onClose: () => void;
}) {
  const pct = Math.min(
    100,
    Math.max(0, Math.round(((principal - row.pendingCents) * 100) / principal)),
  );
  return (
    <Hoja
      titulo={`Cuota ${row.n}`}
      extra={<span className="h-total">{formatCents(row.paymentCents)}</span>}
      onClose={onClose}
    >
      <dl className="detalle-cuota">
        <dt>Fecha</dt>
        <dd>{formatDate(row.dueOn)}</dd>
        <dt>Capital (baja tu deuda)</dt>
        <dd>{formatCents(row.principalCents)}</dd>
        <dt>Intereses (lo que cuesta)</dt>
        <dd>{formatCents(row.interestCents)}</dd>
        <dt>Te queda por pagar</dt>
        <dd>{formatCents(row.pendingCents)}</dd>
        <dt>Estado</dt>
        <dd>{row.paid ? "Pagada" : row.next ? "Próxima" : "Pendiente"}</dd>
      </dl>
      <BarraPagado pct={pct} />
    </Hoja>
  );
}

/** Cuántas filas del cuadro se pintan de entrada; el resto, con «Mostrar todas». */
const VISIBLE_ROWS = 48;

export function Cuadro({
  detail,
  onRow,
}: {
  detail: LoanDetail;
  onRow: (r: LoanRowState) => void;
}) {
  const [all, setAll] = useState(false);
  const firstNext = Math.max(
    0,
    detail.rows.findIndex((r) => r.next),
  );
  const from = all ? 0 : Math.max(0, firstNext - 2);
  const rows = all ? detail.rows : detail.rows.slice(from, from + VISIBLE_ROWS);
  const hidden = detail.rows.length - rows.length;
  const hasInterest = detail.interestPaidCents + detail.interestLeftCents > 0;
  return (
    <Cristal as="section" aria-labelledby="cuadro-t">
      <div className="t-cab">
        <h3 id="cuadro-t">Cuadro de amortización</h3>
      </div>
      <div className="tabla">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th className="num">Cuota</th>
              <th className="num">Capital</th>
              {hasInterest && <th className="num">Intereses</th>}
              <th className="num">Pendiente</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.n} className={r.next ? "proxima" : undefined}>
                <td>
                  <button type="button" className="enlace" onClick={() => onRow(r)}>
                    {formatDate(r.dueOn)}
                  </button>
                </td>
                <td className="num">{formatCents(r.paymentCents)}</td>
                <td className="num">{formatCents(r.principalCents)}</td>
                {hasInterest && <td className="num">{formatCents(r.interestCents)}</td>}
                <td className="num">{formatCents(r.pendingCents)}</td>
                <td>
                  {r.paid ? (
                    <span className="estado">
                      <Icono name="check" size={16} />
                      Pagado
                    </span>
                  ) : r.next ? (
                    <span className="estado">
                      <i className="punto" aria-hidden="true" />
                      Próxima
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hidden > 0 && (
        <p>
          <Pildora mini onClick={() => setAll(true)}>
            Mostrar las {detail.rows.length} cuotas
          </Pildora>{" "}
          <span className="muted small">Y {hidden} cuotas más.</span>
        </p>
      )}
    </Cristal>
  );
}
