import type { UncategorizedGroup } from "@finanzas/schema/api";
import { describe, expect, it } from "vitest";
import { createReviewClient } from "./client";
import { createReviewController, monthOptions } from "./controller";
import { categories, correction, emptyReview, entry, group, review, transfer } from "./fixtures";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Los fixtures son JSON "en bruto"; el cliente los valida igual que a una respuesta real.
const theGroup = group as unknown as UncategorizedGroup;

/** API falsa con una cola en memoria que se vacía al corregir. */
function setup(over: { respond?: (path: string) => Response | undefined } = {}) {
  const calls: string[] = [];
  let queue: unknown = review;
  let offline = false;
  const impl = (async (url: string) => {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`;
    calls.push(path);
    if (offline) throw new TypeError("sin red");
    const custom = over.respond?.(path);
    if (custom) return custom;
    if (u.pathname === "/api/review") return json(queue);
    if (u.pathname === "/api/categories") return json(categories);
    if (u.pathname.endsWith("/correct")) {
      queue = emptyReview;
      return json(correction);
    }
    return json({ entry: entry("e1", "x", -1) });
  }) as unknown as typeof fetch;
  const api = createReviewClient({ baseUrl: "https://srv.test", token: "t", fetch: impl });
  return {
    calls,
    controller: createReviewController(api),
    setOffline: (v: boolean) => {
      offline = v;
    },
  };
}

const actionCalls = (calls: string[]) =>
  calls.filter((c) => c !== "/api/review" && c !== "/api/categories");

describe("estado de la cola", () => {
  it("carga la cola y las categorías", async () => {
    const { controller, calls } = setup();
    expect(controller.getState().phase).toBe("LOADING");
    await controller.load();
    const s = controller.getState();
    expect(s.phase).toBe("READY");
    expect(s.review?.uncategorized).toHaveLength(1);
    expect(s.categories).toHaveLength(3);
    expect(s.busy).toBe(false);
    expect(calls).toEqual(["/api/review", "/api/categories"]);
  });

  it("volver a pedir no quita lo que se ve; si falla, dice por qué (023)", async () => {
    let cola: unknown = review;
    const { controller, setOffline } = setup({
      respond: (path) => (path === "/api/review" ? json(cola) : undefined),
    });
    await controller.load();
    const fases = new Set<string>();
    controller.subscribe(() => fases.add(controller.getState().phase));
    cola = emptyReview;
    await controller.reload();
    expect(controller.getState().review?.uncategorized).toHaveLength(0);
    setOffline(true);
    await controller.reload();
    expect(controller.getState()).toMatchObject({ phase: "READY", busy: false });
    expect(controller.getState().error).not.toBeNull();
    setOffline(false);
    await controller.reload();
    expect(controller.getState().error).toBeNull();
    expect([...fases]).toEqual(["READY"]);
  });

  it("lo que se decide mientras se vuelve a pedir no se pierde ni lo pisa lo que llega tarde (023)", async () => {
    const { controller, calls } = setup();
    await controller.load();
    const tarde = controller.reload();
    expect(controller.getState().busy).toBe(false);
    await controller.correct(theGroup, "super");
    await tarde;
    expect(actionCalls(calls)).toHaveLength(1);
    expect(controller.getState().review?.uncategorized).toHaveLength(0);
    // Durante la primera carga no se pide otra a la vez.
    const otro = setup();
    const primera = otro.controller.load();
    await otro.controller.reload();
    await primera;
    expect(otro.calls.filter((c) => c === "/api/review")).toHaveLength(1);
  });

  it("avisa a los suscritos y deja de avisar al darse de baja", async () => {
    const { controller } = setup();
    let n = 0;
    const off = controller.subscribe(() => n++);
    await controller.load();
    expect(n).toBeGreaterThan(0);
    off();
    const before = n;
    await controller.load();
    expect(n).toBe(before);
  });

  it("sin red: fase OFFLINE con el motivo, sin datos", async () => {
    const { controller, setOffline } = setup();
    setOffline(true);
    await controller.load();
    const s = controller.getState();
    expect(s.phase).toBe("OFFLINE");
    expect(s.error).toMatch(/Tailscale/);
    expect(s.review).toBeNull();
  });

  it("al volver la red, recargar vuelve a READY", async () => {
    const { controller, setOffline } = setup();
    setOffline(true);
    await controller.load();
    setOffline(false);
    await controller.load();
    expect(controller.getState().phase).toBe("READY");
    expect(controller.getState().error).toBeNull();
  });

  it("401 → UNAUTHORIZED; error del servidor al cargar → ERROR", async () => {
    const a = setup({ respond: () => json({ error: "no" }, 401) });
    await a.controller.load();
    expect(a.controller.getState().phase).toBe("UNAUTHORIZED");
    const b = setup({ respond: () => json({ error: "se rompió" }, 500) });
    await b.controller.load();
    expect(b.controller.getState()).toMatchObject({ phase: "ERROR", error: "se rompió" });
  });

  it("cambiar de mes vuelve a pedir la cola con ?month=", async () => {
    const { controller, calls } = setup();
    await controller.load();
    await controller.setMonth("2026-09");
    expect(calls).toContain("/api/review?month=2026-09");
    expect(controller.getState().month).toBe("2026-09");
    await controller.setMonth("2026-09");
    expect(calls.filter((c) => c.includes("month"))).toHaveLength(1);
    await controller.setMonth("");
    expect(calls.filter((c) => c === "/api/review")).toHaveLength(2);
  });

  it("solo enseña transferencias y parejas propuestas", async () => {
    const proposed = { ...transfer.transfer, id: "t2", status: "PROPOSED" };
    const done = { ...transfer.transfer, id: "t3", status: "REJECTED" };
    const { controller } = setup({
      respond: (p) =>
        p === "/api/review"
          ? json({
              ...emptyReview,
              transfers: [proposed, done],
              months: [{ month: "2026-10", count: 1 }],
            })
          : undefined,
    });
    await controller.load();
    expect(controller.getState().review?.transfers.map((t) => t.id)).toEqual(["t2"]);
  });

  it("si fallan las categorías, lo dice", async () => {
    const { controller } = setup({
      respond: (p) => (p === "/api/categories" ? json({ error: "caído" }, 500) : undefined),
    });
    await controller.load();
    expect(controller.getState().phase).toBe("READY");
    expect(controller.getState().error).toBe("No pude cargar las categorías: caído");
  });

  it("corregir un grupo llama a correct, recarga y cuenta lo hecho", async () => {
    const { controller, calls } = setup();
    await controller.load();
    await controller.correct(theGroup, "super");
    const s = controller.getState();
    expect(calls).toContain("/api/review/e1/correct");
    expect(s.message).toBe(
      "Hecho: «MERCADONA» → Supermercado. Regla creada; 1 movimientos más categorizados.",
    );
    expect(s.review?.uncategorized).toEqual([]);
    expect(s.busy).toBe(false);
  });

  it("lo corregido se puede deshacer una vez: vuelve a la cola y el aviso deja de ofrecerlo (023)", async () => {
    let deshecho = false;
    const { controller, calls } = setup({
      respond: (p) => {
        if (p.endsWith("/correct")) return json({ ...correction, undo: "u1" });
        if (p === "/api/undo/u1") {
          deshecho = true;
          return json({ ok: true });
        }
        return p === "/api/review" && deshecho ? json(review) : undefined;
      },
    });
    await controller.load();
    await controller.undo();
    expect(calls.some((c) => c.startsWith("/api/undo"))).toBe(false);
    await controller.correct(theGroup, "super");
    expect(controller.getState().undo).toBe("u1");
    await controller.undo();
    expect(controller.getState()).toMatchObject({
      message: "Deshecho: vuelve a «Por decidir».",
      undo: null,
    });
    expect(controller.getState().review?.uncategorized).toHaveLength(1);
    await controller.undo();
    expect(calls.filter((c) => c === "/api/undo/u1")).toHaveLength(1);
  });

  it("si ya no se puede deshacer, lo dice con la frase del servidor (023)", async () => {
    const { controller } = setup({
      respond: (p) => {
        if (p.endsWith("/correct")) return json({ ...correction, undo: "u1" });
        return p === "/api/undo/u1" ? json({ error: "Ya no se puede." }, 409) : undefined;
      },
    });
    await controller.load();
    await controller.correct(theGroup, "super");
    await controller.undo();
    expect(controller.getState()).toMatchObject({ error: "Ya no se puede.", undo: null });
    await controller.correct(theGroup, "super");
    controller.closeMessage();
    expect(controller.getState()).toMatchObject({ message: null, undo: null });
  });

  it("corregir sin regla lo dice", async () => {
    const { controller } = setup({
      respond: (p) => (p.endsWith("/correct") ? json({ ...correction, rule: null }) : undefined),
    });
    await controller.load();
    await controller.correct({ ...theGroup, merchant: "" }, "ocio");
    expect(controller.getState().message).toBe(
      "Hecho: ese movimiento → Ocio. No hay comercio con el que crear una regla.",
    );
  });

  it("un grupo sin movimientos no hace nada", async () => {
    const { controller, calls } = setup();
    await controller.load();
    const before = calls.length;
    await controller.correct({ ...theGroup, entries: [] }, "ocio");
    expect(calls).toHaveLength(before);
  });

  it("«dejar sin categoría» confirma cada movimiento del grupo", async () => {
    const { controller, calls } = setup();
    await controller.load();
    await controller.leaveUncategorized(theGroup);
    expect(actionCalls(calls)).toEqual(["/api/review/e1/confirm", "/api/review/e2/confirm"]);
    expect(controller.getState().message).toBe("Dejado sin categoría.");
  });

  it("si un movimiento del grupo falla, no sigue con los demás", async () => {
    const { controller, calls } = setup({
      respond: (p) =>
        p === "/api/review/e1/confirm" ? json({ error: "ya revisado" }, 409) : undefined,
    });
    await controller.load();
    await controller.leaveUncategorized(theGroup);
    expect(calls).not.toContain("/api/review/e2/confirm");
    expect(controller.getState().error).toBe("ya revisado");
  });

  it("un 409 enseña el error, recarga la cola y sigue en READY", async () => {
    const { controller, calls } = setup({
      respond: (p) =>
        p.endsWith("/confirm") ? json({ error: "Ya estaba revisado." }, 409) : undefined,
    });
    await controller.load();
    const before = calls.filter((c) => c === "/api/review").length;
    await controller.confirmEntry("e1");
    const s = controller.getState();
    expect(s.phase).toBe("READY");
    expect(s.error).toBe("Ya estaba revisado.");
    expect(s.message).toBeNull();
    expect(calls.filter((c) => c === "/api/review")).toHaveLength(before + 1);
  });

  it("si se cae la red durante una acción, pasa a OFFLINE y no recarga", async () => {
    const { controller, setOffline, calls } = setup();
    await controller.load();
    setOffline(true);
    const before = calls.length;
    await controller.ignoreEntry("e1");
    expect(controller.getState().phase).toBe("OFFLINE");
    expect(calls).toHaveLength(before + 1);
  });

  it("sin red no deja actuar", async () => {
    const { controller, setOffline, calls } = setup();
    setOffline(true);
    await controller.load();
    const before = calls.length;
    await controller.confirmEntry("e1");
    await controller.correct(theGroup, "super");
    expect(calls).toHaveLength(before);
  });

  it("no lanza una segunda acción mientras hay una en curso", async () => {
    const { controller, calls } = setup();
    await controller.load();
    await Promise.all([controller.confirmEntry("e1"), controller.ignoreEntry("e2")]);
    expect(actionCalls(calls)).toEqual(["/api/review/e1/confirm"]);
  });

  it("transferencias, parejas y notificaciones usan su ruta y su texto", async () => {
    const { controller, calls } = setup({
      respond: (p) => {
        if (p.includes("/transfers/")) return json(transfer);
        if (p.includes("/notifications/")) return json({ ok: true });
        return undefined;
      },
    });
    await controller.load();
    const texts: Array<string | null> = [];
    for (const run of [
      () => controller.confirmTransfer("t1"),
      () => controller.rejectTransfer("t1"),
      () => controller.confirmMatch("m1"),
      () => controller.rejectMatch("m1"),
      () => controller.ignoreNotification("n1"),
    ]) {
      await run();
      texts.push(controller.getState().message);
    }
    expect(texts).toEqual([
      "Transferencia confirmada.",
      "No es una transferencia.",
      "Es el mismo pago: fundido con el extracto.",
      "No es el mismo pago.",
      "Notificación ignorada.",
    ]);
    expect(actionCalls(calls)).toEqual([
      "/api/review/transfers/t1/confirm",
      "/api/review/transfers/t1/reject",
      "/api/review/matches/m1/confirm",
      "/api/review/matches/m1/reject",
      "/api/review/notifications/n1/ignore",
    ]);
  });
});

describe("ayudas", () => {
  it("monthOptions mantiene el mes elegido con (0) y ordena de más reciente a más antiguo", () => {
    const months = [
      { month: "2026-09", count: 1 },
      { month: "2026-10", count: 2 },
    ];
    expect(monthOptions(months, "")).toHaveLength(2);
    expect(monthOptions(months, "2026-10")).toHaveLength(2);
    expect(monthOptions(months, "2026-11")).toEqual([
      { month: "2026-11", count: 0 },
      { month: "2026-10", count: 2 },
      { month: "2026-09", count: 1 },
    ]);
  });
});

describe("020: traspasos exactos y devoluciones desde la cola", () => {
  it("confirma las exactas de una vez y dice cuántas confirmó el servidor", async () => {
    const { controller, calls } = setup({
      respond: (path) =>
        path === "/api/review/transfers/confirm-exact" ? json({ confirmed: 2 }) : undefined,
    });
    await controller.load();
    await controller.confirmExactTransfers();
    expect(actionCalls(calls)).toEqual(["/api/review/transfers/confirm-exact"]);
    expect(controller.getState().message).toBe(
      "Confirmadas las 2 transferencias que casaban exactas.",
    );
  });

  it("lee los gastos candidatos de un ingreso y lo ata a uno", async () => {
    const candidatos = { remainingCents: 900, candidates: [] };
    const { controller, calls } = setup({
      respond: (path) =>
        path.endsWith("/reimbursement-candidates")
          ? json(candidatos)
          : path === "/api/reimbursements"
            ? json({ id: "rb1", incomeEntryId: "e9", expenseEntryId: "e1", cents: 900 })
            : undefined,
    });
    await controller.load();
    const r = await controller.refundCandidates("e9");
    expect(r.ok && r.data).toEqual(candidatos);
    await controller.linkRefund("e9", "e1", "CENA INVENTADA");
    expect(actionCalls(calls)).toEqual([
      "/api/entries/e9/reimbursement-candidates",
      "/api/reimbursements",
    ]);
    expect(controller.getState().message).toMatch(/^Atado a «CENA INVENTADA»/);
  });
});
