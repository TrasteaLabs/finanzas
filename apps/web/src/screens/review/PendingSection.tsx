import { maskText, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import { type EntrySummary, IgnoreResponse, ReviewEntryResponse } from "@finanzas/schema/api";
import { useSinServidor } from "../../conexion";
import { Cristal } from "../../cristal";
import { formatDate } from "../../format";
import { Money } from "../../ui";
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
    <Cristal>
      <h3>Pendientes de confirmar</h3>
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
    </Cristal>
  );
}
