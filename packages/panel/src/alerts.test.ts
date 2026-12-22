import { describe, expect, it } from "vitest";
import type { AlertFactsText, AlertViewText, WeekFactsText } from "./alerts";
import * as real from "./alerts";
import { NNBSP } from "./format";
import { MASKED_AMOUNT, setAmountsHidden } from "./privacy";

const { ALERT_TEXTS } = real;
// Los importes llevan espacio fino antes del €: aquí se comparan con espacio normal.
const norm = <T>(v: T): T => JSON.parse(JSON.stringify(v).replaceAll(NNBSP, " "));
const alertTarget = (v: Parameters<typeof real.alertTarget>[0]) => norm(real.alertTarget(v));
const alertText = (v: AlertViewText) => norm(real.alertText(v));
const notificationText = (v: readonly AlertViewText[]) => norm(real.notificationText(v));
const weekLines = (w: WeekFactsText) => norm(real.weekLines(w));
const weekNotificationText = (w: WeekFactsText) => norm(real.weekNotificationText(w));
const { homeLabel, levelWord, nothingToSee, seeAll } = real;

const view = (facts: AlertFactsText, over: Partial<AlertViewText> = {}): AlertViewText => ({
  level: "IMPORTANT",
  state: "OPEN",
  createdOn: "2026-11-10",
  facts,
  ...over,
});

const PACE: AlertFactsText = {
  type: "PACE",
  month: "2026-11",
  pct: 31,
  currentCents: 128_450,
  baselineCents: 98_000,
  topCategory: { name: "Comida" },
};
const LATE: AlertFactsText = {
  type: "BILL_LATE",
  billName: "Seguro",
  dueOn: "2026-11-05",
  expectedCents: 4_290,
};
const UP: AlertFactsText = {
  type: "BILL_UP",
  billName: "Teléfono",
  fromCents: 3_990,
  toCents: 4_290,
  pct: 8,
  chargeOn: "2026-11-03",
};
const SHORT: AlertFactsText = {
  type: "PAYDAY_SHORT",
  paydayOn: "2026-11-30",
  balanceCents: 100_000,
  pendingCents: 121_430,
  shortCents: 21_430,
};
const RATE_NEG: AlertFactsText = {
  type: "SAVINGS_RATE",
  from: "2026-08",
  to: "2026-10",
  ratePct: -4,
  previousPct: 18,
  reason: "NEGATIVE",
};
const RATE_CHANGE: AlertFactsText = { ...RATE_NEG, ratePct: 6, reason: "CHANGE" };
const IDLE: AlertFactsText = {
  type: "IDLE_MONEY",
  accountName: "Cuenta ahorro",
  days: 60,
  thresholdCents: 500_000,
};
const NET: AlertFactsText = { type: "MILESTONE", kind: "NET", levelCents: 10_000_000 };
const LOAN: AlertFactsText = {
  type: "MILESTONE",
  kind: "LOAN",
  loanId: "l1",
  loanName: "Hipoteca",
  pct: 50,
};
const LOAN_DONE: AlertFactsText = { ...LOAN, pct: 100 };

describe("alertText (H10, H16)", () => {
  it("escribe una frase con cifra para cada tipo, con importes con signo y €", () => {
    expect(alertText(view(PACE)).title).toBe("Vas un 31 % por encima de tu gasto habitual");
    expect(alertText(view(PACE)).detail).toBe(
      "Llevas 1.284,50 € este mes, sin préstamos ni lo que falta por clasificar; a estas alturas solías llevar 980,00 €. Sobre todo en Comida.",
    );
    expect(alertText(view({ ...PACE, topCategory: null } as AlertFactsText)).detail).not.toContain(
      "Sobre todo",
    );
    expect(alertText(view(LATE)).title).toBe("El recibo de Seguro no ha llegado");
    expect(alertText(view(LATE)).detail).toBe("Se esperaba el 5 nov (42,90 €).");
    expect(alertText(view(UP)).title).toBe("Teléfono ha subido de 39,90 € a 42,90 € (+8 %)");
    expect(alertText(view(SHORT)).title).toBe("Te faltan 214,30 € hasta la nómina");
    expect(alertText(view(SHORT)).detail).toContain("nómina del 30 nov");
    expect(alertText(view(RATE_NEG, { level: "INFO" })).title).toBe(
      "Estás gastando más de lo que ingresas",
    );
    expect(alertText(view(RATE_NEG)).detail).toBe(
      "De agosto a octubre tu tasa de ahorro ha sido del −4 %.",
    );
    expect(alertText(view(RATE_CHANGE)).title).toBe("Tu tasa de ahorro ha pasado del 18 % al 6 %");
    expect(alertText(view(IDLE)).title).toBe("En Cuenta ahorro llevas 60 días con más de 5.000 €");
    expect(alertText(view(NET)).title).toBe("Tu patrimonio neto ha superado 100.000 €");
    expect(alertText(view(LOAN)).title).toBe("Has pagado el 50 % de Hipoteca");
    expect(alertText(view(LOAN_DONE)).title).toBe("Has terminado de pagar Hipoteca");
  });

  it("el nivel se dice con palabra; un aviso cerrado es «Resuelto»", () => {
    expect(alertText(view(LATE)).level).toBe("Importante");
    expect(alertText(view(IDLE, { level: "INFO" })).level).toBe("Informativo");
    expect(levelWord({ level: "IMPORTANT", state: "RESOLVED" })).toBe("Resuelto");
    expect(levelWord({ level: "INFO", state: "DISMISSED" })).toBe("Resuelto");
  });

  it("la etiqueta lleva nivel, tipo, frase, detalle, fecha y adónde lleva", () => {
    expect(alertText(view(LATE)).label).toBe(
      "Importante, Recibo: El recibo de Seguro no ha llegado. Se esperaba el 5 nov (42,90 €). 10 nov. Ver el recibo.",
    );
    expect(alertText(view(NET, { level: "INFO" })).label).toContain("Informativo, Hito:");
    expect(alertText(view(LATE, { state: "RESOLVED" })).label.startsWith("Resuelto, Recibo:")).toBe(
      true,
    );
  });

  it("el tipo tiene nombre en cada caso", () => {
    const names = [PACE, LATE, UP, SHORT, RATE_NEG, IDLE, NET].map(
      (f) => alertText(view(f)).typeName,
    );
    expect(names).toEqual([
      "Ritmo de gasto",
      "Recibo",
      "Recibo",
      "Nómina",
      "Ahorro",
      "Dinero parado",
      "Hito",
    ]);
  });
});

describe("alertTarget", () => {
  it("el ritmo con el mes de nómina lleva el periodo; sin él, solo el mes (010)", () => {
    expect(alertTarget(view(PACE))).not.toHaveProperty("from");
    expect(alertTarget(view({ ...PACE, from: "2026-10-30", to: "2026-11-29" }))).toMatchObject({
      route: "movimientos",
      month: "2026-11",
      from: "2026-10-30",
      to: "2026-11-29",
    });
  });

  it("el aviso de un recibo dice qué recibo es (023)", () => {
    for (const facts of [LATE, UP]) {
      expect(alertTarget(view({ ...facts, billId: "b1" } as AlertFactsText))).toMatchObject({
        route: "recibos",
        billId: "b1",
      });
      expect(alertTarget(view(facts))).not.toHaveProperty("billId");
    }
  });

  it("cada tipo lleva a su pantalla", () => {
    expect(alertTarget(view(LATE))).toMatchObject({ route: "recibos" });
    expect(alertTarget(view(UP))).toMatchObject({ route: "recibos" });
    expect(alertTarget(view(SHORT))).toEqual({ route: "recibos", label: "Ver el desglose" });
    expect(alertTarget(view(PACE))).toMatchObject({ route: "movimientos", month: "2026-11" });
    expect(alertTarget(view(RATE_NEG))).toMatchObject({ route: "movimientos", month: "2026-10" });
    expect(alertTarget(view(IDLE))).toMatchObject({ route: "cuentas" });
    expect(alertTarget(view(NET))).toEqual({ route: "patrimonio", label: "Ver Patrimonio" });
    expect(alertTarget(view(LOAN))).toEqual({
      route: "patrimonio",
      loanId: "l1",
      label: "Ver el préstamo",
    });
  });
});

describe("notificationText (H11)", () => {
  it("con un solo aviso, su frase y su detalle", () => {
    expect(notificationText([view(LATE)])).toEqual({
      title: "El recibo de Seguro no ha llegado",
      body: "Se esperaba el 5 nov (42,90 €).",
    });
  });

  it("con varios, «N avisos nuevos» con las frases", () => {
    const n = notificationText([view(LATE), view(UP), view(SHORT)]);
    expect(n.title).toBe("3 avisos nuevos");
    expect(n.body).toBe(
      "El recibo de Seguro no ha llegado · Teléfono ha subido de 39,90 € a 42,90 € (+8 %) · Te faltan 214,30 € hasta la nómina",
    );
  });
});

describe("weekLines (H13)", () => {
  const week: WeekFactsText = {
    weekStart: "2026-11-16",
    weekEnd: "2026-11-22",
    spentCents: 21_460,
    avg4Cents: 19_160,
    billsPaid: { count: 3, cents: 12_000 },
    billsComing: { count: 4, cents: 120_930 },
    alertsCreated: 2,
    alertsOpen: 1,
    netChangeCents: 150_000,
    good: [
      { kind: "BELOW_PACE", pct: 5 },
      { kind: "BILL_DOWN", billName: "Móvil", fromCents: 2_000, toCents: 1_500 },
    ],
  };

  it("da entre 4 y 6 líneas con todo", () => {
    const lines = weekLines(week);
    expect(lines).toEqual([
      "Gastaste 214,60 € del 16 nov al 22 nov, sin préstamos ni lo que falta por clasificar, un 12 % más que la media de las 4 anteriores.",
      "Se cobraron 3 recibos y cuotas por 120,00 €.",
      "Esta semana vienen 4 recibos por 1.209,30 €.",
      "Salieron 2 avisos y 1 sigue abierto.",
      "Tu patrimonio neto sube 1.500,00 €.",
      "Buenas noticias: vas un 5 % por debajo de tu gasto habitual; Móvil baja de 20,00 € a 15,00 €.",
    ]);
  });

  it("sin cambio de neto ni buenas noticias son 4 líneas", () => {
    const lines = weekLines({ ...week, netChangeCents: null, good: [] });
    expect(lines).toHaveLength(4);
  });

  it("singulares, ceros y gasto igual o menor que la media", () => {
    const lines = weekLines({
      ...week,
      avg4Cents: 21_460,
      billsPaid: { count: 1, cents: 3_000 },
      billsComing: { count: 1, cents: 4_000 },
      alertsCreated: 1,
      alertsOpen: 0,
      netChangeCents: -2_000,
      good: [],
    });
    expect(lines[0]).toContain(", como la media de las 4 semanas anteriores");
    expect(lines[1]).toBe("Se cobró 1 recibo o cuota por 30,00 €.");
    expect(lines[2]).toBe("Esta semana viene 1 recibo por 40,00 €.");
    expect(lines[3]).toBe("Salió 1 aviso y ninguno sigue abierto.");
    expect(lines[4]).toBe("Tu patrimonio neto baja 20,00 €.");
    expect(weekLines({ ...week, alertsCreated: 4, alertsOpen: 3 })[3]).toBe(
      "Salieron 4 avisos y 3 siguen abiertos.",
    );
    const menos = weekLines({ ...week, avg4Cents: 30_000 })[0];
    expect(menos).toContain("un 28 % menos");
  });

  it("sin nada: ceros, sin media y patrimonio igual", () => {
    const lines = weekLines({
      ...week,
      avg4Cents: null,
      billsPaid: { count: 0, cents: 0 },
      billsComing: { count: 0, cents: 0 },
      alertsCreated: 0,
      alertsOpen: 0,
      netChangeCents: 0,
      good: [],
    });
    expect(lines).toEqual([
      "Gastaste 214,60 € del 16 nov al 22 nov, sin préstamos ni lo que falta por clasificar.",
      "No se cobró ningún recibo ni cuota.",
      "Esta semana no viene ningún recibo.",
      "No salió ningún aviso.",
      "Tu patrimonio neto se queda igual.",
    ]);
    expect(weekLines({ ...week, avg4Cents: 0 })[0]).toBe(lines[0]);
  });

  it("la notificación del lunes", () => {
    expect(weekNotificationText(week)).toEqual({
      title: "Tu semana: 214,60 € gastados",
      body: "Toca para leer el resumen.",
    });
  });
});

describe("textos sueltos", () => {
  it("seeAll, nothingToSee, homeLabel", () => {
    expect(seeAll(7)).toBe("Ver todos (7)");
    expect(nothingToSee("07:04")).toBe(
      "He revisado tus cuentas hoy a las 07:04 y no hay ningún aviso.",
    );
    expect(nothingToSee(null)).toBe("No hay ningún aviso.");
    expect(homeLabel("Inicio", 0)).toBe("Inicio");
    expect(homeLabel("Inicio", 1)).toBe("Inicio, 1 aviso importante");
    expect(homeLabel("Inicio", 4)).toBe("Inicio, 4 avisos importantes");
  });

  it("los nombres de ajustes cubren los nueve tipos y el resumen", () => {
    expect(Object.keys(ALERT_TEXTS.settingNames)).toHaveLength(10);
  });
});

describe("modo privado (010, H2)", () => {
  const week: WeekFactsText = {
    weekStart: "2026-11-16",
    weekEnd: "2026-11-22",
    spentCents: 21_460,
    avg4Cents: 19_160,
    billsPaid: { count: 3, cents: 12_000 },
    billsComing: { count: 4, cents: 120_930 },
    alertsCreated: 2,
    alertsOpen: 1,
    netChangeCents: 150_000,
    good: [{ kind: "BILL_DOWN", billName: "Móvil", fromCents: 2_000, toCents: 1_500 }],
  };
  const AMOUNT = /\d\s?€|\d,\d{2}/;
  const texts = (v: unknown) => JSON.stringify(v);

  it("los avisos salen sin importes y con la etiqueta «importe oculto»", () => {
    setAmountsHidden(true);
    for (const facts of [PACE, LATE, UP, SHORT, IDLE, NET]) {
      const t = real.alertText(view(facts));
      expect(`${t.title} ${t.detail}`).not.toMatch(AMOUNT);
      expect(t.label).not.toContain(MASKED_AMOUNT);
    }
    expect(real.alertText(view(LATE)).label).toContain("importe oculto");
    expect(real.alertText(view(LATE)).detail).toContain(MASKED_AMOUNT);
  });

  it("el resumen y las notificaciones salen sin importes", () => {
    setAmountsHidden(true);
    expect(texts(real.weekLines(week))).not.toMatch(AMOUNT);
    expect(texts(real.weekNotificationText(week))).not.toMatch(AMOUNT);
    expect(texts(real.notificationText([view(LATE), view(UP)]))).not.toMatch(AMOUNT);
  });
});

describe("los avisos del 010 (techo y cuenta común)", () => {
  const CAP90: AlertFactsText = {
    type: "SPEND_CAP",
    month: "2026-11",
    from: "2026-10-30",
    to: "2026-11-29",
    step: 90,
    spentCents: 90_000,
    capCents: 100_000,
    pct: 90,
  };
  const CAP100: AlertFactsText = { ...CAP90, step: 100, spentCents: 101_500, pct: 102 };
  const USED: AlertFactsText = {
    type: "GOALS_OVERUSED",
    accountName: "Común",
    savedCents: 50_000,
    usedCents: 10_000,
  };

  it("el techo al 90 % y al 100 % dicen cada uno lo suyo", () => {
    expect(alertText(view(CAP90)).title).toBe("Llevas el 90 % de tu techo de gasto");
    expect(alertText(view(CAP90)).detail).toBe(
      "900,00 € de 1.000,00 € en este periodo, sin préstamos ni lo que falta por clasificar.",
    );
    expect(alertText(view(CAP100)).detail).toBe(
      "Llevas el 102 % de tu techo del periodo, sin préstamos ni lo que falta por clasificar.",
    );
    expect(alertText(view(CAP100)).title).toBe(
      "Te has pasado del techo de gasto: 1.015,00 € de 1.000,00 €",
    );
  });

  it("la cuenta común usada dice cuánto y el tipo tiene nombre", () => {
    expect(alertText(view(USED, { level: "INFO" })).title).toBe(
      "Has usado 100,00 € de lo apartado en Común",
    );
    expect(alertText(view(USED)).typeName).toBe("Cuenta común");
    expect(alertText(view(CAP90)).typeName).toBe("Techo de gasto");
  });

  it("el techo lleva a los movimientos del periodo y la cuenta común, a las cuentas", () => {
    expect(alertTarget(view(CAP90))).toMatchObject({
      route: "movimientos",
      month: "2026-11",
      from: "2026-10-30",
      to: "2026-11-29",
    });
    expect(alertTarget(view(USED))).toMatchObject({ route: "cuentas" });
  });

  it("la notificación del techo usa su frase", () => {
    expect(notificationText([view(CAP90)]).title).toBe("Llevas el 90 % de tu techo de gasto");
  });
});
