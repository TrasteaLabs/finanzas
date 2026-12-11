import { SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import {
  ConfirmExactTransfersResponse,
  type TransferProposal,
  TransferResponse,
} from "@finanzas/schema/api";
import { useSinServidor } from "../../conexion";
import { Cristal, Pildora } from "../../cristal";
import { formatDate } from "../../format";
import { Money } from "../../ui";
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
  // Como `isExactTransfer` del servidor: como mucho un día hábil, entre dos cuentas distintas.
  const exact = proposed.filter(
    (t) => t.businessDaysApart <= 1 && t.outgoing.accountId !== t.incoming.accountId,
  ).length;
  return (
    <Cristal>
      <h3>Transferencias propuestas</h3>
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
                exact === 1
                  ? "Confirmada la transferencia que casaba exacta."
                  : `Confirmadas las ${exact} transferencias que casaban exactas.`,
              )
            }
          >
            {exact === 1 ? "Confirmar la exacta" : `Confirmar las ${exact} exactas`}
          </Pildora>
          <span className="muted small">
            Mismo importe entre tus cuentas y como mucho un día hábil de diferencia. Las demás, una
            a una.
          </span>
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
    </Cristal>
  );
}
