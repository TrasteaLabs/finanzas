import { formatCents } from "@finanzas/panel";
import type { LoanDetail } from "@finanzas/schema";
import { useState } from "react";
import { Icono, Pildora } from "../../cristal";
import { formatDate } from "../../format";

/** Cuántas cuotas se pintan de entrada; el resto, con «Mostrar las N cuotas». */
const VISIBLE_ROWS = 48;

/** Todas las cuotas, en su hoja (024): cada una con su fecha, su reparto y lo que queda después. */
export function Cuadro({ detail }: { detail: LoanDetail }) {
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
    <>
      {hidden > 0 && (
        <p>
          <Pildora mini onClick={() => setAll(true)}>
            Mostrar las {detail.rows.length} cuotas
          </Pildora>{" "}
          <span className="muted small">{hidden === 1 ? "Falta 1." : `Faltan ${hidden}.`}</span>
        </p>
      )}
      <ul className="lista-historial" aria-label="Cuotas">
        {rows.map((r) => (
          <li key={r.n} className={r.next ? "proxima" : undefined}>
            <div>
              <span className="n">
                {formatDate(r.dueOn)}
                {r.paid ? (
                  <span className="estado">
                    <Icono name="check" size={16} />
                    Pagada
                  </span>
                ) : r.next ? (
                  <span className="estado">
                    <i className="punto" aria-hidden="true" />
                    Próxima
                  </span>
                ) : null}
              </span>
              <span className="s">
                capital {formatCents(r.principalCents)}
                {hasInterest ? ` · intereses ${formatCents(r.interestCents)}` : ""}
              </span>
              <span className="s">quedan {formatCents(r.pendingCents)}</span>
            </div>
            <span className="v">{formatCents(r.paymentCents)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
