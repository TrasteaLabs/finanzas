/**
 * Perfil del asistente (encargo 009, P2; H9, H10). Todo inventado. Lo que se vigila (H10): la parte
 * generada no lleva importes, IBAN, tramos largos de cifras ni conceptos de movimientos.
 */
import { Account } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openAlertsDb } from "../alerts/test-support";
import { type Db, openDb } from "../db/db";
import { FUND } from "../fund/config";
import { putRule } from "../fund/plan";
import { ensureFundAccount } from "../fund/setup";
import { saveAccount } from "../import/ledger";
import { changeRate, createLoan } from "../loans/create";
import { listLoanSummaries } from "../loans/detail";
import { addMovement, counter, loanInput } from "../loans/test-support";
import { putValuation } from "../worth/valuations";
import {
  assistantProfile,
  generatedProfile,
  getWritten,
  profileText,
  saveWritten,
  scrubIdentifiers,
} from "./profile";

const TODAY = "2026-11-15";
const NOW = "2026-11-15T08:00:00.000Z";
const newId = counter("p");
const ctx = { today: TODAY, now: NOW, newId };

const IBAN = "ES0021000418450200051332";
const LONG = "1234567890";
const SECRET_CONCEPT = "RECIBO SECRETO DE LA LUZ";

let db: Db;
beforeEach(() => {
  db = openAlertsDb().db;
});
afterEach(() => db.close());

/** El libro con de todo: cuentas con datos en el nombre, préstamo con cambio de tipo, fondo, PIAS, vivienda. */
function fullBook(): void {
  saveAccount(
    db,
    Account.parse({
      id: "raro",
      name: `Cuenta ${IBAN} ${LONG}`,
      type: "ASSET",
      openingBalanceCents: 123_456_789,
      openingDate: "2025-01-01",
    }),
  );
  saveAccount(
    db,
    Account.parse({
      id: FUND.cashAccountId,
      name: "Cuenta de inversión",
      type: "ASSET",
      openingBalanceCents: 0,
      openingDate: "2025-01-01",
    }),
  );
  saveAccount(
    db,
    Account.parse({
      id: "bbva-pias",
      name: "PIAS",
      type: "ASSET",
      openingBalanceCents: 0,
      openingDate: "2025-01-01",
    }),
  );
  addMovement(db, {
    id: "secreto",
    date: "2026-11-14",
    cents: -98_765,
    description: SECRET_CONCEPT,
    account: "raro",
  });
  createLoan(db, loanInput({ name: `Hipoteca ${IBAN}`, securesHome: true, sharePct: 50 }), ctx);
  const loan = listLoanSummaries(db, TODAY)[0];
  changeRate(db, loan?.id ?? "", { rateE6: 20_000, fromInstallment: 12, confirm: true }, ctx);
  ensureFundAccount(db);
  putRule(db, { amountCents: 7_777_00, weekday: 3 }, ctx);
  putValuation(db, { target: "home", valueCents: 31_234_500, asOf: "2026-03-14" }, ctx);
  putValuation(db, { target: "account:bbva-pias", valueCents: 4_321_000, asOf: "2026-10-30" }, ctx);
}

describe("H10: la parte generada no lleva importes ni identificadores", () => {
  it("con un libro lleno, ni generated ni su parte del texto los contienen", () => {
    fullBook();
    const { generated, text } = assistantProfile(db, TODAY);
    const generatedText = text.split("Lo que tiene")[1] ?? "";
    expect(generatedText.length).toBeGreaterThan(50);
    const blobs = [JSON.stringify(generated), generatedText];
    for (const blob of blobs) {
      expect(blob).not.toContain("€");
      expect(blob).not.toContain(IBAN);
      expect(blob).not.toContain(LONG);
      expect(blob).not.toMatch(/\d{8,}/);
      expect(blob).not.toMatch(/[A-Z]{2}\d{2}\s?\d{4}/);
      expect(blob).not.toContain(SECRET_CONCEPT);
      expect(blob.toLowerCase()).not.toContain("secreto");
      for (const amount of [
        "98765",
        "987,65",
        "123456789",
        "7777",
        "31234500",
        "4321000",
        "710806",
      ]) {
        expect(blob).not.toContain(amount);
      }
    }
  });

  it("cuenta lo que hay: préstamo con su cambio de tipo, fondo, PIAS, vivienda y nómina", () => {
    fullBook();
    const g = generatedProfile(db, TODAY);
    expect(g.loans).toHaveLength(1);
    expect(g.loans[0]).toMatchObject({
      closed: false,
      sharePct: 50,
      securesHome: true,
      rateChanges: 1,
    });
    expect(g.fund).toEqual({ contributionWeekday: 3, paused: false });
    expect(g.pias).toEqual({ asOf: "2026-10-30" });
    expect(g.home).toEqual({ asOf: "2026-03-14" });
    expect(g.paydayDay).not.toBeNull();
    expect(g.billsCount).toBeGreaterThan(0);
    expect(g.dataFrom).not.toBeNull();
    expect(g.lastMovementOn).toBe("2026-11-14");
    expect(g.accounts.every((a) => a.type === "ASSET" || a.type === "LIABILITY")).toBe(true);
  });

  it("los nombres saneados no dejan ni el IBAN ni el número largo", () => {
    fullBook();
    const names = generatedProfile(db, TODAY).accounts.map((a) => a.name);
    expect(names).toContain("Cuenta …");
    const loan = generatedProfile(db, TODAY).loans[0];
    expect(loan?.name).toBe("Hipoteca …");
  });
});

describe("texto", () => {
  it("sin parte escrita dice que no hay nada y la generada sale igual", () => {
    const p = assistantProfile(db, TODAY);
    expect(p.written).toBeNull();
    expect(p.updatedAt).toBeNull();
    expect(p.text).toContain("El usuario no ha escrito nada sobre sí mismo.");
    expect(p.text).toContain("Lo que tiene (sin cifras: pídelas con las herramientas):");
    expect(p.text).toContain(TODAY);
  });

  it("una parte escrita con un IBAN sale tal cual (la escribe el usuario)", () => {
    saveWritten(db, `Mi cuenta es ${IBAN}. Cobro el día 28.`, NOW);
    const p = assistantProfile(db, TODAY);
    expect(p.written).toBe(`Mi cuenta es ${IBAN}. Cobro el día 28.`);
    expect(p.updatedAt).toBe(NOW);
    expect(p.text).toContain(`Mi cuenta es ${IBAN}. Cobro el día 28.`);
    expect(p.text).not.toContain("no ha escrito nada");
  });

  it("profileText une las dos partes con el mismo texto que da la API", () => {
    const generated = generatedProfile(db, TODAY);
    expect(assistantProfile(db, TODAY).text).toBe(profileText(null, generated, TODAY));
  });

  it("libro vacío: perfil con la frase, sin error", () => {
    const empty = openDb(":memory:");
    try {
      const p = assistantProfile(empty, TODAY);
      expect(p.generated).toMatchObject({
        accounts: [],
        loans: [],
        fund: null,
        pias: null,
        home: null,
        paydayDay: null,
        billsCount: 0,
        dataFrom: null,
        lastMovementOn: null,
      });
      expect(p.text).toContain("El usuario no ha escrito nada sobre sí mismo.");
    } finally {
      empty.close();
    }
  });
});

describe("guardar y leer", () => {
  it("guarda, lee, sobrescribe y vacío borra", () => {
    expect(getWritten(db)).toBeNull();
    saveWritten(db, "Hola", NOW);
    expect(getWritten(db)).toEqual({ written: "Hola", updatedAt: NOW });
    saveWritten(db, "Otra", "2026-11-16T08:00:00.000Z");
    expect(getWritten(db)).toEqual({ written: "Otra", updatedAt: "2026-11-16T08:00:00.000Z" });
    saveWritten(db, "", NOW);
    expect(getWritten(db)).toBeNull();
    saveWritten(db, "   \n ", NOW);
    expect(getWritten(db)).toBeNull();
  });
});

describe("scrubIdentifiers", () => {
  it("quita un IBAN con espacios y sin ellos", () => {
    expect(scrubIdentifiers("Cuenta ES0021000418450200051332")).toBe("Cuenta …");
    expect(scrubIdentifiers("Cuenta ES00 2100 0418 4502 0005 1332")).toBe("Cuenta …");
  });

  it("quita tramos de 4 o más cifras y deja los de 3", () => {
    expect(scrubIdentifiers("Tarjeta 1234")).toBe("Tarjeta …");
    expect(scrubIdentifiers("Tarjeta 123")).toBe("Tarjeta 123");
    expect(scrubIdentifiers("Ahorro 2 de 3")).toBe("Ahorro 2 de 3");
  });

  it("quita cifras en grupos de 3 y un IBAN en minúsculas", () => {
    expect(scrubIdentifiers("Cuenta 123 456 789 012")).toBe("Cuenta …");
    expect(scrubIdentifiers("Cuenta 12-34-56")).toBe("Cuenta …");
    expect(scrubIdentifiers("Cuenta es00 2100 0418 4502 0005 1332")).toBe("Cuenta …");
  });

  it("un texto sin nada se queda igual", () => {
    expect(scrubIdentifiers("BBVA personal")).toBe("BBVA personal");
  });
});
