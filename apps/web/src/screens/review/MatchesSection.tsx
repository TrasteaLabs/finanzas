import { maskText, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import { ReviewEntryResponse, type ReviewMatch } from "@finanzas/schema/api";
import { useSinServidor } from "../../conexion";
import { formatDate } from "../../format";
import { Money } from "../../ui";
import { Decision, nombres } from "./Decision";
import type { Post } from "./tipos";

/** «¿Es el mismo pago?»: coincidencias entre el móvil y el banco. */
export function MatchesSection({
  matches,
  busy,
  post,
}: {
  matches: ReviewMatch[];
  busy: boolean;
  post: Post;
}) {
  const sinServidor = useSinServidor();
  return (
    <Decision
      clave="mismo-pago"
      titulo={`¿Es el mismo pago? (${matches.length})`}
      sub={nombres(matches.map((m) => maskText(m.bank.description)))}
    >
      <ul className="groups">
        {matches.map((m: ReviewMatch) => (
          <li key={m.id} className="group" data-testid="match">
            <div>
              <strong>Móvil:</strong> {formatDate(m.draft.effectiveDate)} · {m.draft.description} ·{" "}
              <Money cents={m.draft.amountCents} movimiento />
            </div>
            <div>
              <strong>Banco:</strong> {formatDate(m.bank.effectiveDate)} · {m.bank.description} ·{" "}
              <Money cents={m.bank.amountCents} movimiento />
            </div>
            <div className="muted small">{maskText(m.explanation)}</div>
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                post(
                  `/api/review/matches/${encodeURIComponent(m.id)}/confirm`,
                  ReviewEntryResponse,
                  "Es el mismo pago: unidos en un solo movimiento.",
                )
              }
            >
              Sí, es el mismo
            </button>
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                post(
                  `/api/review/matches/${encodeURIComponent(m.id)}/reject`,
                  ReviewEntryResponse,
                  "Son pagos distintos: quedan separados.",
                )
              }
            >
              No, son distintos
            </button>
          </li>
        ))}
      </ul>
    </Decision>
  );
}
