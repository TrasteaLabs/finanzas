import type { BankStatusResponse } from "@finanzas/schema/api";
import type { Failure } from "../http";
import type { BankApi } from "./client";
import { BUSY_TEXT, parseAppReturn } from "./logic";

export const BANK_RETURN_URL = "finanzas://banco";

export type BankPhase =
  | "LOADING"
  | "READY"
  | "OFFLINE"
  | "UNAUTHORIZED"
  | "NOT_CONFIGURED"
  | "ERROR";

export type BankState = {
  phase: BankPhase;
  /** Último estado conocido (de ahora, o de la copia local si no hay red). */
  status: BankStatusResponse | null;
  /** Cuándo se obtuvo `status` (ms), para enseñar «último estado a las…». */
  fetchedAt: number | null;
  busy: boolean;
  message: string | null;
  error: string | null;
};

export const initialBankState: BankState = {
  phase: "LOADING",
  status: null,
  fetchedAt: null,
  busy: false,
  message: null,
  error: null,
};

/** Resultado de abrir la pestaña del banco (`expo-web-browser`): éxito con la URL de vuelta, o cierre. */
export type AuthSession =
  | { type: "success"; url: string }
  | { type: "cancel" | "dismiss" | "locked" };

export type BankDeps = {
  api: BankApi;
  /** Abre `url` en Custom Tabs y espera la vuelta a `returnUrl`. Nunca WebView. */
  openAuth: (url: string, returnUrl: string) => Promise<AuthSession>;
  now: () => number;
  /** Copia local del último estado, para verlo sin red. */
  cache: {
    load(): Promise<{ status: BankStatusResponse; fetchedAt: number } | null>;
    save(value: { status: BankStatusResponse; fetchedAt: number }): Promise<void>;
  };
};

const PHASE_OF: Partial<Record<Failure["kind"], BankPhase>> = {
  OFFLINE: "OFFLINE",
  UNAUTHORIZED: "UNAUTHORIZED",
  NOT_CONFIGURED: "NOT_CONFIGURED",
};

/** Sin red no se deja conectar ni sincronizar: la sección enseña lo último conocido (R2). */
export function canAct(state: BankState): boolean {
  return state.phase === "READY" && !state.busy && state.status?.configured === true;
}

export function createBankController(deps: BankDeps) {
  let state: BankState = initialBankState;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<BankState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  /** Texto de un fallo; el 409 de «autorización en marcha» conserva la hora que dice el servidor. */
  function failureText(error: Failure): string {
    if (error.status === 409) {
      return error.message.includes(BUSY_TEXT) ? error.message : `${BUSY_TEXT}.`;
    }
    return error.message;
  }

  /** `keep`: conserva el mensaje o el error de la acción que acaba de pasar (conectar, sincronizar). */
  async function load(keep = false): Promise<void> {
    set({ busy: true, ...(keep ? {} : { error: null, message: null }) });
    const result = await deps.api.status();
    if (result.ok) {
      const fetchedAt = deps.now();
      await deps.cache.save({ status: result.data, fetchedAt }).catch(() => {});
      set({ phase: "READY", status: result.data, fetchedAt, busy: false });
      return;
    }
    const cached = state.status ? null : await deps.cache.load().catch(() => null);
    set({
      phase: PHASE_OF[result.error.kind] ?? "ERROR",
      ...(cached ? { status: cached.status, fetchedAt: cached.fetchedAt } : {}),
      busy: false,
      error: result.error.message,
    });
  }

  /** Renovar una conexión que ya hay (o conectar un banco conocido por su id). */
  function connect(aspsp: string): Promise<void> {
    return authorize(() => deps.api.authorize(aspsp));
  }

  /** Conectar un banco nuevo de la lista (021), aunque ya haya otro del mismo banco. */
  function connectNew(bank: { name: string; country: string; label?: string }): Promise<void> {
    return authorize(() => deps.api.connectNew(bank));
  }

  /** Asociar (o con `null`, desasociar) una cuenta del banco a una del libro (021). */
  async function link(aspsp: string, ref: string, accountId: string | null): Promise<void> {
    if (!canAct(state)) return;
    set({ busy: true, message: null, error: null });
    const result = await deps.api.link(aspsp, ref, accountId);
    if (!result.ok) {
      // Aquí un 409 es «esa cuenta ya está asociada», no una autorización en marcha.
      set({ busy: false, error: result.error.message });
      return;
    }
    set({ message: accountId === null ? "Cuenta desasociada." : "Cuenta asociada." });
    await load(true);
  }

  async function authorize(start: () => ReturnType<BankApi["authorize"]>): Promise<void> {
    if (!canAct(state)) return;
    set({ busy: true, message: null, error: null });
    const auth = await start();
    if (!auth.ok) {
      set({ busy: false, error: failureText(auth.error) });
      return;
    }
    let session: AuthSession;
    try {
      session = await deps.openAuth(auth.data.url, BANK_RETURN_URL);
    } catch {
      set({ busy: false, error: "No se pudo abrir el navegador." });
      return;
    }
    if (session.type !== "success") {
      set({
        busy: false,
        message:
          "Cerraste el navegador antes de terminar. Si ya aprobaste el aviso en la app del banco, pulsa «Actualizar».",
      });
      return;
    }
    const back = parseAppReturn(session.url);
    if (!back.ok) {
      set({ busy: false, error: back.message });
      return;
    }
    set({ message: "Conectado." });
    await load(true);
  }

  async function sync(): Promise<void> {
    if (!canAct(state)) return;
    set({ busy: true, message: null, error: null });
    const result = await deps.api.sync();
    if (!result.ok) {
      set({ busy: false, error: failureText(result.error) });
      return;
    }
    const { run } = result.data;
    const fresh = run.accounts.reduce((n, a) => n + a.newCount, 0);
    const failed = run.accounts.filter((a) => a.error !== null).length;
    if (run.result === "ERROR") {
      set({ error: run.error ?? "La sincronización falló." });
    } else {
      const text = `Sincronizado: ${fresh} ${fresh === 1 ? "movimiento nuevo" : "movimientos nuevos"}.`;
      set({ message: failed > 0 ? `${text} ${failed} cuenta(s) con error.` : text });
    }
    await load(true);
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load: () => load(),
    connect,
    connectNew,
    link,
    sync,
    /** La lista de bancos de un país (no se guarda en el estado: la pide «Añadir un banco»). */
    listBanks: (country: string) => deps.api.aspsps(country),
    /** Las cuentas del libro, para asociar una del banco. */
    listAccounts: () => deps.api.accounts(),
  };
}

export type BankController = ReturnType<typeof createBankController>;
