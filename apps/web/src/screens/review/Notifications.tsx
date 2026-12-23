import { maskText, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import { IngestStatusResponse, OkResponse, type ReviewNotification } from "@finanzas/schema/api";
import { useApi } from "../../ApiContext";
import { useSinServidor } from "../../conexion";
import { formatDate } from "../../format";
import { useLoad } from "../../useLoad";
import { Decision, nombres } from "./Decision";
import type { Post } from "./tipos";

const REASONS: Record<ReviewNotification["reason"], string> = {
  UNKNOWN_FORMAT: "Formato que aún no conozco",
  NO_ACCOUNT: "No sé de qué cuenta es",
};

/** Aviso si Android ha ocultado el contenido de notificaciones en el último mes. Sin datos, no sale. */
export function HiddenContentNotice() {
  const api = useApi();
  const status = useLoad(() => api.get("/api/ingest/status", IngestStatusResponse), "ingest");
  const n = status.data?.hiddenContentLast30Days ?? 0;
  if (n === 0) return null;
  return (
    <p role="status" className="warning" data-testid="hidden-content">
      Android ha ocultado el contenido de {n} {n === 1 ? "notificación" : "notificaciones"} en los
      últimos 30 días, y sin el texto no puedo leer el pago. En el móvil: Ajustes → Notificaciones →
      Notificaciones en la pantalla de bloqueo → «Mostrar todo el contenido».
    </p>
  );
}

/** «Notificaciones en espera»: las que no se pudieron leer, con «Ignorar». */
export function NotificationsSection({
  notifications,
  busy,
  post,
}: {
  notifications: ReviewNotification[];
  busy: boolean;
  post: Post;
}) {
  const sinServidor = useSinServidor();
  return (
    <Decision
      clave="notificaciones"
      titulo={`Notificaciones en espera (${notifications.length})`}
      sub={nombres(notifications.map((n) => REASONS[n.reason]))}
    >
      <ul className="groups">
        {notifications.map((n: ReviewNotification) => (
          <li key={n.eventId} className="group" data-testid="notification">
            <div>
              <strong>{REASONS[n.reason]}</strong>
              <span className="muted">
                {" "}
                · {n.packageName} · {formatDate(n.postedAt.slice(0, 10))}
                {n.card ? ` · tarjeta ••${n.card.last4}` : ""}
              </span>
            </div>
            <div>
              <code>{maskText(n.rawText)}</code>
            </div>
            <div className="muted small">{maskText(n.explanation)}</div>
            <button
              type="button"
              disabled={busy || sinServidor}
              title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
              onClick={() =>
                post(
                  `/api/review/notifications/${encodeURIComponent(n.eventId)}/ignore`,
                  OkResponse,
                  "Notificación ignorada.",
                )
              }
            >
              Ignorar
            </button>
          </li>
        ))}
      </ul>
    </Decision>
  );
}
