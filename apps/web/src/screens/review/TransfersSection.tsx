import { exactTransferCount, maskText, REVIEW_TEXTS, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import {
  ConfirmExactTransfersResponse,
  type TransferProposal,
  TransferResponse,
} from "@finanzas/schema/api";
import { useSinServidor } from "../../conexion";
import { Pildora } from "../../cristal";
import { formatDate } from "../../format";
import { Money } from "../../ui";
import { Decision, nombres } from "./Decision";
import type { Post } from "./tipos";

/** «Transferencias propuestas»: entre cuentas propias; confirmadas no cuentan como gasto ni ingreso. */
export function TransfersSection({
  proposed,
  busy,
  post,
}: {
  proposed: TransferProposal[];
  busy: boolean;
  post: Post;
}) {
  const sinServidor = useSinServidor();
  const exact = exactTransferCount(proposed);
  return (
    <Decision
      clave="transferencias"
      titulo={`¿Traspasos entre tus cuentas? (${proposed.length})`}
      sub={nombres(proposed.map((t) => maskText(t.outgoing.description)))}
    >
      {exact > 0 && (
        <div className="acc">
          <Pildora
            variante="prim"
            escribe
            disabled={busy}
            onClick={() =>
              post(
                "/api/review/transfers/confirm-exact",
                ConfirmExactTransfersResponse,
                REVIEW_TEXTS.confirmedExact(exact),
              )
            }
          >
            {REVIEW_TEXTS.confirmExact(exact)}
          </Pildora>
          <span className="muted small">{REVIEW_TEXTS.exactNote}</span>
        </div>
      )}
      <ul className="groups">
        {proposed.map((t: TransferProposal) => (
          <li key={t.id} className="group">
            <div>
              <Money cents={t.amountCents} /> · sale el {formatDate(t.outgoing.effectiveDate)} (
              {t.outgoing.description}) y entra el {formatDate(t.incoming.effectiveDate)} (
              {t.incoming.description})
            </div>
            <div className="muted small">
              {t.businessDaysApart} días hábiles de diferencia. Si lo confirmas, no cuenta como
              gasto ni ingreso.
            </div>
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                post(
                  `/api/review/transfers/${encodeURIComponent(t.id)}/confirm`,
                  TransferResponse,
                  "Transferencia confirmada.",
                )
              }
            >
              Es una transferencia
            </button>
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                post(
                  `/api/review/transfers/${encodeURIComponent(t.id)}/reject`,
                  TransferResponse,
                  "Propuesta rechazada.",
                )
              }
            >
              No lo es
            </button>
          </li>
        ))}
      </ul>
    </Decision>
  );
}
