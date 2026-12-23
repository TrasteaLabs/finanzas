import { ENTRY_TEXTS, REVIEW_TEXTS } from "@finanzas/panel";
import type { Category } from "@finanzas/schema";
import type { ReviewMonth, ReviewResponse, UncategorizedGroup } from "@finanzas/schema/api";
import type { Failure, Result, ReviewApi } from "./client";

export type ReviewPhase =
  | "LOADING"
  | "READY"
  /** Sin red: se explica y no se deja tocar nada (R2). */
  | "OFFLINE"
  | "UNAUTHORIZED"
  | "NOT_CONFIGURED"
  | "ERROR";

export type ReviewState = {
  phase: ReviewPhase;
  review: ReviewResponse | null;
  categories: Category[];
  /** `""` = todos los meses. */
  month: string;
  busy: boolean;
  message: string | null;
  /** Con qué se deshace lo que dice `message`, si se puede (023). */
  undo: string | null;
  error: string | null;
};

export const initialReviewState: ReviewState = {
  phase: "LOADING",
  review: null,
  categories: [],
  month: "",
  busy: false,
  message: null,
  undo: null,
  error: null,
};

/** Meses del selector; el elegido sigue aunque se haya quedado a 0. Del más reciente al más antiguo. */
export function monthOptions(months: ReviewMonth[], selected: string): ReviewMonth[] {
  const list = [...months];
  if (selected && !list.some((m) => m.month === selected)) {
    list.push({ month: selected, count: 0 } as ReviewMonth);
  }
  return list.sort((a, b) => (a.month < b.month ? 1 : -1));
}

/** Los fallos que cambian la fase de la pantalla; el resto (`REJECTED`, `INVALID`) solo avisan. */
const PHASE_OF: Partial<Record<Failure["kind"], ReviewPhase>> = {
  OFFLINE: "OFFLINE",
  UNAUTHORIZED: "UNAUTHORIZED",
  NOT_CONFIGURED: "NOT_CONFIGURED",
};

/** Como la web: solo lo propuesto se puede decidir; lo ya resuelto no se enseña. */
const soloLoPropuesto = (review: ReviewResponse): ReviewResponse => ({
  ...review,
  transfers: review.transfers.filter((t) => t.status === "PROPOSED"),
  matches: review.matches.filter((m) => m.status === "PROPOSED"),
});

/**
 * Estado de la cola de revisión y sus acciones. No sabe de React Native: la pantalla se suscribe y
 * pinta. Tras cada acción se vuelve a pedir la cola (con el mes elegido); manda el servidor.
 */
export function createReviewController(api: ReviewApi) {
  let state: ReviewState = initialReviewState;
  const listeners = new Set<() => void>();

  const set = (patch: Partial<ReviewState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  /** Red o token cambian la fase; un «no» del servidor solo enseña su frase. */
  const fail = (error: Failure) => {
    const phase = PHASE_OF[error.kind];
    set({ ...(phase ? { phase } : {}), error: error.message, message: null });
  };

  /** Sube con cada carga y cada acción: lo que se pidió antes ya no vale y se descarta. */
  let turno = 0;

  async function loadReview(): Promise<boolean> {
    const result = await api.loadReview(state.month || undefined);
    if (!result.ok) {
      fail(result.error);
      if (!PHASE_OF[result.error.kind]) set({ phase: "ERROR" });
      return false;
    }
    set({ phase: "READY", review: soloLoPropuesto(result.data) });
    return true;
  }

  async function loadCategories() {
    if (state.categories.length > 0) return;
    const result = await api.loadCategories();
    if (result.ok) set({ categories: result.data.categories });
    else set({ error: `No pude cargar las categorías: ${result.error.message}` });
  }

  /** Carga la cola (y las categorías la primera vez). */
  async function load() {
    turno++;
    set({ phase: "LOADING", error: null, busy: true });
    try {
      if (await loadReview()) await loadCategories();
    } finally {
      set({ busy: false });
    }
  }

  /**
   * Vuelve a pedir la cola sin quitar lo que se ve (023: al volver a la app y al tirar de la lista).
   * Si falla, dice por qué y sigue lo de antes. No apaga nada: si mientras tanto se decide algo, vale
   * eso (que también vuelve a pedir la cola) y lo que llegue de aquí se descarta.
   */
  async function reload() {
    if (state.busy) return;
    if (state.phase !== "READY") return load();
    const mio = ++turno;
    const result = await api.loadReview(state.month || undefined);
    if (mio !== turno) return;
    if (result.ok) set({ review: soloLoPropuesto(result.data), error: null });
    else set({ error: result.error.message });
  }

  async function setMonth(month: string) {
    if (state.busy || month === state.month) return;
    set({ month, message: null });
    await load();
  }

  /** Ejecuta las llamadas; si todo va bien, dice `text` y recarga. */
  async function act(
    run: () => Promise<Array<Result<unknown>>>,
    text: () => string,
    undo: () => string | undefined = () => undefined,
  ) {
    if (state.busy || state.phase !== "READY") return;
    turno++;
    set({ busy: true, error: null, message: null, undo: null });
    try {
      const failed = (await run()).find((r) => !r.ok);
      if (failed && !failed.ok) {
        fail(failed.error);
        // Otro cliente pudo hacerlo antes (409/404): se enseña el error y se recarga lo que queda.
        if (!PHASE_OF[failed.error.kind]) {
          const error = state.error;
          await loadReview();
          set({ error });
        }
        return;
      }
      const message = text();
      if (await loadReview()) set({ message, undo: undo() ?? null });
    } finally {
      set({ busy: false });
    }
  }

  const categoryName = (id: string) =>
    state.categories.find((c) => c.id === id)?.name ?? "la categoría";

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    reload,
    setMonth,

    /** Corrige la categoría del grupo entero; la regla sale de aquí (R4). */
    async correct(group: UncategorizedGroup, categoryId: string) {
      const first = group.entries[0];
      if (!first) return;
      let text = "";
      let undo: string | undefined;
      await act(
        async () => {
          const result = await api.correct(first.id, categoryId);
          if (result.ok) {
            undo = result.data.undo;
            const { rule, ruleCreated, appliedCount } = result.data;
            const name = categoryName(categoryId);
            text = rule
              ? `Hecho: «${group.merchant || first.description}» → ${name}. Regla ${ruleCreated ? "creada" : "actualizada"}; ${appliedCount === 1 ? "1 movimiento más categorizado" : `${appliedCount} movimientos más categorizados`}.`
              : `Hecho: ese movimiento → ${name}. No hay comercio con el que crear una regla.`;
          }
          return [result];
        },
        () => text,
        () => undo,
      );
    },

    /** «Deshacer» del aviso (023): lo último vuelve a la cola, con su regla como estaba. */
    async undo() {
      const id = state.undo;
      if (id === null) return;
      await act(
        async () => [await api.undo(id)],
        () => REVIEW_TEXTS.undone,
      );
    },
    /** El aviso se ha ido solo. */
    closeMessage: () => set({ message: null, undo: null }),

    /** «Dejar sin categoría»: confirma uno a uno los movimientos del grupo. */
    leaveUncategorized: (group: UncategorizedGroup) =>
      act(
        async () => {
          const results: Array<Result<unknown>> = [];
          for (const entry of group.entries) {
            const result = await api.confirmEntry(entry.id);
            results.push(result);
            if (!result.ok) break;
          }
          return results;
        },
        () => "Dejado sin categoría.",
      ),

    confirmEntry: (entryId: string) =>
      act(
        async () => [await api.confirmEntry(entryId)],
        () => "Confirmado.",
      ),
    ignoreEntry: (entryId: string) =>
      act(
        async () => [await api.ignoreEntry(entryId)],
        () => "Descartado.",
      ),
    confirmTransfer: (id: string) =>
      act(
        async () => [await api.confirmTransfer(id)],
        () => "Transferencia confirmada.",
      ),
    rejectTransfer: (id: string) =>
      act(
        async () => [await api.rejectTransfer(id)],
        () => "No es una transferencia.",
      ),
    /** Confirma de una vez los traspasos exactos (020, como la web); dice cuántos confirmó el servidor. */
    async confirmExactTransfers() {
      let confirmed = 0;
      await act(
        async () => {
          const result = await api.confirmExactTransfers();
          if (result.ok) confirmed = result.data.confirmed;
          return [result];
        },
        () => REVIEW_TEXTS.confirmedExact(confirmed),
      );
    },
    /** Los gastos de los que puede ser la devolución un ingreso de la cola: solo lee. */
    refundCandidates: (entryId: string) => api.getRefundCandidates(entryId),
    /** Ata un ingreso de la cola a su gasto (020): toma su categoría y sale de la cola. */
    linkRefund: (incomeEntryId: string, expenseEntryId: string, expense: string) =>
      act(
        async () => [await api.linkRefund(incomeEntryId, expenseEntryId)],
        () => ENTRY_TEXTS.linked(expense),
      ),
    confirmMatch: (id: string) =>
      act(
        async () => [await api.confirmMatch(id)],
        () => "Es el mismo pago: fundido con el extracto.",
      ),
    rejectMatch: (id: string) =>
      act(
        async () => [await api.rejectMatch(id)],
        () => "No es el mismo pago.",
      ),
    ignoreNotification: (eventId: string) =>
      act(
        async () => [await api.ignoreNotification(eventId)],
        () => "Notificación ignorada.",
      ),
  };
}

export type ReviewController = ReturnType<typeof createReviewController>;
