import { exactTransferCount } from "@finanzas/panel";
import type {
  EntrySummary,
  ReviewMatch,
  ReviewNotification,
  ReviewResponse,
  TransferProposal,
  UncategorizedGroup,
} from "@finanzas/schema/api";

/** Una fila de la lista de Revisión: la cabecera de una sección o una pieza de la cola. */
export type FilaRevision =
  | { tipo: "seccion"; clave: string; titulo: string }
  | { tipo: "match"; clave: string; match: ReviewMatch }
  | { tipo: "transferencia"; clave: string; transfer: TransferProposal }
  /** «Confirmar las N exactas» (020): va bajo la cabecera de las transferencias si hay alguna. */
  | { tipo: "exactas"; clave: string; n: number }
  | { tipo: "grupo"; clave: string; grupo: UncategorizedGroup }
  | { tipo: "pendiente"; clave: string; entry: EntrySummary }
  | { tipo: "notificacion"; clave: string; notification: ReviewNotification };

/**
 * Aplana la cola de Revisión en filas, en el orden de siempre (pagos repetidos, transferencias,
 * sin categoría, pendientes, notificaciones), para que una lista virtualizada pinte solo las que se
 * ven. Las secciones vacías no salen y las claves son únicas.
 */
export function filasDeRevision(review: ReviewResponse): FilaRevision[] {
  const filas: FilaRevision[] = [];
  const vistas = new Set<string>();
  const unica = (base: string): string => {
    let clave = base;
    for (let n = 2; vistas.has(clave); n++) clave = `${base}#${n}`;
    vistas.add(clave);
    return clave;
  };

  if (review.matches.length > 0) {
    filas.push({
      tipo: "seccion",
      clave: unica("seccion-matches"),
      titulo: `¿Es el mismo pago? (${review.matches.length})`,
    });
    for (const match of review.matches)
      filas.push({ tipo: "match", clave: unica(`match-${match.id}`), match });
  }
  if (review.transfers.length > 0) {
    filas.push({
      tipo: "seccion",
      clave: unica("seccion-transferencias"),
      titulo: `Transferencias entre tus cuentas (${review.transfers.length})`,
    });
    const n = exactTransferCount(review.transfers);
    if (n > 0) filas.push({ tipo: "exactas", clave: unica("transferencias-exactas"), n });
    for (const transfer of review.transfers)
      filas.push({ tipo: "transferencia", clave: unica(`transfer-${transfer.id}`), transfer });
  }
  if (review.uncategorized.length > 0) {
    filas.push({
      tipo: "seccion",
      clave: unica("seccion-sin-categoria"),
      titulo: `Sin categoría (${review.uncategorized.length} grupos)`,
    });
    for (const grupo of review.uncategorized)
      filas.push({
        tipo: "grupo",
        clave: unica(`grupo-${grupo.merchant || grupo.entries[0]?.id || "sin-nombre"}`),
        grupo,
      });
  }
  if (review.pending.length > 0) {
    filas.push({
      tipo: "seccion",
      clave: unica("seccion-pendientes"),
      titulo: `Pendientes de confirmar (${review.pending.length})`,
    });
    for (const entry of review.pending)
      filas.push({ tipo: "pendiente", clave: unica(`pendiente-${entry.id}`), entry });
  }
  if (review.notifications.length > 0) {
    filas.push({
      tipo: "seccion",
      clave: unica("seccion-notificaciones"),
      titulo: `Notificaciones en espera (${review.notifications.length})`,
    });
    for (const notification of review.notifications)
      filas.push({
        tipo: "notificacion",
        clave: unica(`notificacion-${notification.eventId}`),
        notification,
      });
  }
  return filas;
}
