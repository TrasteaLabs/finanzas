/** `checkSentence` (encargo 002, P5, H2): la frase de la IA solo puede decir cifras de los hechos. */
import { describe, expect, it } from "vitest";
import { type FactsInput, type MonthFacts, monthFacts } from "./facts";
import { checkSentence, SENTENCE_MAX_CHARS } from "./sentence";

const base: FactsInput = {
  today: "2026-11-20",
  incomeCents: 200000,
  expenseCents: 101800,
  groups: [
    { name: "Casa", totalCents: 40000, averagePrevious3Cents: 30000 },
    { name: "Comida", totalCents: 61800, averagePrevious3Cents: 90000 },
  ],
  totalCents: 500000,
  previousCloseCents: 480000,
  previousMonths: [{ month: "2026-10", incomeCents: 200000, expenseCents: 174000 }],
};

/** Gasto 1.018 €, ingreso 2.000 €, Casa +100 € (133 %), Comida −... a día 20 de 30. */
const facts: MonthFacts = monthFacts(base);

const bad = (reason: string) => ({ ok: false, reason });

describe("checkSentence: longitud", () => {
  it("texto vacío o solo espacios → empty", () => {
    expect(checkSentence("", facts)).toEqual(bad("empty"));
    expect(checkSentence("  \n\t ", facts)).toEqual(bad("empty"));
  });

  it("180 caracteres vale; 181, too_long", () => {
    expect(SENTENCE_MAX_CHARS).toBe(180);
    expect(checkSentence("a".repeat(180), facts)).toEqual({ ok: true });
    expect(checkSentence("a".repeat(181), facts)).toEqual(bad("too_long"));
  });

  it("los espacios de los extremos no cuentan", () => {
    expect(checkSentence(` ${"a".repeat(180)} `, facts)).toEqual({ ok: true });
  });

  it("antes que las cifras: vacío manda sobre todo y largo sobre las cifras", () => {
    expect(checkSentence(`999999 ${"a".repeat(200)}`, facts)).toEqual(bad("too_long"));
  });
});

describe("checkSentence: cifras", () => {
  it("una frase sin cifras vale", () => {
    expect(checkSentence("Va todo tranquilo este mes.", facts)).toEqual({ ok: true });
  });

  it("una cifra que no está en los hechos → unknown_number", () => {
    expect(facts.numbers).not.toContain(777);
    expect(checkSentence("Has gastado 777 € este mes.", facts)).toEqual(bad("unknown_number"));
  });

  it("«1.018 €» y «1018 €» son la misma cifra", () => {
    expect(facts.numbers).toContain(1018);
    expect(checkSentence("Llevas 1.018 € gastados.", facts)).toEqual({ ok: true });
    expect(checkSentence("Llevas 1018 € gastados.", facts)).toEqual({ ok: true });
    // Con espacio duro antes del euro, como los formatea la app.
    expect(checkSentence("Llevas 1.018 € gastados.", facts)).toEqual({ ok: true });
  });

  it("«1.018» no se parte en 1 y 18, ni «1018» en trozos", () => {
    const f: MonthFacts = { ...facts, numbers: [1, 18] };
    expect(checkSentence("Llevas 1.018 €.", f)).toEqual(bad("unknown_number"));
    expect(checkSentence("Llevas 1018 €.", f)).toEqual(bad("unknown_number"));
  });

  it("un porcentaje: «133 %» vale si es una cifra de los hechos; «37 %», no", () => {
    expect(facts.numbers).toContain(133);
    expect(facts.numbers).not.toContain(37);
    expect(checkSentence("Casa va al 133 % de lo normal.", facts)).toEqual({ ok: true });
    expect(checkSentence("Casa va al 133%.", facts)).toEqual({ ok: true });
    expect(checkSentence("Casa va al 37 % de lo normal.", facts)).toEqual(bad("unknown_number"));
    expect(checkSentence("Casa va al 37%.", facts)).toEqual(bad("unknown_number"));
  });

  it("el día del mes y los días del mes valen; otro día, no", () => {
    expect(checkSentence("Llevamos 20 de 30 días.", facts)).toEqual({ ok: true });
    expect(checkSentence("Ya es día 21.", facts)).toEqual(bad("unknown_number"));
  });

  it("con decimales no vale: los hechos van en euros enteros", () => {
    expect(checkSentence("Llevas 1.018,50 € gastados.", facts)).toEqual(bad("unknown_number"));
    expect(checkSentence("Va al 133,5 %.", facts)).toEqual(bad("unknown_number"));
    // Aunque la parte entera esté en los hechos.
    expect(checkSentence("Llevas 1018,00 € gastados.", facts)).toEqual(bad("unknown_number"));
  });

  it("formas raras de cifra (punto decimal, miles mal puestos, mil millones) no valen", () => {
    expect(checkSentence("Llevas 1.5 € de más.", facts)).toEqual(bad("unknown_number"));
    expect(checkSentence("Llevas 10.18 € de más.", facts)).toEqual(bad("unknown_number"));
    expect(checkSentence("Llevas 1.018.5 € de más.", facts)).toEqual(bad("unknown_number"));
    expect(checkSentence("Llevas 1,018 € de más.", facts)).toEqual(bad("unknown_number"));
    expect(checkSentence("Llevas 1,018,000 € de más.", facts)).toEqual(bad("unknown_number"));
  });

  it("el signo no importa: «−100 €» vale si 100 está en los hechos", () => {
    expect(facts.numbers).toContain(100);
    expect(checkSentence("Casa: −100 € frente a lo normal.", facts)).toEqual({ ok: true });
  });

  it("una cifra mala entre varias buenas lo rechaza", () => {
    expect(checkSentence("Llevas 1.018 € y entran 2.000 € pero sobran 555 €.", facts)).toEqual(
      bad("unknown_number"),
    );
    expect(checkSentence("Llevas 1.018 € y entran 2.000 €.", facts)).toEqual({ ok: true });
  });

  it("un año o una fecha con cifras fuera de los hechos no vale", () => {
    expect(checkSentence("En noviembre de 2026 vas bien.", facts)).toEqual(bad("unknown_number"));
  });
});

describe("checkSentence: cifras dentro de nombres de grupo", () => {
  const trip = monthFacts({
    ...base,
    groups: [{ name: "Viaje 2026", totalCents: 40000, averagePrevious3Cents: 30000 }],
    expenseCents: 40000,
  });

  it("«Viaje 2026» es el grupo que más sube", () => {
    expect(trip.topRise?.group).toBe("Viaje 2026");
    expect(trip.numbers).not.toContain(2026);
  });

  it("el 2026 del nombre del grupo no cuenta como cifra", () => {
    expect(checkSentence("Viaje 2026 ya lleva 100 € más que en un mes normal.", trip)).toEqual({
      ok: true,
    });
    expect(checkSentence("viaje 2026 ya lleva 100 € más.", trip)).toEqual({ ok: true });
  });

  it("pero una cifra suelta de 2026 fuera del nombre, sí", () => {
    expect(checkSentence("Viaje 2026 lleva 2026 € gastados.", trip)).toEqual(bad("unknown_number"));
    expect(checkSentence("Gastos de 2026: Viaje 2026 lleva 100 € más.", trip)).toEqual(
      bad("unknown_number"),
    );
  });

  it("el nombre del grupo que baja también se ignora", () => {
    const fall = monthFacts({
      ...base,
      groups: [{ name: "Fondo 2027", totalCents: 1000, averagePrevious3Cents: 90000 }],
      expenseCents: 1000,
    });
    expect(fall.topFall?.group).toBe("Fondo 2027");
    expect(checkSentence("Fondo 2027 va 590 € por debajo de lo normal.", fall)).toEqual({
      ok: true,
    });
  });

  it("los signos de expresión regular en el nombre no rompen nada", () => {
    const odd = monthFacts({
      ...base,
      groups: [{ name: "Ocio (2+1) [x]", totalCents: 40000, averagePrevious3Cents: 30000 }],
      expenseCents: 40000,
    });
    expect(checkSentence("Ocio (2+1) [x] ya lleva 100 € más.", odd)).toEqual({ ok: true });
  });

  it("sin grupos que suban ni bajen, nada que ignorar", () => {
    const none = monthFacts({ ...base, groups: [], expenseCents: 0 });
    expect(none.topRise).toBeNull();
    expect(none.topFall).toBeNull();
    expect(checkSentence("Todo en 2026 va bien.", none)).toEqual(bad("unknown_number"));
  });
});

describe("checkSentence: nombres que puede decir la frase", () => {
  const today = "2026-11-07";
  const numeric = monthFacts({
    ...base,
    today,
    groups: [{ name: "20", totalCents: 40000, averagePrevious3Cents: 30000 }],
    expenseCents: 40000,
  });

  it("por defecto, el nombre del grupo de los hechos no cuenta; con otra lista, sí", () => {
    expect(numeric.topRise?.group).toBe("20");
    expect(checkSentence("20 ya lleva 100 € más.", numeric)).toEqual({ ok: true });
    expect(checkSentence("20 ya lleva 100 € más.", numeric, [])).toEqual(bad("unknown_number"));
    expect(checkSentence("otro grupo ya lleva 100 € más.", numeric, ["otro grupo"])).toEqual({
      ok: true,
    });
  });

  it("un nombre vacío en la lista no hace nada", () => {
    expect(checkSentence("Gasto de 777 €.", numeric, [""])).toEqual(bad("unknown_number"));
  });
});

describe("checkSentence: dígitos que no son ASCII", () => {
  it("los de ancho completo se leen como los normales", () => {
    expect(checkSentence("Llevas １０１８ € gastados.", facts)).toEqual({ ok: true });
    expect(checkSentence("Llevas ７７７ € gastados.", facts)).toEqual(bad("unknown_number"));
  });
});
