import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { registerBackgroundSync } from "./background";
import { loadBankCache } from "./bank/storage";
import { refreshNow, settingsStore } from "./device";
import { createReviewClient } from "./review/client";
import { reviewTotal } from "./review/controller";
import { testConnection } from "./sync/connection";
import { computeNotices, type Notice } from "./sync/notices";

export type Overview = { notices: Notice[] };

/**
 * Los avisos de la banda que ven todas las pestañas: servidor, token, Revisión y banco. Se refrescan
 * al abrir la app, al volver al primer plano y cuando Ajustes guarda.
 */
export function useOverview(): { overview: Overview; refresh(): Promise<void> } {
  const [overview, setOverview] = useState<Overview>({ notices: [] });
  // Solo cambian con una respuesta clara del servidor: sin red se queda lo último que se supo.
  const unauthorized = useRef(false);
  const reviewCount = useRef<number | null>(null);
  const busy = useRef(false);
  // Una petición que llega con otra en curso (p. ej. guardar el token) se repite al acabar.
  const again = useRef(false);

  const refresh = useCallback(async (): Promise<void> => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      await refreshNow();
      const settings = await settingsStore.load();
      const configured = Boolean(settings.serverUrl && settings.token);
      if (!configured) {
        unauthorized.current = false;
        reviewCount.current = null;
      } else {
        const connection = { baseUrl: settings.serverUrl, token: settings.token, fetch };
        // `hiddenContentLast30Days` era del lector de notificaciones: aquí no se usa.
        const status = await testConnection(connection).catch(() => null);
        if (status?.ok) {
          unauthorized.current = false;
          const review = await createReviewClient(connection)
            .loadReview()
            .catch(() => null);
          reviewCount.current = review?.ok ? reviewTotal(review.data) : null;
        } else if (status?.reason === "UNAUTHORIZED") {
          unauthorized.current = true;
          reviewCount.current = null;
        }
      }
      const bank = (await loadBankCache())?.status ?? null;
      setOverview({
        notices: computeNotices({
          configured,
          unauthorized: unauthorized.current,
          reviewCount: reviewCount.current,
          bank,
          now: Date.now(),
        }),
      });
    } catch {
      // Sin ajustes legibles se quedan los avisos de la vez anterior.
    } finally {
      busy.current = false;
      if (again.current) {
        again.current = false;
        void refresh();
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    void registerBackgroundSync().catch(() => {});
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  return { overview, refresh };
}
