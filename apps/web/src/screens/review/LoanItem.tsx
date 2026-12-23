import { maskText, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import type { ResolveLoanItem } from "@finanzas/schema";
import type { ReviewLoanItem } from "@finanzas/schema/api";
import { useState } from "react";
import type { z } from "zod";
import { useSinServidor } from "../../conexion";
import { Pildora } from "../../cristal";
import { formatDate } from "../../format";
import { Money } from "../../ui";
import { Decision, nombres } from "./Decision";

type Resolve = (item: ReviewLoanItem, r: z.input<typeof ResolveLoanItem>, text: string) => void;

/** Un aviso de préstamo con sus respuestas (H8): cuota, amortización (bajar la cuota o acortar el plazo), intereses o no es suyo. */
function LoanItem({
  item,
  busy,
  resolve,
}: {
  item: ReviewLoanItem;
  busy: boolean;
  resolve: Resolve;
}) {
  const sinServidor = useSinServidor();
  const [asking, setAsking] = useState(false);
  const [mode, setMode] = useState<"REDUCE_PAYMENT" | "REDUCE_TERM">("REDUCE_TERM");
  const name = item.loanName;
  return (
    <li className="group" data-testid="loan-item">
      <div>
        {item.entry ? (
          <>
            {formatDate(item.entry.effectiveDate)} · {item.entry.description} ·{" "}
            <Money cents={item.entry.amountCents} movimiento />
          </>
        ) : (
          <>
            Cuota de {name} · {formatDate(item.dueOn ?? "")}
          </>
        )}
      </div>
      <div className="muted small">{maskText(item.explanation)}</div>
      {item.kind === "MISSED" && (
        <button
          type="button"
          disabled={busy || sinServidor}
          title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
          onClick={() => resolve(item, { resolution: "ACK" }, "Entendido: aviso archivado.")}
        >
          Entendido
        </button>
      )}
      {item.kind === "RECLASSIFY" && (
        <>
          <button
            type="button"
            disabled={busy || sinServidor}
            title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
            onClick={() => resolve(item, { resolution: "ACCEPT" }, `Pasado a cuota de ${name}.`)}
          >
            Pasar a cuota
          </button>
          <button
            type="button"
            disabled={busy || sinServidor}
            title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
            onClick={() => resolve(item, { resolution: "REJECT" }, "Se queda como está.")}
          >
            Dejar como está
          </button>
        </>
      )}
      {item.kind === "UNMATCHED" && (
        <>
          <button
            type="button"
            disabled={busy || sinServidor}
            title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
            onClick={() =>
              resolve(item, { resolution: "PAYMENT" }, `Apuntado como cuota de ${name}.`)
            }
          >
            Es su cuota
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setAsking(!asking)}
            aria-expanded={asking}
          >
            Es amortización
          </button>
          <button
            type="button"
            disabled={busy || sinServidor}
            title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
            onClick={() =>
              resolve(item, { resolution: "INTEREST" }, `Apuntado como intereses de ${name}.`)
            }
          >
            Son intereses
          </button>
          <button
            type="button"
            disabled={busy || sinServidor}
            title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
            onClick={() => resolve(item, { resolution: "NOT_LOAN" }, "Vuelve a «sin categoría».")}
          >
            No es del préstamo
          </button>
          {asking && (
            <fieldset className="filters">
              <legend className="muted small">Qué baja</legend>
              <Pildora
                type="button"
                aria-pressed={mode === "REDUCE_PAYMENT"}
                onClick={() => setMode("REDUCE_PAYMENT")}
              >
                Bajar la cuota
              </Pildora>
              <Pildora
                type="button"
                aria-pressed={mode === "REDUCE_TERM"}
                onClick={() => setMode("REDUCE_TERM")}
              >
                Acortar el plazo
              </Pildora>
              <Pildora
                type="button"
                variante="prim"
                escribe
                disabled={busy}
                onClick={() =>
                  resolve(
                    item,
                    { resolution: "PREPAYMENT", mode },
                    `Apuntado como amortización de ${name}.`,
                  )
                }
              >
                Apuntar como amortización
              </Pildora>
            </fieldset>
          )}
        </>
      )}
    </li>
  );
}

/** «Pagos de préstamo»: los avisos de préstamo con sus respuestas. */
export function LoansSection({
  loans,
  busy,
  resolve,
}: {
  loans: ReviewLoanItem[];
  busy: boolean;
  resolve: Resolve;
}) {
  return (
    <Decision
      clave="prestamos"
      titulo={`Pagos de préstamo (${loans.length})`}
      sub={nombres(loans.map((l) => l.loanName))}
    >
      <ul className="groups">
        {loans.map((l: ReviewLoanItem) => (
          <LoanItem key={l.id} item={l} busy={busy} resolve={resolve} />
        ))}
      </ul>
    </Decision>
  );
}
