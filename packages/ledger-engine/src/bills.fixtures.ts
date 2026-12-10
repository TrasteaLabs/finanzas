/**
 * Un libro **inventado** de 16 meses (agosto de 2025 a noviembre de 2026) para probar Recibos
 * (encargo 007). Ni los comercios ni los importes son reales: solo tienen los mismos *tipos* que
 * los de la spec (luz, teléfono, seguro, agua, gimnasio, suscripciones, traspaso fijo, compras de
 * tarjeta, una financiación terminada, un alquiler antiguo) y los dos formatos de texto del banco.
 * Hoy es `BILLS_TODAY`.
 */
import { billKey, type Charge, type Cobro, isDirectDebit } from "./bills";

export const BILLS_TODAY = "2026-11-15";

let nextId = 0;

function charge(
  date: string,
  amountCents: number,
  description: string,
  kind: Charge["kind"] = "BILL",
): Charge {
  nextId += 1;
  return {
    entryId: `e${nextId}`,
    date,
    amountCents,
    key: billKey(description),
    accountId: "bbva",
    kind,
    directDebit: isDirectDebit(description),
    name: description,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Un cargo por mes desde ago-2025 hasta nov-2026 (o hasta `last`), en el día `day`. */
function monthly(
  day: number,
  amounts: number[] | ((i: number) => number),
  descriptions: string[],
  opts: { from?: number; count?: number; kind?: Charge["kind"] } = {},
): Charge[] {
  const from = opts.from ?? 0;
  const count = opts.count ?? 16 - from;
  const out: Charge[] = [];
  for (let i = from; i < from + count; i++) {
    const month = 7 + i; // 0 = agosto de 2025 (mes 8)
    const year = 2025 + Math.floor(month / 12);
    const date = `${year}-${pad((month % 12) + 1)}-${pad(day)}`;
    const cents =
      typeof amounts === "function" ? amounts(i) : (amounts[i % amounts.length] as number);
    out.push(charge(date, cents, descriptions[i % descriptions.length] as string, opts.kind));
  }
  return out;
}

/** Cargos cada `gap` días (patrón de saltos que se repite). */
function every(
  start: string,
  gaps: number[],
  amounts: number[],
  description: string,
  count: number,
): Charge[] {
  const out: Charge[] = [];
  let ms = Date.parse(`${start}T00:00:00Z`);
  for (let i = 0; i < count; i++) {
    out.push(
      charge(
        new Date(ms).toISOString().slice(0, 10),
        amounts[i % amounts.length] as number,
        description,
      ),
    );
    ms += (gaps[i % gaps.length] as number) * 86_400_000;
  }
  return out;
}

/** Luz: mensual, domiciliada, importe variable. Los dos formatos del banco y un cambio de forma jurídica. */
export const LUZ = monthly(
  12,
  [4800, 5200, 6100, 7900, 7400, 6900, 6000, 5100, 4700, 4500, 4900, 5300, 5600, 6200, 6600, 5900],
  ["ADEUDO RECIBO LUZ DEL SUR SA Nº 83921746", "ADEUDOS // RECIBOS // LUZ DEL SUR SLU"],
);

/** Teléfono: mensual, fijo, dos subidas (de 35,90 a 39,90 y a 42,90 en el último mes). */
export const TELEFONO = monthly(
  26,
  (i) => (i < 6 ? 3590 : i < 14 ? 3990 : 4290),
  ["RECIBO MOVITEL TELECOM SA", "Adeudo MOVITEL TELECOM SLU"],
  { count: 15 },
);

/** Seguro: trimestral, fijo, domiciliado. */
export const SEGURO = [
  charge("2025-08-20", 8500, "ADEUDO SEGUROS AURORA SA POLIZA 55120993"),
  charge("2025-11-20", 8500, "ADEUDOS // SEGUROS AURORA SA POLIZA"),
  charge("2026-02-20", 8500, "ADEUDO SEGUROS AURORA SA POLIZA 55120993"),
  charge("2026-05-20", 8500, "ADEUDOS // SEGUROS AURORA SA POLIZA"),
  charge("2026-08-20", 8500, "ADEUDO SEGUROS AURORA SA POLIZA 55120993"),
];

/** Agua: bimestral, domiciliada, importe variable. Nov-2026 (día 8) aún no ha llegado. */
export const AGUA = [
  ["2025-09-08", 2400],
  ["2025-11-08", 3100],
  ["2026-01-08", 3900],
  ["2026-03-08", 2800],
  ["2026-05-08", 3500],
  ["2026-07-08", 2600],
  ["2026-09-08", 3300],
].map(([date, cents]) => charge(date as string, cents as number, "RECIBO AGUAS DEL VALLE SA"));

/** Gimnasio: mensual, fijo, domiciliado. */
export const GIMNASIO = monthly(1, [3500], ["RECIBO GIMNASIO FORMA SL"]);

/** Dos suscripciones del mismo comercio, con importes distintos, pagadas con tarjeta. */
export const SUSCRIPCIONES = [
  ...monthly(9, [999], ["PAGO TARJETA STREAMFLIX"]),
  ...monthly(9, [1499], ["COMPRA TARJ 4B 1234 STREAMFLIX"]),
];

/** Traspaso fijo a otra cuenta propia. */
export const TRASPASO = monthly(5, [20000], ["TRASPASO A CUENTA AHORRO"], { kind: "OWN_TRANSFER" });

/** Compras de tarjeta que NO son recibos: súper (cada pocos días), gasolina, pádel (casi mensual, importes distintos). */
export const SUPER = every(
  "2025-08-03",
  [3, 5, 4, 6, 2],
  [2310, 5470, 1890, 7230, 3450, 6120, 2780, 4390, 1560, 8010, 3920, 2640],
  "COMPRA TARJ 4B 5521 SUPERMERCADOS NORTE SA",
  110,
);
export const GASOLINA = every(
  "2025-08-10",
  [17],
  [4200, 5100, 3800, 6050, 4700, 3300, 5600],
  "COMPRA TARJ 4B 5521 ESTACION SERVICIO RUTA",
  26,
);
export const PADEL = every(
  "2025-08-14",
  [28, 31, 33, 29, 30],
  [1200, 1850, 950, 2400, 1500, 3100, 780, 2050, 1330, 2650, 1120, 1700],
  "COMPRA TARJ 4B 5521 CLUB PADEL CENTRO",
  15,
);

/** Una financiación que terminó en julio y un alquiler antiguo: no son recibos vivos. */
export const FINANCIACION = monthly(14, [4900], ["ADEUDO FINANCIERA ZETA SA CONTRATO 7781234"], {
  count: 12,
});
export const ALQUILER = monthly(1, [60000], ["TRANSFERENCIA ALQUILER PISO CALLE ALTA"], {
  count: 3,
});

/** Todos los cargos del libro inventado. */
export const BILLS_LEDGER: Charge[] = [
  ...LUZ,
  ...TELEFONO,
  ...SEGURO,
  ...AGUA,
  ...GIMNASIO,
  ...SUSCRIPCIONES,
  ...TRASPASO,
  ...SUPER,
  ...GASOLINA,
  ...PADEL,
  ...FINANCIACION,
  ...ALQUILER,
];

/**
 * Cobros de la nómina de la cuenta personal: a fin de mes (último día hábil) hasta julio de 2026,
 * con una paga extra a mitad de junio, y desde el cambio de trabajo, a primeros de mes.
 */
export const NOMINA_COBROS: Cobro[] = [
  { date: "2025-08-29", amountCents: 210000 },
  { date: "2025-09-30", amountCents: 210000 },
  { date: "2025-10-31", amountCents: 210000 },
  { date: "2025-11-28", amountCents: 210000 },
  { date: "2025-12-31", amountCents: 210000 },
  { date: "2026-01-30", amountCents: 210000 },
  { date: "2026-02-27", amountCents: 210000 },
  { date: "2026-03-31", amountCents: 210000 },
  { date: "2026-04-30", amountCents: 210000 },
  { date: "2026-05-29", amountCents: 210000 },
  { date: "2026-06-15", amountCents: 105000 },
  { date: "2026-06-30", amountCents: 210000 },
  { date: "2026-07-31", amountCents: 210000 },
  { date: "2026-10-06", amountCents: 230000 },
  { date: "2026-11-06", amountCents: 230000 },
];
