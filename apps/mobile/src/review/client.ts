import {
  CategoriesResponse,
  ConfirmExactTransfersResponse,
  CorrectionResponse,
  IgnoreResponse,
  OkResponse,
  ReimbursementCandidatesResponse,
  ReimbursementResponse,
  ReviewEntryResponse,
  ReviewResponse,
  TransferResponse,
} from "@finanzas/schema/api";
import { type ClientConfig, createCaller, type Failure, type Result, type Schema } from "../http";

export type { Failure, Result };

export type ReviewClientConfig = ClientConfig;

/** Cliente de la cola de revisión: las mismas rutas que la web, con cada respuesta validada. */
export function createReviewClient(config: ReviewClientConfig) {
  const call = createCaller(config);

  const post = <T>(path: string, schema: Schema<T>, body?: unknown) =>
    call("POST", path, schema, body === undefined ? {} : { body });
  const id = encodeURIComponent;

  return {
    loadReview: (month?: string) =>
      call("GET", "/api/review", ReviewResponse, { query: { month } }),
    loadCategories: () => call("GET", "/api/categories", CategoriesResponse),
    /** Corrige la categoría del grupo entero y crea o actualiza la regla (R4). */
    correct: (entryId: string, categoryId: string) =>
      post(`/api/review/${id(entryId)}/correct`, CorrectionResponse, {
        categoryId,
        applyToGroup: true,
      }),
    /** Deshace lo último que se hizo de un toque (023), con el `undo` de su respuesta. */
    undo: (undoId: string) => post(`/api/undo/${id(undoId)}`, OkResponse),
    confirmEntry: (entryId: string) =>
      post(`/api/review/${id(entryId)}/confirm`, ReviewEntryResponse),
    ignoreEntry: (entryId: string) => post(`/api/review/${id(entryId)}/ignore`, IgnoreResponse),
    confirmTransfer: (transferId: string) =>
      post(`/api/review/transfers/${id(transferId)}/confirm`, TransferResponse),
    rejectTransfer: (transferId: string) =>
      post(`/api/review/transfers/${id(transferId)}/reject`, TransferResponse),
    /** Confirma de una vez las propuestas exactas (020, como la web). */
    confirmExactTransfers: () =>
      post("/api/review/transfers/confirm-exact", ConfirmExactTransfersResponse),
    /** Un ingreso de la cola: los gastos de los que puede ser la devolución, y atarlo a uno. */
    getRefundCandidates: (entryId: string) =>
      call(
        "GET",
        `/api/entries/${id(entryId)}/reimbursement-candidates`,
        ReimbursementCandidatesResponse,
      ),
    linkRefund: (incomeEntryId: string, expenseEntryId: string) =>
      post("/api/reimbursements", ReimbursementResponse, { incomeEntryId, expenseEntryId }),
    confirmMatch: (matchId: string) =>
      post(`/api/review/matches/${id(matchId)}/confirm`, ReviewEntryResponse),
    rejectMatch: (matchId: string) =>
      post(`/api/review/matches/${id(matchId)}/reject`, ReviewEntryResponse),
    ignoreNotification: (eventId: string) =>
      post(`/api/review/notifications/${id(eventId)}/ignore`, OkResponse),
  };
}

export type ReviewApi = ReturnType<typeof createReviewClient>;
