/**
 * Dos cuadros de amortización **inventados y calculados aparte** (con un cálculo decimal de coma
 * fija independiente del motor, no con `buildSchedule`), para comprobarlo fila a fila. Ninguna cifra
 * es de un préstamo real.
 *
 * - A: 12.000,00 € a 24 cuotas al 3 %, base 30/360, fin de mes con día hábil anterior y periodo de
 *   ajuste dentro de la primera cuota (de la firma, el 10/12/2025, a la primera cuota: 51 días
 *   naturales sobre 365). Cuota 515,77 €; la última se ajusta.
 * - B: 1.000,00 € a 12 cuotas sin interés, el día 5 de cada mes. Cuota 83,34 €; la última, 83,26 €.
 */
import type { LoanTerms, ScheduleRow } from "@finanzas/schema";

/** `[n, dueOn, paymentCents, principalCents, interestCents, pendingCents]`. */
type Tuple = readonly [number, string, number, number, number, number];

const rowsOf = (tuples: readonly Tuple[]): ScheduleRow[] =>
  tuples.map(([n, dueOn, paymentCents, principalCents, interestCents, pendingCents]) => ({
    n,
    dueOn,
    paymentCents,
    principalCents,
    interestCents,
    pendingCents,
  }));

export const TERMS_A: LoanTerms = {
  principalCents: 1_200_000,
  signedOn: "2025-12-10",
  firstDueOn: "2026-01-31",
  termMonths: 24,
  rateE6: 30_000,
  dueRule: "EOM",
  dueDay: null,
  businessDay: "PREVIOUS",
  dayCount: "30_360",
  adjustment: "WITH_FIRST",
};

export const ROWS_A: ScheduleRow[] = rowsOf([
  [1, "2026-01-30", 51577, 46547, 5030, 1153453],
  [2, "2026-02-27", 51577, 48693, 2884, 1104760],
  [3, "2026-03-31", 51577, 48815, 2762, 1055945],
  [4, "2026-04-30", 51577, 48937, 2640, 1007008],
  [5, "2026-05-29", 51577, 49059, 2518, 957949],
  [6, "2026-06-30", 51577, 49182, 2395, 908767],
  [7, "2026-07-31", 51577, 49305, 2272, 859462],
  [8, "2026-08-31", 51577, 49428, 2149, 810034],
  [9, "2026-09-30", 51577, 49552, 2025, 760482],
  [10, "2026-10-30", 51577, 49676, 1901, 710806],
  [11, "2026-11-30", 51577, 49800, 1777, 661006],
  [12, "2026-12-31", 51577, 49924, 1653, 611082],
  [13, "2027-01-29", 51577, 50049, 1528, 561033],
  [14, "2027-02-26", 51577, 50174, 1403, 510859],
  [15, "2027-03-31", 51577, 50300, 1277, 460559],
  [16, "2027-04-30", 51577, 50426, 1151, 410133],
  [17, "2027-05-31", 51577, 50552, 1025, 359581],
  [18, "2027-06-30", 51577, 50678, 899, 308903],
  [19, "2027-07-30", 51577, 50805, 772, 258098],
  [20, "2027-08-31", 51577, 50932, 645, 207166],
  [21, "2027-09-30", 51577, 51059, 518, 156107],
  [22, "2027-10-29", 51577, 51187, 390, 104920],
  [23, "2027-11-30", 51577, 51315, 262, 53605],
  [24, "2027-12-31", 53739, 53605, 134, 0],
]);

export const TERMS_B: LoanTerms = {
  principalCents: 100_000,
  signedOn: "2026-01-05",
  firstDueOn: "2026-02-05",
  termMonths: 12,
  rateE6: 0,
  dueRule: "DAY",
  dueDay: 5,
  businessDay: "NONE",
  dayCount: "30_360",
  adjustment: "NONE",
};

export const ROWS_B: ScheduleRow[] = rowsOf([
  [1, "2026-02-05", 8334, 8334, 0, 91666],
  [2, "2026-03-05", 8334, 8334, 0, 83332],
  [3, "2026-04-05", 8334, 8334, 0, 74998],
  [4, "2026-05-05", 8334, 8334, 0, 66664],
  [5, "2026-06-05", 8334, 8334, 0, 58330],
  [6, "2026-07-05", 8334, 8334, 0, 49996],
  [7, "2026-08-05", 8334, 8334, 0, 41662],
  [8, "2026-09-05", 8334, 8334, 0, 33328],
  [9, "2026-10-05", 8334, 8334, 0, 24994],
  [10, "2026-11-05", 8334, 8334, 0, 16660],
  [11, "2026-12-05", 8334, 8334, 0, 8326],
  [12, "2027-01-05", 8326, 8326, 0, 0],
]);
