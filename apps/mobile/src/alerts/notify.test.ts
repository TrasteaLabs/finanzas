import { amountsHidden, notificationText, setAmountsHidden } from "@finanzas/panel";
import { describe, expect, it, vi } from "vitest";
import { avisoNomina, avisoRetraso, semanaInventada } from "../home/fixtures";
import { checkAlertNotifications, type NotifyDeps, opensAlertsCard } from "./notify";

vi.mock("@finanzas/panel", async (original) => {
  const real = await original<typeof import("@finanzas/panel")>();
  return { ...real, notificationText: vi.fn(real.notificationText) };
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const settings = { serverUrl: "https://mi-pc.example.ts.net", token: "secreto" };

type Call = { method: string; path: string; body?: unknown };

function setup(
  answer: unknown,
  opts: {
    granted?: boolean;
    status?: number;
    schedule?: () => Promise<void>;
    throwFetch?: boolean;
    privacyOn?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const scheduled: { title: string; body: string; data: unknown }[] = [];
  const channel = vi.fn(async () => {});
  const deps: NotifyDeps = {
    fetch: (async (url: string, init: RequestInit) => {
      if (opts.throwFetch) throw new Error("sin red");
      const path = new URL(url).pathname;
      calls.push({
        method: init.method ?? "GET",
        path,
        ...(init.body ? { body: JSON.parse(String(init.body)) } : {}),
      });
      if (path === "/api/alerts/notified") return new Response(null, { status: 204 });
      return json(answer, opts.status ?? 200);
    }) as unknown as typeof fetch,
    ...(opts.privacyOn === undefined ? {} : { privacyOn: async () => opts.privacyOn as boolean }),
    permissionGranted: async () => opts.granted ?? true,
    ensureChannel: channel,
    schedule: async (n) => {
      if (opts.schedule) await opts.schedule();
      scheduled.push(n);
    },
  };
  return { deps, calls, scheduled, channel };
}

const confirmations = (calls: Call[]) => calls.filter((c) => c.path === "/api/alerts/notified");

describe("checkAlertNotifications", () => {
  it("con permiso y 2 avisos, una notificación agrupada y un notified con los 2 ids", async () => {
    const t = setup({ alerts: [avisoRetraso, avisoNomina], week: null });
    await checkAlertNotifications(settings, t.deps);
    expect(t.scheduled).toHaveLength(1);
    expect(t.scheduled[0]?.title).toBe("2 avisos nuevos");
    expect(t.scheduled[0]?.data).toEqual({ to: "home", focus: "alerts" });
    expect(confirmations(t.calls)).toEqual([
      { method: "POST", path: "/api/alerts/notified", body: { alertIds: [11, 12] } },
    ]);
    expect(t.channel).toHaveBeenCalled();
  });

  it("con aviso y resumen, dos notificaciones y un notified con ambos", async () => {
    const t = setup({ alerts: [avisoRetraso], week: semanaInventada });
    await checkAlertNotifications(settings, t.deps);
    expect(t.scheduled).toHaveLength(2);
    expect(confirmations(t.calls)).toEqual([
      {
        method: "POST",
        path: "/api/alerts/notified",
        body: { alertIds: [11], weekStart: "2026-11-02" },
      },
    ]);
  });

  it("solo el resumen: una notificación y notified sin avisos", async () => {
    const t = setup({ alerts: null, week: semanaInventada });
    await checkAlertNotifications(settings, t.deps);
    expect(t.scheduled).toHaveLength(1);
    expect(confirmations(t.calls)[0]?.body).toEqual({ alertIds: [], weekStart: "2026-11-02" });
  });

  it("sin permiso, ninguna notificación y ningún notified (se reintenta otro día)", async () => {
    const t = setup({ alerts: [avisoRetraso], week: null }, { granted: false });
    await checkAlertNotifications(settings, t.deps);
    expect(t.scheduled).toEqual([]);
    expect(confirmations(t.calls)).toEqual([]);
  });

  it("el servidor responde 500: nada y no lanza", async () => {
    const t = setup({ error: "roto" }, { status: 500 });
    await expect(checkAlertNotifications(settings, t.deps)).resolves.toBeUndefined();
    expect(t.scheduled).toEqual([]);
    expect(confirmations(t.calls)).toEqual([]);
  });

  it("el servidor está caído: nada y no lanza", async () => {
    const t = setup(null, { throwFetch: true });
    await expect(checkAlertNotifications(settings, t.deps)).resolves.toBeUndefined();
    expect(t.scheduled).toEqual([]);
  });

  it("alerts: null y sin resumen, nada", async () => {
    const t = setup({ alerts: null, week: null });
    await checkAlertNotifications(settings, t.deps);
    expect(t.scheduled).toEqual([]);
    expect(confirmations(t.calls)).toEqual([]);
  });

  it("si falla scheduleNotificationAsync, no confirma y no lanza", async () => {
    const t = setup(
      { alerts: [avisoRetraso], week: null },
      { schedule: async () => Promise.reject(new Error("falla")) },
    );
    await expect(checkAlertNotifications(settings, t.deps)).resolves.toBeUndefined();
    expect(confirmations(t.calls)).toEqual([]);
  });

  it("si solo falla la del resumen, confirma los avisos que sí salieron", async () => {
    let n = 0;
    const t = setup(
      { alerts: [avisoRetraso], week: semanaInventada },
      { schedule: async () => (++n === 2 ? Promise.reject(new Error("falla")) : undefined) },
    );
    await checkAlertNotifications(settings, t.deps);
    expect(confirmations(t.calls)[0]?.body).toEqual({ alertIds: [11] });
  });

  it("sin nada que notificar no toca ni el canal", async () => {
    const t = setup({ alerts: null, week: null });
    await checkAlertNotifications(settings, t.deps);
    expect(t.channel).not.toHaveBeenCalled();
  });

  it("sin dirección o sin token no llama a nada", async () => {
    const t = setup({ alerts: [avisoRetraso], week: null });
    await checkAlertNotifications({ serverUrl: "", token: "" }, t.deps);
    expect(t.calls).toEqual([]);
  });
});

describe("opensAlertsCard", () => {
  it("reconoce el `data` de la notificación de avisos y nada más", () => {
    expect(opensAlertsCard({ to: "home", focus: "alerts" })).toBe(true);
    expect(opensAlertsCard({ to: "home" })).toBe(false);
    expect(opensAlertsCard({ to: "bank", focus: "alerts" })).toBe(false);
    expect(opensAlertsCard(null)).toBe(false);
    expect(opensAlertsCard("home")).toBe(false);
    expect(opensAlertsCard(undefined)).toBe(false);
  });
});

describe("modo privado (010, H2)", () => {
  it("con el modo guardado, ni el título ni el cuerpo llevan importes (avisos y resumen)", async () => {
    const t = setup(
      { alerts: [avisoRetraso, avisoNomina], week: semanaInventada },
      { privacyOn: true },
    );
    await checkAlertNotifications(settings, t.deps);
    expect(t.scheduled).toHaveLength(2);
    for (const n of t.scheduled) {
      expect(`${n.title} ${n.body}`).not.toMatch(/\d\s?€|\d,\d{2}/);
    }
    expect(t.scheduled.map((n) => n.body).join(" ")).toContain("•••• €");
  });

  it("sin el modo, los importes salen como siempre", async () => {
    const t = setup({ alerts: [avisoRetraso, avisoNomina], week: semanaInventada });
    await checkAlertNotifications(settings, t.deps);
    expect(t.scheduled.map((n) => n.body).join(" ")).toMatch(/\d,\d{2}/);
  });
});

describe("el interruptor del modo privado vuelve a su valor (011, H9)", () => {
  const conAviso = { alerts: [avisoRetraso], week: null };

  it.each([false, true])("si privacyOn lanza, queda como estaba (%s)", async (inicial) => {
    setAmountsHidden(inicial);
    const t = setup(conAviso);
    t.deps.privacyOn = async () => {
      throw new Error("sin lectura");
    };
    await checkAlertNotifications(settings, t.deps);
    expect(amountsHidden()).toBe(inicial);
    expect(t.scheduled).toHaveLength(0);
    setAmountsHidden(false);
  });

  it.each([false, true])("si el texto lanza, queda como estaba (%s)", async (inicial) => {
    setAmountsHidden(inicial);
    // La composición del texto lanza con el modo ya cambiado.
    vi.mocked(notificationText).mockImplementationOnce(() => {
      throw new Error("texto roto");
    });
    const t = setup(conAviso, { privacyOn: !inicial });
    await checkAlertNotifications(settings, t.deps);
    expect(amountsHidden()).toBe(inicial);
    expect(t.scheduled).toHaveLength(0);
    setAmountsHidden(false);
  });
});
