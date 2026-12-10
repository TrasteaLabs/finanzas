import { describe, expect, it, vi } from "vitest";
import { FOREGROUND_BEHAVIOR, showNotificationsWhileOpen } from "./notifications";

describe("showNotificationsWhileOpen", () => {
  it("instala un manejador que enseña el aviso con la app abierta", async () => {
    const setNotificationHandler = vi.fn();
    showNotificationsWhileOpen({ setNotificationHandler });
    expect(setNotificationHandler).toHaveBeenCalledTimes(1);
    const [handler] = setNotificationHandler.mock.calls[0] as [
      { handleNotification: () => Promise<unknown> },
    ];
    await expect(handler.handleNotification()).resolves.toEqual(FOREGROUND_BEHAVIOR);
    expect(FOREGROUND_BEHAVIOR).toMatchObject({ shouldShowBanner: true, shouldShowList: true });
  });
});
