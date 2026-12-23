import { maskText, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import { type EntrySummary, IgnoreResponse, ReviewEntryResponse } from "@finanzas/schema/api";
import { useSinServidor } from "../../conexion";
import { formatDate } from "../../format";
import { Money } from "../../ui";
import { Decision, nombres } from "./Decision";
import type { Post } from "./tipos";

/** «Pendientes de confirmar»: movimientos a la espera de un sí o un no. */
export function PendingSection({
  pending,
  busy,
  post,
}: {
  pending: EntrySummary[];
  busy: boolean;
  post: Post;
}) {
  const sinServidor = useSinServidor();
  return (
    <Decision
      clave="pendientes"
      titulo={`Confirmar ${pending.length === 1 ? "1 movimiento" : `${pending.length} movimientos`}`}
      sub={nombres(pending.map((e) => maskText(e.description)))}
    >
      <ul className="groups">
        {pending.map((e: EntrySummary) => (
          <li key={e.id} className="group">
            <div>
              {formatDate(e.effectiveDate)} · {e.description} ·{" "}
              <Money cents={e.amountCents} movimiento />
            </div>
            {e.explanation && <div className="muted small">{maskText(e.explanation)}</div>}
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                post(
                  `/api/review/${encodeURIComponent(e.id)}/confirm`,
                  ReviewEntryResponse,
                  "Confirmado.",
                )
              }
            >
              Confirmar
            </button>
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                post(
                  `/api/review/${encodeURIComponent(e.id)}/ignore`,
                  IgnoreResponse,
                  "Descartado.",
                )
              }
            >
              Descartar
            </button>
          </li>
        ))}
      </ul>
    </Decision>
  );
}
