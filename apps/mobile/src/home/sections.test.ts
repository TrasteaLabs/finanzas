import { alertTarget, homeView } from "@finanzas/panel";
import { describe, expect, it } from "vitest";
import {
  avisoHitoNeto,
  avisoHitoPrestamo,
  avisoNomina,
  avisoParado,
  avisoRetraso,
  avisoRitmo,
  panel,
} from "./fixtures";
import {
  alertDestination,
  CARD_ORDER,
  CARD_ORDER_SIN_GASTO,
  homeSections,
  movimientosCon,
  spendingDestination,
  targetOf,
} from "./sections";

const NOW = new Date("2026-11-07T08:00:00Z");
const kinds = (s: ReturnType<typeof homeSections>) =>
  s.map((x) => (x.kind === "card" ? `card:${x.card}` : x.kind));

describe("Inicio del móvil (encargo 013)", () => {
  it("sin el gasto del servidor, el orden del 013: cuentas y «cómo va el mes»", () => {
    expect(CARD_ORDER_SIN_GASTO).toEqual(["cuentas", "mes"]);
  });

  it("con el gasto (015): saldo, gasto del mes, gasto del año y las cuentas al final", () => {
    expect(CARD_ORDER).toEqual(["gasto", "ano", "cuentas"]);
    const view = homeView({ status: "ok", panel: panel() }, NOW);
    expect(kinds(homeSections(view, true))).toEqual([
      "head",
      "hero",
      "card:gasto",
      "card:ano",
      "card:cuentas",
    ]);
  });

  it("las fichas del gasto: Préstamos a «Debo», Suscripciones a su pestaña, el resto al mes", () => {
    // 022: las cuotas del mes, no la deuda.
    expect(spendingDestination("LOANS")).toEqual({ kind: "mes", categoria: "prestamos" });
    expect(spendingDestination("LOAN_BILLS")).toEqual({ kind: "tab", tab: "bills", ver: "LOANS" });
    expect(spendingDestination("SUBSCRIPTIONS")).toEqual({
      kind: "tab",
      tab: "bills",
      ver: "SUBSCRIPTIONS",
    });
    expect(spendingDestination("MONTH")).toEqual({ kind: "mes" });
  });

  it("listo y sin cola: cabecera, saldo, cuentas y mes", () => {
    const view = homeView({ status: "ok", panel: panel() }, NOW);
    expect(kinds(homeSections(view))).toEqual(["head", "hero", "card:cuentas", "card:mes"]);
  });

  it("con cola: ya no hay banner (la fila de revisión vive en la hoja de avisos)", () => {
    const view = homeView({ status: "ok", panel: panel({ reviewPendingCount: 3 }) }, NOW);
    expect(kinds(homeSections(view))).toEqual(["head", "hero", "card:cuentas", "card:mes"]);
  });
});

describe("estados de homeView() en la pantalla (H8)", () => {
  it("cargando: solo esqueletos", () => {
    expect(homeSections(homeView({ status: "loading" }, NOW))).toEqual([{ kind: "skeleton" }]);
  });

  it("vacío: la frase y «Importar un extracto» (a la web) y «Conectar el banco» (Ajustes)", () => {
    const view = homeView({ status: "ok", panel: panel({ recent: [] }) }, NOW);
    expect(homeSections(view)).toEqual([
      { kind: "head", monthTitle: "Noviembre", day: "sábado 7 nov" },
      {
        kind: "state",
        icon: "upload_file",
        alert: false,
        title: "Aún no tengo movimientos tuyos",
        text: "Importa un extracto o conecta el banco y lo coloco yo en su sitio.",
        cause: null,
        actions: [
          { label: "Importar un extracto", target: { kind: "web", path: "#/importar" } },
          { label: "Conectar el banco", target: { kind: "tab", tab: "settings", abrir: "bancos" } },
        ],
      },
    ]);
  });

  it("sin cuentas: la frase de que se empieza en la web y «Abrir la web»", () => {
    const view = homeView({ status: "ok", panel: panel({ accounts: [] }) }, NOW);
    expect(homeSections(view)).toEqual([
      { kind: "head", monthTitle: "Noviembre", day: "sábado 7 nov" },
      {
        kind: "state",
        icon: "upload_file",
        alert: false,
        title: "Aún no hay ninguna cuenta",
        text: "Se empieza en la web, desde el PC. Allí eliges cómo empezar y das de alta tus cuentas.",
        cause: null,
        actions: [{ label: "Abrir la web", target: { kind: "web", path: "#/" } }],
      },
    ]);
  });

  it("error: la causa y «Reintentar»", () => {
    const view = homeView({ status: "error", cause: "No llego al servidor." }, NOW);
    expect(homeSections(view)).toEqual([
      { kind: "head", monthTitle: "Noviembre", day: "sábado 7 nov" },
      {
        kind: "state",
        icon: "cloud_off",
        alert: true,
        title: "El servidor de casa no contesta",
        text: "Comprueba que Tailscale está conectado en este equipo (o en el móvil) y que el PC de casa está encendido.",
        cause: "No llego al servidor.",
        actions: [{ label: "Reintentar", target: { kind: "retry" } }],
      },
    ]);
  });

  it("día 1 sin gastos: las tarjetas siguen y el gasto lo dice con una frase", () => {
    const view = homeView(
      {
        status: "ok",
        panel: panel({
          today: "2026-11-01",
          incomeExpense: { incomeCents: 0, expenseCents: 0, previous: null },
          groups: [],
        }),
      },
      NOW,
    );
    expect(kinds(homeSections(view))).toContain("card:mes");
    expect(view.kind === "ready" && view.spend.empty).toBe("Aún no has gastado nada este mes.");
  });
});

describe("a dónde lleva cada enlace en el móvil", () => {
  it("«Por decidir» y Movimientos son una pestaña; el banco, Ajustes; lo demás, la web", () => {
    expect(targetOf("#/movimientos?decidir=1")).toEqual({
      kind: "tab",
      tab: "entries",
      decidir: true,
    });
    expect(targetOf("#/movimientos")).toEqual({ kind: "tab", tab: "entries" });
    expect(targetOf("#/movimientos?cuenta=bbva")).toEqual(movimientosCon({ accountId: "bbva" }));
    expect(targetOf("#/banco")).toEqual({ kind: "tab", tab: "settings", abrir: "bancos" });
    expect(targetOf("#/importar")).toEqual({ kind: "web", path: "#/importar" });
  });
});

describe("destino de cada aviso en el móvil (encargo 008, P4, H10)", () => {
  const dest = (a: Parameters<typeof alertTarget>[0]) => alertDestination(alertTarget(a));

  it("recibos y nómina llevan a la pestaña Recibos", () => {
    expect(dest(avisoRetraso)).toEqual({ kind: "tab", tab: "bills" });
    expect(dest(avisoNomina)).toEqual({ kind: "tab", tab: "bills" });
  });

  it("el hito del patrimonio, a Patrimonio; el de un préstamo, a su ficha", () => {
    expect(dest(avisoHitoNeto)).toEqual({ kind: "tab", tab: "worth" });
    expect(dest(avisoHitoPrestamo)).toEqual({ kind: "loan", loanId: "reforma" });
  });

  it("los de gasto, al detalle de su mes (023); las cuentas, en Patrimonio (013)", () => {
    expect(avisoRitmo.facts.type).toBe("PACE");
    expect(dest(avisoRitmo)).toEqual({
      kind: "mes",
      mes: "month" in avisoRitmo.facts && avisoRitmo.facts.month,
    });
    expect(alertDestination({ route: "movimientos", label: "" })).toEqual({
      kind: "tab",
      tab: "entries",
    });
    expect(dest(avisoParado)).toEqual({ kind: "tab", tab: "worth" });
  });
});
