import { dayName, formatCents, monthName } from "@finanzas/panel";
import type { BillRow } from "@finanzas/schema";
import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import { FilaRecibo } from "./FilaRecibo";

/** `date` + `n` días (UTC: sin saltos de hora). */
export function addDaysIso(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const WEEKDAYS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"] as const;
/** Semanas de la rejilla (6 × 7 = 42 días). */
const CELLS = 42;
/** Cargos que caben en una celda antes del «+N más». */
const MAX_IN_CELL = 2;

/** El lunes de la semana que contiene el día 1 del mes. */
export function gridStart(month: string): string {
  const first = `${month}-01`;
  const weekday = new Date(`${first}T12:00:00Z`).getUTCDay(); // 0 = domingo
  return addDaysIso(first, -((weekday + 6) % 7));
}

const dayOf = (r: BillRow) => r.paidOn ?? r.dueOn;

/**
 * El mes en una rejilla de 6 semanas (H7): hasta 2 cargos por día con «+N más», el día elegido
 * debajo y los días de después que caen antes de cobrar. Cada celda dice su contenido al lector de
 * pantalla; las flechas mueven el foco entre días.
 */
export function Calendar({
  month,
  today,
  rows,
  paydayOn,
  onOpen,
}: {
  month: string;
  today: string;
  rows: readonly BillRow[];
  /** La fecha de la nómina, para marcarla (si cae en la rejilla). */
  paydayOn: string | null;
  onOpen: (row: BillRow) => void;
}) {
  const days = useMemo(() => {
    const start = gridStart(month);
    return Array.from({ length: CELLS }, (_, i) => addDaysIso(start, i));
  }, [month]);
  const byDay = useMemo(() => {
    const map = new Map<string, BillRow[]>();
    for (const r of rows) {
      const d = dayOf(r);
      if (d) map.set(d, [...(map.get(d) ?? []), r]);
    }
    return map;
  }, [rows]);
  const initial = today.slice(0, 7) === month ? today : `${month}-01`;
  const [selected, setSelected] = useState(initial);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);

  const inMonth = rows.filter((r) => dayOf(r)?.startsWith(month));
  const paid = inMonth.filter((r) => r.status === "PAID");
  const left = inMonth.filter((r) => r.status === "PENDING" || r.status === "LATE");
  const sum = (list: BillRow[]) =>
    list.reduce(
      (a, r) => a + (r.status === "PAID" ? (r.paidCents ?? r.expectedCents) : r.expectedCents),
      0,
    );
  const summary = `En ${monthName(month)}: ${paid.length === 1 ? "1 cargo pagado" : `${paid.length} cargos pagados`} por ${formatCents(sum(paid))}, ${left.length === 1 ? "1 pendiente" : `${left.length} pendientes`} por ${formatCents(sum(left))}.`;

  const move = (i: number, e: KeyboardEvent) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (delta === undefined) return;
    const next = i + delta;
    if (next < 0 || next >= CELLS) return;
    e.preventDefault();
    setSelected(days[next] as string);
    cells.current[next]?.focus();
  };
  const dayRows = byDay.get(selected) ?? [];
  return (
    <section className="calendario" aria-label={`Calendario de ${monthName(month)}`}>
      <p className="sr-only">{summary}</p>
      <div className="cal-rejilla">
        {WEEKDAYS.map((w) => (
          <span key={w} className="cal-cab" aria-hidden="true">
            {w}
          </span>
        ))}
        {days.map((d, i) => {
          const list = byDay.get(d) ?? [];
          const outside = !d.startsWith(month);
          const isPay = d === paydayOn;
          // El nombre accesible empieza por lo que se ve (número, «Cobras», cargos, «+N más»).
          const visible = [
            Number(d.slice(8, 10)),
            isPay ? "Cobras" : null,
            ...list.slice(0, MAX_IN_CELL).map((r) => r.name),
            list.length > MAX_IN_CELL ? `+${list.length - MAX_IN_CELL} más` : null,
          ]
            .filter((x) => x !== null)
            .join(" ");
          const detail =
            list.length === 0
              ? "sin cargos"
              : list
                  .map((r) => `${r.name}, ${r.status === "PAID" ? "pagado" : "pendiente"}`)
                  .join("; ");
          const label = `${visible}. ${dayName(d)}${d === today ? ", hoy" : ""}${isPay ? ", cobras la nómina (estimada)" : ""}: ${detail}`;
          return (
            <button
              key={d}
              type="button"
              ref={(el) => {
                cells.current[i] = el;
              }}
              className={`cal-dia t${outside ? " fuera" : ""}`}
              aria-label={label}
              aria-pressed={d === selected}
              tabIndex={d === selected ? 0 : -1}
              onClick={() => setSelected(d)}
              onKeyDown={(e) => move(i, e)}
            >
              <span className="d">
                {Number(d.slice(8, 10))}
                {d === today && <i className="hoy-p" aria-hidden="true" />}
              </span>{" "}
              {isPay && <span className="cobro">Cobras </span>}
              {list.slice(0, MAX_IN_CELL).map((r) => (
                <span key={r.id} className="it" aria-hidden="true">
                  {r.name}{" "}
                </span>
              ))}
              {list.length > MAX_IN_CELL && (
                <span className="mas" aria-hidden="true">
                  +{list.length - MAX_IN_CELL} más
                </span>
              )}
            </button>
          );
        })}
      </div>
      <h3 className="tm">{dayName(selected)}</h3>
      {dayRows.length === 0 ? (
        <p className="vacio-txt">Sin cargos este día.</p>
      ) : (
        dayRows.map((r) => <FilaRecibo key={r.id} row={r} onOpen={onOpen} />)
      )}
    </section>
  );
}
