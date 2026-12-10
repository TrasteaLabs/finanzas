import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultTemplates,
  NotificationTemplate,
  parseNotification,
  parseRecorderExport,
  type RecorderNotification,
} from "./index";

const FIXTURE = join(
  import.meta.dirname,
  "../../../../fixtures/inventados/notificaciones/notificaciones.json",
);
const samples = parseRecorderExport(readFileSync(FIXTURE, "utf8"));

const WALLET = "com.google.android.apps.walletnfcrel";
const BBVA = "com.bbva.bbvacontigo";

function make(overrides: {
  package?: string;
  title?: string | null;
  text?: string | null;
  channelId?: string;
  otpDetected?: boolean;
  groupSummary?: boolean;
  postedAt?: number;
}): RecorderNotification {
  const pkg = overrides.package ?? WALLET;
  return parseRecorderExport({
    format: "finanzas-grabadora",
    version: 1,
    notifications: [
      {
        id: 1,
        package: pkg,
        postedAt: overrides.postedAt ?? 1793627091143,
        postedAtIso: "2026-11-02T14:44:51.143+01:00",
        otpDetected: overrides.otpDetected ?? false,
        title: overrides.title === undefined ? "Comercio" : overrides.title,
        text: overrides.text === undefined ? "1,00 € con Tarjeta ••1234" : overrides.text,
        bigText: null,
        subText: null,
        extras: {
          channelId:
            overrides.channelId ??
            (pkg === WALLET ? "tapandpay.transactions.low" : `${BBVA}.notification.general`),
          groupSummary: overrides.groupSummary ?? false,
        },
      },
    ],
  })[0] as RecorderNotification;
}

const wallet = (text: string, title: string | null = "Comercio") => make({ title, text });
const bbvaPago = (text: string) => make({ package: BBVA, title: "Pago aceptado ✅", text });
const bbvaBizum = (text: string) => make({ package: BBVA, title: "Pago Bizum 💶 📲", text });

function parsed(n: RecorderNotification) {
  const r = parseNotification(n);
  if (!r.ok) throw new Error(`rechazada: ${r.reason}`);
  return r.parsed;
}
function reason(n: RecorderNotification) {
  const r = parseNotification(n);
  return r.ok ? "OK" : r.reason;
}

describe("las 8 muestras inventadas", () => {
  const results = samples.map((n) => parseNotification(n));

  it("dan 2 gastos de Wallet, 1 de BBVA, 1 ingreso de Bizum y 4 descartadas", () => {
    expect(samples).toHaveLength(8);
    const ok = results.flatMap((r) => (r.ok ? [r.parsed] : []));
    expect(ok.map((p) => [p.templateId, p.kind])).toEqual([
      ["bbva-pago-aceptado", "EXPENSE"],
      ["wallet-pago", "EXPENSE"],
      ["bbva-bizum-recibido", "INCOME"],
      ["wallet-pago", "EXPENSE"],
    ]);
    const rejected = results.flatMap((r) => (r.ok ? [] : [r.reason]));
    expect(rejected.sort()).toEqual([
      "HIDDEN_CONTENT",
      "HIDDEN_CONTENT",
      "NOT_A_TRANSACTION",
      "NOT_A_TRANSACTION",
    ]);
  });

  it("saca importe con signo, comercio, tarjeta y fecha", () => {
    const ok = results.flatMap((r) => (r.ok ? [r.parsed] : []));
    const [bbva, wallet1, bizum, wallet2] = ok;
    expect(bbva).toMatchObject({ amountCents: -1860, merchant: "TIENDA EJEMPLO" });
    expect(wallet1).toMatchObject({
      amountCents: -1240,
      merchant: "Librería Central",
      card: { alias: "Tarjeta BBVA" },
      occurredAt: "2026-11-02T16:20:12.630Z",
    });
    expect(wallet1?.card?.last4).toMatch(/^\d{4}$/);
    expect(bizum).toMatchObject({ amountCents: 3500, kind: "INCOME" });
    expect(bizum?.counterparty).toMatch(/\S/);
    expect(bizum?.concept).toMatch(/\S/);
    expect(wallet2).toMatchObject({ amountCents: -320, merchant: "Cafetería Plaza" });
  });

  it("distingue el aviso comercial y el resumen de grupo", () => {
    const rejected = samples.flatMap((n, i) => {
      const r = results[i];
      return r && !r.ok && r.reason === "NOT_A_TRANSACTION" ? [n] : [];
    });
    expect(rejected.map((n) => n.extras.channelId?.endsWith(".marketing") ?? false)).toEqual([
      true,
      false,
    ]);
    expect(rejected[1]?.extras.groupSummary).toBe(true);
  });

  it("es determinista", () => {
    expect(samples.map((n) => parseNotification(n))).toEqual(results);
  });
});

describe("importes", () => {
  it("miles, sin decimales, un decimal y espacios repetidos antes de EUR", () => {
    expect(parsed(wallet("1.234,56 € con Visa ••1234")).amountCents).toBe(-123456);
    expect(parsed(wallet("12 € con Visa ••1234")).amountCents).toBe(-1200);
    expect(parsed(wallet("12,3 € con Visa ••1234")).amountCents).toBe(-1230);
    expect(parsed(bbvaPago("Aceptado el pago de 12,34 EUR en TIENDA")).amountCents).toBe(-1234);
    expect(parsed(bbvaPago("Aceptado el pago de 12,34   EUR en TIENDA")).amountCents).toBe(-1234);
    expect(parsed(bbvaPago("Aceptado el pago de 1.234,56  EUR en TIENDA")).amountCents).toBe(
      -123456,
    );
  });

  it("importe 0,00, mal formado o sin importe es UNKNOWN_FORMAT", () => {
    expect(reason(wallet("0,00 € con Visa ••1234"))).toBe("UNKNOWN_FORMAT");
    expect(reason(bbvaPago("Aceptado el pago de 0,00 EUR en TIENDA"))).toBe("UNKNOWN_FORMAT");
    expect(reason(wallet("12,345 € con Visa ••1234"))).toBe("UNKNOWN_FORMAT");
    expect(reason(wallet("1.23 € con Visa ••1234"))).toBe("UNKNOWN_FORMAT");
    expect(reason(bbvaPago("Aceptado el pago en TIENDA"))).toBe("UNKNOWN_FORMAT");
  });
});

describe("comercios y nombres", () => {
  it("conserva tildes, signos y emojis del comercio", () => {
    expect(parsed(wallet("5,00 € con Visa ••1234", "Café & Té «Ñandú» 🍕")).merchant).toBe(
      "Café & Té «Ñandú» 🍕",
    );
    expect(
      parsed(bbvaPago("Aceptado el pago de 5,00  EUR en BAR O'NEILL 24H con Bizum")).merchant,
    ).toBe("BAR O'NEILL 24H");
  });

  it("un título de Wallet vacío o nulo da gasto sin comercio", () => {
    for (const title of ["", "   ", null]) {
      const p = parsed(wallet("5,00 € con Visa ••1234", title));
      expect(p.kind).toBe("EXPENSE");
      expect(p.merchant).toBeUndefined();
    }
  });

  it("nombre con puntos y abreviaturas en el Bizum", () => {
    const p = parsed(
      bbvaBizum("Has recibido un BIZUM de 1.000,00 EUR de NOMBRE A. B. por Cena de amigos."),
    );
    expect(p).toMatchObject({
      kind: "INCOME",
      amountCents: 100000,
      counterparty: "NOMBRE A. B.",
      concept: "Cena de amigos",
    });
  });

  it("alias de la tarjeta y últimos 4 dígitos", () => {
    expect(parsed(wallet("5,00 € con Mi tarjeta Oro ••0042")).card).toEqual({
      alias: "Mi tarjeta Oro",
      last4: "0042",
    });
  });
});

describe("descartes", () => {
  it("OTP: se descarta sin mirar el texto, aunque venga relleno", () => {
    const n = make({ otpDetected: true, text: "5,00 € con Visa ••1234" });
    const r = parseNotification(n);
    expect(r).toEqual({ ok: false, reason: "OTP" });
    expect(JSON.stringify(r)).not.toContain("5,00");
  });

  it("canal marketing, resumen de grupo y notificación vacía", () => {
    expect(reason(make({ package: BBVA, channelId: `${BBVA}.notification.marketing` }))).toBe(
      "NOT_A_TRANSACTION",
    );
    expect(reason(make({ package: BBVA, groupSummary: true }))).toBe("NOT_A_TRANSACTION");
    expect(reason(make({ title: null, text: null }))).toBe("NOT_A_TRANSACTION");
    expect(reason(make({ title: " ", text: "" }))).toBe("NOT_A_TRANSACTION");
  });

  it("contenido oculto", () => {
    expect(
      reason(
        make({
          package: BBVA,
          title: "BBVA España",
          text: "Contenido sensible de la notificación oculto",
        }),
      ),
    ).toBe("HIDDEN_CONTENT");
  });

  it("otro verbo o app distinta no es una plantilla", () => {
    expect(reason(bbvaPago("Rechazado el pago de 5,00  EUR en TIENDA"))).toBe("UNKNOWN_FORMAT");
    expect(reason(bbvaBizum("Has enviado un BIZUM de 5,00 EUR a NOMBRE por cena."))).toBe(
      "UNKNOWN_FORMAT",
    );
    expect(reason(make({ package: "com.otra.app", text: "5,00 € con Visa ••1234" }))).toBe(
      "UNKNOWN_FORMAT",
    );
    expect(
      reason(
        make({ package: BBVA, title: "Otro título", text: "Aceptado el pago de 5,00 EUR en X" }),
      ),
    ).toBe("UNKNOWN_FORMAT");
    expect(reason(make({ channelId: "otro.canal", text: "5,00 € con Visa ••1234" }))).toBe(
      "UNKNOWN_FORMAT",
    );
  });

  it("usa bigText si no hay text", () => {
    const n = { ...wallet("x"), text: null, bigText: "5,00 € con Visa ••1234" };
    expect(parsed(n).amountCents).toBe(-500);
  });
});

describe("plantillas inyectadas", () => {
  const custom = NotificationTemplate.parse({
    id: "banco-x-cobro",
    packageName: "com.banco.x",
    textPattern: "^Cobro de (?<amount>[\\d.,]+) euros en (?<shop>.+)$",
    kind: "EXPENSE",
    fields: { amount: "text.amount", merchant: "text.shop" },
  });

  it("se pueden pasar otras y las de serie dejan de aplicar", () => {
    const n = make({
      package: "com.banco.x",
      title: "Aviso",
      text: "Cobro de 3,50 euros en Kiosco",
    });
    expect(parseNotification(n, [custom])).toMatchObject({
      ok: true,
      parsed: { templateId: "banco-x-cobro", amountCents: -350, merchant: "Kiosco" },
    });
    expect(parseNotification(n)).toEqual({ ok: false, reason: "UNKNOWN_FORMAT" });
    expect(parseNotification(wallet("5,00 € con Visa ••1234"), [custom])).toEqual({
      ok: false,
      reason: "UNKNOWN_FORMAT",
    });
  });

  it("un ingreso sale con signo positivo y la primera plantilla que casa gana", () => {
    const income = NotificationTemplate.parse({
      ...custom,
      id: "banco-x-abono",
      textPattern: "^Cobro de (?<amount>[\\d.,]+) euros en (?<shop>.+)$",
      kind: "INCOME",
    });
    const n = make({
      package: "com.banco.x",
      title: "Aviso",
      text: "Cobro de 3,50 euros en Kiosco",
    });
    expect(parseNotification(n, [income, custom])).toMatchObject({
      parsed: { templateId: "banco-x-abono", amountCents: 350 },
    });
  });

  it("las plantillas de serie son válidas y con ids únicos", () => {
    const ids = defaultTemplates.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(["wallet-pago", "bbva-pago-aceptado", "bbva-bizum-recibido"]);
  });
});

describe("parseRecorderExport", () => {
  const base = { format: "finanzas-grabadora", version: 1, notifications: [] };

  it("acepta texto JSON o un objeto y devuelve la lista tipada", () => {
    expect(parseRecorderExport(JSON.stringify(base))).toEqual([]);
    expect(parseRecorderExport(base)).toEqual([]);
    expect(samples[0]?.package).toBe(BBVA);
  });

  it("rechaza un postedAt fuera del rango de fechas", () => {
    const n = { ...JSON.parse(readFileSync(FIXTURE, "utf8")).notifications[0], postedAt: 9e15 };
    expect(() => parseRecorderExport({ ...base, notifications: [n] })).toThrow(/postedAt/);
  });

  it("errores claros: JSON roto, otro formato, otra versión, lista inválida", () => {
    expect(() => parseRecorderExport("{no")).toThrow(/JSON válido/);
    expect(() => parseRecorderExport(null)).toThrow(/no es un fichero de la grabadora/i);
    expect(() => parseRecorderExport({ ...base, format: "otra-cosa" })).toThrow(
      /no es un fichero de la grabadora/i,
    );
    expect(() => parseRecorderExport({ ...base, version: 2 })).toThrow(/Versión 2/);
    expect(() => parseRecorderExport({ ...base, notifications: "x" })).toThrow(
      /Lista de notificaciones inválida/,
    );
    expect(() => parseRecorderExport({ ...base, notifications: [{ id: 1 }] })).toThrow(
      /Lista de notificaciones inválida/,
    );
  });
});
