// Avisos con la app abierta. Sin manejador, `expo-notifications` no enseña nada mientras la app
// está en primer plano: el aviso de caducidad que sale al abrirla (`refreshBank`) se perdía en
// silencio y quedaba como enviado. Se instala una vez al arrancar (`index.ts`).
import type { NotificationBehavior } from "expo-notifications";

/** Con la app abierta, el aviso se ve igual que con ella cerrada (sin sonido ni globo). */
export const FOREGROUND_BEHAVIOR: NotificationBehavior = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

export interface NotificationHandlerTarget {
  setNotificationHandler(handler: {
    handleNotification: () => Promise<NotificationBehavior>;
  }): void;
}

export function showNotificationsWhileOpen(target: NotificationHandlerTarget): void {
  target.setNotificationHandler({ handleNotification: async () => FOREGROUND_BEHAVIOR });
}
