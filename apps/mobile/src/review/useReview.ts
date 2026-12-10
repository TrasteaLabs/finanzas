import { useEffect, useState, useSyncExternalStore } from "react";
import { settingsStore } from "../device";
import { createReviewClient } from "./client";
import {
  createReviewController,
  initialReviewState,
  type ReviewController,
  type ReviewState,
} from "./controller";

const noopSubscribe = () => () => {};

/**
 * Controlador de la cola ligado al servidor de Ajustes. Lee los ajustes y carga al montar la
 * pantalla (es decir, cada vez que se abre la pestaña).
 */
export function useReview(): { controller: ReviewController | null; state: ReviewState } {
  const [controller, setController] = useState<ReviewController | null>(null);

  useEffect(() => {
    let cancelled = false;
    void settingsStore.load().then((settings) => {
      if (cancelled) return;
      const created = createReviewController(
        createReviewClient({ baseUrl: settings.serverUrl, token: settings.token, fetch }),
      );
      setController(created);
      void created.load();
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const state = useSyncExternalStore(
    controller ? controller.subscribe : noopSubscribe,
    controller ? controller.getState : () => initialReviewState,
  );
  return { controller, state };
}
