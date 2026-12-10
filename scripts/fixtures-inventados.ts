/**
 * Datos de prueba inventados (017): escribe `fixtures/inventados/` desde cero, con el formato de
 * cada banco (xlsx de BBVA, CSV de MyInvestor, JSON de Enable Banking y de la grabadora de
 * notificaciones) y una casa que no existe: comercios, personas, importes, fechas e IBAN
 * inventados. Los IBAN llevan la entidad 9999 y dígitos de control 00, que no valen para nadie.
 *
 * Es determinista (semilla fija): repetirlo da los mismos ficheros, byte a byte. Los tests que
 * fijan cifras dependen de ellos; si se cambia algo aquí, se recalculan esas cifras.
 *
 * Uso: `pnpm exec tsx scripts/fixtures-inventados.ts`
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";

export const OUT = fileURLToPath(new URL("../fixtures/inventados/", import.meta.url));

export const IBAN = {
  personal: "ES0099990001000000000001",
  ahorro: "ES0099990001000000000002",
  myinvestor: "ES0099990002000000000003",
} as const;

export const FILES = {
  personal: `Movimientos cuenta personal ${IBAN.personal}.xlsx`,
  ahorro: `Movimientos cuenta ahorro compartida ${IBAN.ahorro}.xlsx`,
  pias: "Movimientos PIAS Ahorro.xlsx",
  myinvestor: `Movimientos Mi Cuenta MyInvestor ${IBAN.myinvestor}.csv`,
} as const;

export const CARD = { last4: "4821", alias: "Tarjeta BBVA" } as const;

// ---------------------------------------------------------------------------------------------
// Azar con semilla y fechas
// ---------------------------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let random = mulberry32(17);
const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
const chance = (p: number) => random() < p;

const DAY = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => toIso(toMs(iso) + n * DAY);
const weekday = (iso: string) => new Date(toMs(iso)).getUTCDay();
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
/** Día laborable: sábado y domingo pasan al lunes. */
const workday = (iso: string) => {
  const w = weekday(iso);
  return w === 6 ? addDays(iso, 2) : w === 0 ? addDays(iso, 1) : iso;
};
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

function* months(from: string, to: string) {
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  while (ymd(y, m, 1) <= to) {
    yield [y, m] as const;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Movimientos de las cuentas de BBVA
// ---------------------------------------------------------------------------------------------

interface BbvaRow {
  /** Fecha de operación (columna «Fecha»). */
  date: string;
  /** Fecha valor (columna «F.Valor»): el mismo día o uno o dos antes. */
  valueDate: string;
  concept: string;
  movement: string;
  amountCents: number;
  notes: string;
  /** Para ordenar los del mismo día. */
  seq: number;
}

let seq = 0;
const row = (
  date: string,
  concept: string,
  movement: string,
  amountCents: number,
  notes = "",
  valueDate = date,
): BbvaRow => ({ date, valueDate, concept, movement, amountCents, notes, seq: seq++ });

// El azar recorre siempre estos días, aunque los extractos empiecen o acaben dentro: así cambiar
// dónde empieza un extracto no mueve el resto de los movimientos.
const GEN_FROM = "2025-07-28";
const GEN_TO = "2026-11-02";
const PERSONAL_FROM = "2025-08-18";
const PERSONAL_TO = "2026-10-30";
const AHORRO_FROM = "2024-09-06";
const AHORRO_TO = "2026-10-27";
const MYINVESTOR_FROM = "2025-10-08";
const MYINVESTOR_TO = "2026-10-26";
const PIAS_FROM = "2026-02-16";
const PIAS_TO = "2026-09-15";

const CARD_NUMBER = `99990000000${CARD.last4}`;

// biome-ignore format: lista de datos
const SHOPS: Array<[string, string, number, number, number]> = [
  // [comercio, ciudad, peso, mínimo, máximo] (céntimos)
  ["Supermercado la plaza", "VILLANUEVA", 9, 1200, 9800],
  ["Supermercados alba", "VILLANUEVA", 6, 800, 6400],
  ["Fruteria la huerta", "VILLANUEVA", 3, 450, 2300],
  ["Panaderia el horno", "VILLANUEVA", 3, 180, 900],
  ["Gasolinera ruta 4", "VILLANUEVA", 4, 2500, 6500],
  ["Estacion servicio norte", "VALDEMORA", 2, 3000, 6000],
  ["Farmacia central", "VILLANUEVA", 3, 350, 4200],
  ["Cafeteria la esquina", "VILLANUEVA", 6, 150, 980],
  ["Bar el patio", "VILLANUEVA", 4, 600, 3400],
  ["Restaurante el olivo", "VALDEMORA", 2, 2400, 8600],
  ["Pizzeria la nonna", "VILLANUEVA", 2, 1400, 3900],
  ["Bricolaje hogar sur", "VILLANUEVA", 2, 900, 12000],
  ["Tienda deportes cima", "VILLANUEVA", 1, 1500, 9000],
  ["Moda urbana", "VALDEMORA", 1, 1990, 7990],
  ["Parking centro", "VILLANUEVA", 4, 120, 900],
  ["Tren regional web", "MADRID", 2, 850, 6400],
  ["Libreria papel", "VILLANUEVA", 1, 600, 3200],
  ["Peluqueria tijeras", "VILLANUEVA", 1, 1200, 1800],
  ["Club padel norte", "VILLANUEVA", 2, 400, 1200],
  ["Electronica online", "MADRID", 1, 1999, 24900],
];
const SHOP_WEIGHT = SHOPS.reduce((s, x) => s + x[2], 0);
function pickShop() {
  let r = random() * SHOP_WEIGHT;
  for (const s of SHOPS) {
    r -= s[2];
    if (r < 0) return s;
  }
  return SHOPS[0] as (typeof SHOPS)[number];
}

// biome-ignore format: lista de datos
const PEOPLE = ["NURIA VEGA", "TOMAS RIVAS", "IRENE SOLER", "HUGO NAVAS", "CLARA IBARRA", "MARIO CANO", "PAULA ORTIZ"];
// biome-ignore format: lista de datos
const BIZUM_CONCEPTS = ["cena", "comida", "cafe", "regalo", "viaje", "cumple", "entradas", "tapas", "cine", "gasolina", "material", "fiesta", "sin concepto"];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Importe redondeado a algo creíble (x,x0 o x,x5 en los grandes). */
const amount = (min: number, max: number) => {
  const c = int(min, max);
  return c > 2000 ? c - (c % 5) : c;
};

function personalRows(): BbvaRow[] {
  const rows: BbvaRow[] = [];
  const add = (r: BbvaRow) => {
    if (r.date >= PERSONAL_FROM && r.date <= PERSONAL_TO) rows.push(r);
  };

  // Lo de cada mes.
  for (const [y, m] of months("2025-07-01", GEN_TO)) {
    const last = lastDayOfMonth(y, m);
    // Nómina, el último laborable; en junio y diciembre, con la paga extra.
    let payday = ymd(y, m, last);
    while (weekday(payday) === 0 || weekday(payday) === 6) payday = addDays(payday, -1);
    const extra = m === 6 || m === 12 ? 160000 : 0;
    add(
      row(payday, "Abono de nómina", "Empresa inventada s.l.", 214000 + int(0, 3) * 1250 + extra),
    );
    // Hipoteca, el día 1; préstamo personal, el último laborable, con la nómina (y su cargo de
    // intereses algún mes).
    add(row(ymd(y, m, 1), "Cargo por amortizacion de prestamo", "9999-0001-00-0000000101", -54820));
    add(row(payday, "Cargo por amortizacion de prestamo", "9999-0001-00-0000000202", -17640));
    if (m === 3 || m === 9)
      add(
        row(payday, "Comisiones,gastos e inter. pagados", "Cargo por intereses de prestamo", -1235),
      );
    // Seguro de hogar, el 5; teléfono, el 20; música, el 12; gimnasio, el 3.
    add(row(workday(ymd(y, m, 5)), "Seguro hogar inventado", "Otros", -2715));
    add(
      row(
        ymd(y, m, 20),
        "Adeudo telefonia ejemplo sl",
        `Adeudo nº ${y}${pad(m)}0000000${pad(m)}`,
        -(2490 + (m % 3) * 100),
      ),
    );
    add(
      row(
        ymd(y, m, 12),
        "Plataforma musica",
        "Pago con tarjeta",
        -1099,
        `${CARD_NUMBER} PLATAFORMA MUSICA   LU`,
      ),
    );
    add(
      row(
        ymd(y, m, 3),
        "Gimnasio barrio",
        "Pago con tarjeta",
        -2990,
        `${CARD_NUMBER} GIMNASIO BARRIO VILLANUEVA   ES`,
      ),
    );
    // Al ahorro compartido, el 6.
    add(row(ymd(y, m, 6), "Traspaso a cuenta", "Ahorro", -6500));
    // A MyInvestor, el 8 (desde octubre de 2025).
    if (ymd(y, m, 8) >= MYINVESTOR_FROM)
      add(row(ymd(y, m, 8), "Transferencia realizada", "Inversion", -15000));
    // Aportación a los PIAS (de febrero a septiembre de 2026), el 15 o el lunes siguiente; si no, otro seguro
    // que también se cobra como «Cuotas sucesivas» y no es de los PIAS.
    const pias = workday(ymd(y, m, 15));
    if (pias >= PIAS_FROM && pias <= PIAS_TO) add(row(pias, "Cuotas sucesivas", "Otros", -7500));
    else if (m % 4 === 1) add(row(pias, "Cuotas sucesivas", "Otros", -1890));
    // Reembolsos del seguro médico, algún mes.
    if (chance(0.6))
      add(
        row(
          ymd(y, m, int(6, 26)),
          "Transferencia recibida",
          "Reembolso seguro salud",
          amount(1500, 6000),
        ),
      );
    // Bonificación del paquete de la cuenta, cada trimestre.
    if (m % 3 === 0) add(row(ymd(y, m, 15), "Abono bonificacion paquete", "Otros", 900));
  }

  // Un préstamo de la familia que se devuelve en tres plazos.
  add(row("2025-10-15", "Transferencia recibida", "Prestamo familia", 150000));
  for (const d of ["2026-01-15", "2026-04-15", "2026-07-15"])
    add(row(d, "Transferencia realizada", "Devolucion prestamo familia", -50000));

  // El día a día.
  for (let t = toMs(GEN_FROM); t <= toMs(GEN_TO); t += DAY) {
    const d = toIso(t);
    const weekend = weekday(d) === 0 || weekday(d) === 6;
    const n = int(0, weekend ? 3 : 2);
    for (let i = 0; i < n; i++) {
      const [shop, city, , min, max] = pickShop();
      const value = chance(0.3) ? addDays(d, -1) : d;
      add(
        row(
          d,
          shop,
          "Pago con tarjeta",
          -amount(min, max),
          `${CARD_NUMBER} ${shop.toUpperCase()} ${city}   ES`,
          value,
        ),
      );
    }
    if (chance(0.22)) {
      const concept = pick(BIZUM_CONCEPTS);
      const received = chance(0.55);
      const c = amount(300, 4500);
      add(
        row(
          d,
          "Bizum",
          `${received ? "Recibido" : "Enviado"}: ${concept}`,
          received ? c : -c,
          `${received ? "RECIBIDO" : "ENVIADO"}: ${cap(concept)} ${pick(PEOPLE)}`,
        ),
      );
      // Algún Bizum enviado se devuelve el mismo día.
      if (!received && chance(0.08))
        add(row(d, "Bizum", `Devuelto: ${concept}`, c, `DEVUELTO: ${cap(concept)}`));
    }
    if (chance(0.03)) {
      const [shop] = pickShop();
      add(
        row(
          d,
          "Bizum",
          `Solicitud recibida: gasto ${shop.toLowerCase()} villanueva es`,
          amount(500, 2500),
          `SOLICITUD RECIBIDA: Gasto ${shop}`,
        ),
      );
    }
    if (chance(0.025))
      add(row(d, "Ret. efectivo a debito con tarjeta", "Otros", -int(2, 10) * 1000));
    if (chance(0.03)) {
      const c = amount(1200, 8900);
      add(row(d, "Tienda online ejemplo", "Compra: tienda online ejemplo es", -c));
      if (chance(0.3))
        add(row(addDays(d, 9), "Tienda online ejemplo", "Devolucion: tienda online ejemplo", c));
    }
  }
  // El extracto se bajó el viernes 30 de octubre de 2026, el último día que reproduce Enable
  // Banking: los ensayos de los tests (hasta el 31) cuadran sin movimientos sueltos del fichero.
  return rows;
}

function ahorroRows(personal: BbvaRow[]): BbvaRow[] {
  const rows: BbvaRow[] = [];
  const add = (r: BbvaRow) => {
    if (r.date >= AHORRO_FROM && r.date <= AHORRO_TO) rows.push(r);
  };
  // Lo que llega de la personal, el mismo día y por el mismo importe.
  for (const p of personal)
    if (p.concept === "Traspaso a cuenta")
      add(row(p.date, "Traspaso desde cuenta", "Ahorro", -p.amountCents));
  for (const [y, m] of months(AHORRO_FROM.slice(0, 8) + "01", AHORRO_TO)) {
    // Antes de que empiece el extracto de la personal, el traspaso del 6 también llega.
    if (ymd(y, m, 6) < PERSONAL_FROM)
      add(row(ymd(y, m, 6), "Traspaso desde cuenta", "Ahorro", 6500));
    // La otra persona de la cuenta aporta 55 €, el 17.
    add(row(ymd(y, m, 17), "Transferencia recibida", "Ahorro", 5500));
    // Y alguna vez se saca para un gasto de casa.
    if (m === 2 || m === 7 || m === 11)
      add(row(ymd(y, m, 22), "Transferencia realizada", "Gastos casa", -int(6, 15) * 1000));
  }
  // Un año, los intereses de la cuenta.
  add(row("2025-12-31", "Liquidacion intereses", "Otros", 37));
  return rows;
}

/** Saldo después de cada fila, en orden cronológico (fecha y orden de alta). */
function withBalances(rows: BbvaRow[], opening: number) {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
  let balance = opening;
  return sorted.map((r) => {
    balance += r.amountCents;
    return { ...r, balanceAfterCents: balance };
  });
}

// ---------------------------------------------------------------------------------------------
// xlsx con la forma del de BBVA
// ---------------------------------------------------------------------------------------------

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Céntimos como número de la hoja («-70.2», «53»), sin pasar por decimales. */
const sheetNumber = (cents: number) => {
  const abs = Math.abs(cents);
  const frac = String(abs % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)}${frac ? `.${frac}` : ""}`;
};

type Cell = string | { n: string };

function xlsx(cells: Cell[][]): Uint8Array {
  const shared: string[] = [];
  const index = new Map<string, number>();
  const s = (text: string) => {
    let i = index.get(text);
    if (i === undefined) {
      i = shared.length;
      shared.push(text);
      index.set(text, i);
    }
    return i;
  };
  const col = (i: number) => String.fromCharCode(65 + i);
  const rowsXml = cells
    .map((r, ri) => {
      const cs = r
        .map((c, ci) => {
          const ref = `${col(ci)}${ri + 1}`;
          if (typeof c === "string")
            return c === "" ? `<c r="${ref}"/>` : `<c r="${ref}" t="s"><v>${s(c)}</v></c>`;
          return `<c r="${ref}"><v>${c.n}</v></c>`;
        })
        .join("");
      return `<row r="${ri + 1}">${cs}</row>`;
    })
    .join("");
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zipSync(
    {
      "[Content_Types].xml": strToU8(
        `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`,
      ),
      "_rels/.rels": strToU8(
        `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      "xl/workbook.xml": strToU8(
        `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Movimientos" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `${head}<worksheet xmlns="${main}"><sheetData>${rowsXml}</sheetData></worksheet>`,
      ),
      "xl/sharedStrings.xml": strToU8(
        `${head}<sst xmlns="${main}" count="${shared.length}" uniqueCount="${shared.length}">${shared
          .map((t) => `<si><t xml:space="preserve">${escapeXml(t)}</t></si>`)
          .join("")}</sst>`,
      ),
    },
    // Fecha fija dentro del zip: el fichero sale igual cada vez.
    { mtime: new Date("2026-11-01T10:00:00Z") },
  );
}

const REPORT_DATE = "01/11/2026";

function bbvaAccountXlsx(rows: ReturnType<typeof withBalances>): Uint8Array {
  const newestFirst = [...rows].reverse();
  return xlsx([
    ["", "", "", "", ""],
    ["", "", "", "Últimos movimientos", "", "", ""],
    ["", "", "", `Fecha de generación del informe: ${REPORT_DATE}`, "", "", ""],
    ["", "", ""],
    [
      "",
      "F.Valor",
      "Fecha",
      "Concepto",
      "Movimiento",
      "Importe",
      "Divisa",
      "Disponible",
      "Divisa",
      "Observaciones",
    ],
    ...newestFirst.map((r): Cell[] => [
      "",
      dmy(r.valueDate),
      dmy(r.date),
      r.concept,
      r.movement,
      { n: sheetNumber(r.amountCents) },
      "EUR",
      { n: sheetNumber(r.balanceAfterCents) },
      "EUR",
      r.notes || r.movement.toUpperCase(),
    ]),
  ]);
}

const euros = (cents: number) => {
  const abs = Math.abs(cents);
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${cents < 0 ? "-" : ""}${whole},${String(abs % 100).padStart(2, "0")}`;
};

function piasRows(personal: BbvaRow[]) {
  return personal
    .filter((r) => r.concept === "Cuotas sucesivas" && r.date >= PIAS_FROM && r.date <= PIAS_TO)
    .map((r) => ({ date: r.date, amountCents: -r.amountCents }));
}

function piasXlsx(rows: ReturnType<typeof piasRows>): Uint8Array {
  return xlsx([
    ["", "", "", "", ""],
    ["", "", "", "Últimos movimientos del seguro", "", "", ""],
    ["", "", "", `Fecha de generación del informe: ${REPORT_DATE}`, "", "", ""],
    ["", "", ""],
    ["", "Fecha", "Concepto", "Importe"],
    ...[...rows]
      .reverse()
      .map((r): Cell[] => ["", dmy(r.date), "APORT. PERIOD.", `${euros(r.amountCents)} €`]),
  ]);
}

// ---------------------------------------------------------------------------------------------
// MyInvestor
// ---------------------------------------------------------------------------------------------

function myInvestorRows(personal: BbvaRow[]) {
  const rows: Array<{
    date: string;
    valueDate: string;
    text: string;
    amountCents: number;
    seq: number;
  }> = [];
  for (const p of personal)
    if (p.movement === "Inversion" && p.date <= MYINVESTOR_TO)
      rows.push({
        date: p.date,
        valueDate: p.date,
        text: "INVERSION",
        amountCents: -p.amountCents,
        seq: seq++,
      });
  // Compras del fondo (los martes del 9 al 29: tres al mes, después de la transferencia del 8) y
  // los intereses de la cuenta, cada mes.
  for (let t = toMs(MYINVESTOR_FROM); t <= toMs(MYINVESTOR_TO); t += DAY) {
    const d = toIso(t);
    const day = Number(d.slice(8));
    if (weekday(d) === 2 && day >= 9 && day <= 29)
      rows.push({
        date: d,
        valueDate: addDays(d, 1),
        text: "FIDELITY MSCI WORLD INDEX P AC",
        amountCents: -(chance(0.2) ? 3748 : 3750),
        seq: seq++,
      });
    if (d.slice(8) === "26") {
      const from = addDays(d, -31);
      rows.push({
        date: d,
        valueDate: addDays(d, -1),
        text: `PERIODO ${dmy(addDays(from, 0))} ${dmy(addDays(d, -1))}`,
        amountCents: int(1, 9),
        seq: seq++,
      });
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
}

function myInvestorCsv(rows: ReturnType<typeof myInvestorRows>): string {
  const lines = [
    "Fecha de operación;Fecha de valor;Concepto;Importe;Divisa",
    ...[...rows]
      .reverse()
      .map((r) => `${dmy(r.date)};${dmy(r.valueDate)};${r.text};${euros(r.amountCents)};EUR`),
  ];
  return `${lines.join("\r\n")}\r\n`;
}

// ---------------------------------------------------------------------------------------------
// Enable Banking: de la cuenta personal, del 1 de septiembre al 30 de octubre de 2026 (el día
// en que se bajó)
// ---------------------------------------------------------------------------------------------

const apiMoney = (cents: number) =>
  `${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

function enableBanking(rows: ReturnType<typeof withBalances>, withBalance: boolean) {
  const slice = rows.filter((r) => r.date >= "2026-09-01" && r.date <= "2026-10-30");
  const transactions = slice
    .map((r, i) => ({
      entry_reference: `SYN${String(i + 1).padStart(6, "0")}`,
      transaction_id: null,
      booking_date: r.date,
      value_date: r.valueDate,
      transaction_amount: { currency: "EUR", amount: apiMoney(r.amountCents) },
      credit_debit_indicator: r.amountCents < 0 ? "DBIT" : "CRDT",
      status: "BOOK",
      remittance_information: [r.concept, r.movement],
      ...(withBalance
        ? {
            balance_after_transaction: {
              currency: "EUR",
              amount: (r.balanceAfterCents < 0 ? "-" : "") + apiMoney(r.balanceAfterCents),
            },
          }
        : {}),
    }))
    .reverse();
  return `${JSON.stringify({ transactions, continuation_key: null }, null, 2)}\n`;
}

// ---------------------------------------------------------------------------------------------
// Las 8 notificaciones de la grabadora (2 y 3 de noviembre de 2026)
// ---------------------------------------------------------------------------------------------

const BBVA_APP = "com.bbva.bbvacontigo";
const WALLET = "com.google.android.apps.walletnfcrel";

function notifications(): string {
  const at = (iso: string) => ({ postedAt: Date.parse(iso), postedAtIso: iso });
  const extras = (n: number, channelId: string, over: Record<string, unknown> = {}) => ({
    key: `inventada-key-${n}`,
    id: 100 + n,
    tag: `inventada-tag-${n}`,
    channelId,
    category: null,
    template: "android.app.Notification$BigTextStyle",
    ongoing: false,
    groupSummary: false,
    summaryText: null,
    infoText: null,
    textLines: [],
    ...over,
  });
  const general = `${BBVA_APP}.notification.general`;
  const hidden = "Contenido sensible de la notificación oculto";
  const text = (t: string | null) => ({ text: t, bigText: t });
  const list = [
    {
      package: BBVA_APP,
      ...at("2026-11-02T09:12:05.214+01:00"),
      title: "Posible saldo Insuficiente",
      ...text(
        "El 30 de noviembre se realizará el cobro de tus financiaciones y puede que no dispongas de saldo para afrontar el pago.",
      ),
      extras: extras(1, `${BBVA_APP}.notification.marketing`),
    },
    {
      package: BBVA_APP,
      ...at("2026-11-02T12:31:40.802+01:00"),
      title: "Pago aceptado ✅",
      ...text("Aceptado el pago de 18,60  EUR en TIENDA EJEMPLO con Bizum"),
      extras: extras(2, general),
    },
    {
      package: BBVA_APP,
      ...at("2026-11-02T17:20:11.210+01:00"),
      title: "BBVA España",
      ...text(hidden),
      extras: extras(3, general, { summaryText: "" }),
    },
    {
      package: BBVA_APP,
      ...at("2026-11-02T17:20:11.415+01:00"),
      title: null,
      ...text(null),
      extras: extras(4, general, { id: 0, template: null, groupSummary: true }),
    },
    {
      package: WALLET,
      ...at("2026-11-02T17:20:12.630+01:00"),
      title: "Librería Central",
      ...text(`12,40 € con ${CARD.alias} ••${CARD.last4}`),
      extras: extras(5, "tapandpay.transactions.low", { template: null }),
    },
    {
      package: BBVA_APP,
      ...at("2026-11-02T19:45:02.077+01:00"),
      title: "Pago Bizum 💶 📲",
      ...text("Has recibido un BIZUM de 35,00 EUR de NURIA VEGA por Cena."),
      extras: extras(6, general),
    },
    {
      package: WALLET,
      ...at("2026-11-03T10:03:27.338+01:00"),
      title: "Cafetería Plaza",
      ...text(`3,20 € con ${CARD.alias} ••${CARD.last4}`),
      extras: extras(7, "tapandpay.transactions.low", { template: null }),
    },
    {
      package: BBVA_APP,
      ...at("2026-11-03T16:40:55.901+01:00"),
      title: "BBVA España",
      ...text(hidden),
      extras: extras(8, general, { summaryText: "" }),
    },
  ].map((n, i) => ({
    id: i + 1,
    package: n.package,
    postedAt: n.postedAt,
    postedAtIso: n.postedAtIso,
    otpDetected: false,
    title: n.title,
    text: n.text,
    bigText: n.bigText,
    subText: null,
    extras: n.extras,
  }));
  return `${JSON.stringify(
    {
      format: "finanzas-grabadora",
      version: 1,
      exportedAt: "2026-11-03T22:05:00.000+01:00",
      notifications: list,
    },
    null,
    2,
  )}\n`;
}

// ---------------------------------------------------------------------------------------------
// Manifiesto y saldos
// ---------------------------------------------------------------------------------------------

function manifest(
  personal: ReturnType<typeof withBalances>,
  ahorro: ReturnType<typeof withBalances>,
  personalOpening: number,
  ahorroOpening: number,
  myInvestorOpening: number,
) {
  const first = (rows: ReturnType<typeof withBalances>) => rows[0] as (typeof rows)[number];
  const opening = (rows: ReturnType<typeof withBalances>, cents: number) =>
    `Saldo 'Disponible' tras el primer movimiento (${euros(first(rows).balanceAfterCents)} €) menos su importe (${euros(first(rows).amountCents)} €).`;
  return `${JSON.stringify(
    {
      version: 1,
      accounts: [
        {
          id: "bbva-personal",
          name: "BBVA cuenta personal",
          institution: "BBVA",
          iban: IBAN.personal,
          openingDate: first(personal).date,
          openingBalanceCents: personalOpening,
          openingSource: {
            kind: "extract-first-balance",
            note: opening(personal, personalOpening),
          },
          parsers: ["bbva-cuenta", "bbva-cuenta-fecha-valor"],
          files: [FILES.personal],
          cards: [{ last4: CARD.last4, alias: CARD.alias }],
          notificationPackages: [BBVA_APP],
        },
        {
          id: "bbva-ahorro",
          name: "BBVA cuenta de ahorro compartida",
          institution: "BBVA",
          iban: IBAN.ahorro,
          openingDate: first(ahorro).date,
          openingBalanceCents: ahorroOpening,
          openingSource: { kind: "extract-first-balance", note: opening(ahorro, ahorroOpening) },
          parsers: ["bbva-cuenta", "bbva-cuenta-fecha-valor"],
          files: [FILES.ahorro],
        },
        {
          id: "myinvestor-cuenta",
          name: "MyInvestor cuenta",
          institution: "MyInvestor",
          iban: IBAN.myinvestor,
          openingDate: MYINVESTOR_FROM,
          openingBalanceCents: myInvestorOpening,
          openingSource: {
            kind: "independent",
            note: `Saldo de la app de MyInvestor antes del primer movimiento del extracto (${euros(myInvestorOpening)} €), apuntado a mano; no sale de saldos.json.`,
          },
          parsers: ["myinvestor"],
          files: [FILES.myinvestor],
        },
        {
          id: "bbva-pias",
          name: "BBVA PIAS",
          institution: "BBVA",
          openingDate: PIAS_FROM,
          openingBalanceCents: 0,
          openingSource: {
            kind: "unknown",
            note: "El extracto solo trae las aportaciones desde febrero de 2026; no se conoce el saldo previo; se deja 0.",
          },
          parsers: ["bbva-pias"],
          files: [FILES.pias],
          excludeFromVerify: {
            reason:
              "Su saldo es una valoración (aportaciones más rentabilidad): hacen falta apuntes de valoración para cuadrarlo.",
          },
        },
        {
          id: "efectivo",
          name: "Efectivo",
          openingDate: "2026-11-04",
          openingBalanceCents: 0,
          openingSource: {
            kind: "independent",
            note: "La cuenta de efectivo empieza con 0 € el 2026-11-04.",
          },
          excludeFromVerify: {
            reason:
              "No hay extracto: el saldo es lo que se apunta a mano y las retiradas de cajero que se confirman.",
          },
        },
      ],
    },
    null,
    2,
  )}\n`;
}

function saldos(personal: number, ahorro: number, myInvestor: number, pias: number) {
  return `${JSON.stringify(
    {
      "BBVA seguro de hogar": {
        tipo: "seguro",
        fecha: "2026-11-01",
        saldoCents: 0,
        origen: "manual",
        detalle: { reciboMensualCents: 2715 },
      },
      "BBVA hipoteca": {
        tipo: "deuda",
        fecha: "2026-11-01",
        saldoCents: 11250000,
        origen: "manual",
        detalle: { vencimiento: "2050-06-30", proximoPagoCents: 54820 },
      },
      "BBVA préstamo personal": {
        tipo: "deuda",
        fecha: "2026-11-01",
        saldoCents: 512340,
        origen: "manual",
        detalle: {
          vencimiento: "2029-08-31",
          proximoPagoCents: 17640,
          proximoRecibo: "2026-11-30",
        },
      },
      [FILES.myinvestor]: {
        cuenta: IBAN.myinvestor,
        tipo: "cuenta",
        fecha: "2026-11-01",
        saldoCents: myInvestor,
        origen: "manual",
      },
      [FILES.pias]: { tipo: "pias", fecha: "2026-11-01", saldoCents: pias, origen: "manual" },
      [FILES.ahorro]: {
        cuenta: IBAN.ahorro,
        tipo: "cuenta",
        fecha: "2026-11-01",
        saldoCents: ahorro,
        origen: "extracto",
      },
      [FILES.personal]: {
        cuenta: IBAN.personal,
        tipo: "cuenta",
        fecha: "2026-10-30",
        saldoCents: personal,
        origen: "extracto",
      },
    },
    null,
    2,
  )}\n`;
}

// ---------------------------------------------------------------------------------------------

export function build(): Record<string, string | Uint8Array> {
  // Cada vez desde la misma semilla: dos llamadas dan lo mismo.
  random = mulberry32(17);
  seq = 0;
  const personalRaw = personalRows();
  const ahorroRaw = ahorroRows(personalRaw);
  const personalOpening = 385210;
  const ahorroOpening = 61250;
  const myInvestorOpening = 1250;
  const personal = withBalances(personalRaw, personalOpening);
  const ahorro = withBalances(ahorroRaw, ahorroOpening);
  const pias = piasRows(personalRaw);
  const mi = myInvestorRows(personalRaw);
  const last = (rows: ReturnType<typeof withBalances>) =>
    (rows.at(-1) as (typeof rows)[number]).balanceAfterCents;
  const miBalance = myInvestorOpening + mi.reduce((s, r) => s + r.amountCents, 0);
  const piasValue = Math.round(pias.reduce((s, r) => s + r.amountCents, 0) * 1.034);
  return {
    [FILES.personal]: bbvaAccountXlsx(personal),
    [FILES.ahorro]: bbvaAccountXlsx(ahorro),
    [FILES.pias]: piasXlsx(pias),
    [FILES.myinvestor]: myInvestorCsv(mi),
    "manifest.json": manifest(personal, ahorro, personalOpening, ahorroOpening, myInvestorOpening),
    "saldos.json": saldos(last(personal), last(ahorro), miBalance, piasValue),
    "enable-banking/bbva-personal-con-saldo.json": enableBanking(personal, true),
    "enable-banking/bbva-personal-sin-saldo.json": enableBanking(personal, false),
    "notificaciones/notificaciones.json": notifications(),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  for (const [name, data] of Object.entries(build())) {
    const path = join(OUT, name);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, data);
  }
  console.log(`Escrito en ${OUT}`);
}
