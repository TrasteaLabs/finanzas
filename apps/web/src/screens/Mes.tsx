import {
  ENTRIES_TEXTS,
  ENTRY_TEXTS,
  explainMonth,
  explainNormal,
  type MonthCategoryRow,
  monthDetailView,
} from "@finanzas/panel";
import { AccountsResponse, CategoriesResponse, MonthDetailResponse } from "@finanzas/schema/api";
import { useEffect, useState } from "react";
import { useApi } from "../ApiContext";
import { Cristal, Pildora } from "../cristal";
import { EntrySheet } from "../entries/EntrySheet";
import { Explica } from "../explica";
import { formatDate } from "../format";
import { Cabecera, Status } from "../ui";
import { useLoad } from "../useLoad";
import { Flujo } from "./home/Flujo";
import { GastoAno, slotClass } from "./home/Gasto";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** El mes de la URL (`#/mes?mes=2026-10`); sin él, el de hoy. */
function monthFromUrl(): string | undefined {
  const m = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("mes") ?? "";
  return MONTH.test(m) ? m : undefined;
}

/** La categoría que llega abierta (`#/mes?categoria=prestamos`, la ficha Préstamos de Inicio, 022). */
function categoryFromUrl(): string | null {
  return new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("categoria");
}

const goMonth = (m: string) => {
  window.location.hash = `#/mes?mes=${m}`;
};

/** Un movimiento del mes; `fuera`, atenuado como en Movimientos. Pulsarlo abre su hoja. */
function Movimiento({
  e,
  fuera = false,
  onEntry,
  accountName,
}: {
  e: MonthCategoryRow["entries"][number];
  fuera?: boolean;
  onEntry: (id: string) => void;
  accountName: (id: string) => string;
}) {
  return (
    <li>
      <button
        type="button"
        className={fuera ? "mc-mov t fuera" : "mc-mov t"}
        onClick={() => onEntry(e.id)}
      >
        <span className="d">{formatDate(e.date)}</span>
        <span className="n">
          {e.description}
          <span className="mc-veces"> · {accountName(e.accountId)}</span>
        </span>
        <span className="v">
          {e.value}
          {e.refund && <span className="mc-devuelto">{e.refund}</span>}
        </span>
      </button>
    </li>
  );
}

/** Una categoría: su fila con barra y, abierta, sus detalles, comercios y gastos. */
function Categoria({
  row,
  open,
  onToggle,
  onEntry,
  accountName,
}: {
  row: MonthCategoryRow;
  open: boolean;
  onToggle: () => void;
  onEntry: (id: string) => void;
  accountName: (id: string) => string;
}) {
  const pct = (v: number) => `${Math.min(1, v) * 100}%`;
  return (
    <li className={open ? "mc abierta" : "mc"}>
      <button
        type="button"
        className="mc-fila t"
        aria-expanded={open}
        onClick={onToggle}
        data-testid="mes-categoria"
      >
        <span className="mc-n">{row.name}</span>
        <span className="mc-v">{row.value}</span>
        <span className={row.cut ? "mc-barra cortada" : "mc-barra"} aria-hidden="true">
          <i
            className={row.categoryId === null ? "sin" : undefined}
            style={{ width: pct(row.part) }}
          />
          {row.mark !== null && <b style={{ left: pct(row.mark) }} />}
        </span>
        <span className="mc-s">{row.compare}</span>
        <span className="mc-flecha" aria-hidden="true" />
      </button>
      {open && (
        <div className="mc-detalle">
          <p className="mc-todos">
            <Pildora mini href={row.href} aria-label={`${ENTRIES_TEXTS.see}: ${row.name}`}>
              {ENTRIES_TEXTS.see}
            </Pildora>
          </p>
          {row.details.length > 1 && (
            <div className="mc-bloque">
              <h4>Por detalle</h4>
              <ul>
                {row.details.map((d) => (
                  <li key={d.key}>
                    <a href={d.href}>{d.name}</a>
                    <span className="v">{d.value}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="mc-bloque">
            <h4>Comercios</h4>
            <ul>
              {row.merchants.map((m) => (
                <li key={m.key}>
                  <span>
                    {m.name} <span className="mc-veces">· {m.count}</span>
                  </span>
                  <span className="v">{m.value}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="mc-bloque mc-movs">
            <h4>Movimientos</h4>
            <ul>
              {row.entries.map((e) => (
                <Movimiento key={e.id} e={e} onEntry={onEntry} accountName={accountName} />
              ))}
            </ul>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * El detalle del mes (014, `#/mes?mes=…`): «¿en qué se me ha ido?». El selector de mes, la cifra
 * con lo normal (la misma que «Gasto de <mes>» de Inicio), las categorías de mayor a menor con su
 * barra y su comparación y, al abrir una, sus comercios y movimientos (con lo devuelto a la vista).
 * Un movimiento abre la misma hoja que en Movimientos. Debajo, los 12 meses (024, antes en Inicio) y,
 * plegado, adónde fue el dinero.
 */
export function Mes() {
  const api = useApi();
  const [month] = useState(monthFromUrl);
  const [version, setVersion] = useState(0);
  const s = useLoad(
    () => api.get("/api/reports/month", MonthDetailResponse, month ? { month } : {}),
    `mes-${month ?? "hoy"}-${version}`,
  );
  const cats = useLoad(() => api.get("/api/categories", CategoriesResponse), "cats-mes");
  const accounts = useLoad(() => api.get("/api/accounts", AccountsResponse), "cuentas-mes");
  const [open, setOpen] = useState<string | null>(categoryFromUrl);
  // La categoría abierta va en la dirección: «Atrás» desde sus movimientos vuelve a ella (023).
  useEffect(() => {
    const params = new URLSearchParams();
    if (month) params.set("mes", month);
    if (open !== null) params.set("categoria", open);
    const query = params.toString();
    const url = `${window.location.pathname}${window.location.search}#/mes${query ? `?${query}` : ""}`;
    window.history.replaceState(null, "", url);
  }, [month, open]);
  const [entry, setEntry] = useState<string | null>(null);
  const view = s.data ? monthDetailView(s.data) : null;
  const accName = (id: string) => accounts.data?.accounts.find((a) => a.id === id)?.name ?? id;
  return (
    <section className="pantalla mes-detalle ancha">
      <Cabecera titulo={view?.title ?? "Gasto del mes"}>
        <Pildora mini href="#/inicio">
          Volver a Inicio
        </Pildora>
      </Cabecera>
      <Status s={s} filas={6}>
        {(d) => {
          const v = monthDetailView(d);
          const tonos = new Map<string, string>();
          for (const l of v.year?.legend ?? []) {
            if (l.categoryId !== null) tonos.set(l.categoryId, slotClass(l.slot));
          }
          return (
            <>
              <div className="mes-selector">
                <Pildora
                  mini
                  aria-label="Mes anterior"
                  disabled={v.previous === null}
                  onClick={() => v.previous && goMonth(v.previous)}
                >
                  <span aria-hidden="true">‹</span>
                </Pildora>
                <label>
                  <span className="sr-only">Mes</span>
                  <select value={d.month} onChange={(e) => goMonth(e.target.value)}>
                    {!d.months.includes(d.month) && <option value={d.month}>{d.month}</option>}
                    {v.options.map((o) => (
                      <option key={o.month} value={o.month}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <Pildora
                  mini
                  aria-label="Mes siguiente"
                  disabled={v.next === null}
                  onClick={() => v.next && goMonth(v.next)}
                >
                  <span aria-hidden="true">›</span>
                </Pildora>
              </div>
              <div className="mes-cifra">
                <div className="ex-zona">
                  <span className="que ex-tit">
                    {v.range}
                    <Explica e={explainMonth(d)} cubre />
                  </span>
                  <span className="mes-v grande" data-testid="mes-total">
                    {v.total}
                  </span>
                </div>
                {v.normal && (
                  <span className="pie ex-tit">
                    {v.normal}
                    <Explica e={explainNormal(d)} />
                  </span>
                )}
                {v.incomeHref === null ? (
                  <span className="pie">{v.income}</span>
                ) : (
                  <a className="pie mes-entro" href={v.incomeHref}>
                    {v.income}
                  </a>
                )}
              </div>
              <Cristal as="section" aria-labelledby="mes-cats-t" className="mes-cats">
                <h3 id="mes-cats-t">En qué se ha ido</h3>
                {v.empty ? (
                  <p className="vacio-txt">{v.empty}</p>
                ) : (
                  <ul className="mc-lista">
                    {v.rows.map((r) => (
                      <Categoria
                        key={r.key}
                        row={r}
                        open={open === r.key}
                        onToggle={() => setOpen(open === r.key ? null : r.key)}
                        onEntry={setEntry}
                        accountName={accName}
                      />
                    ))}
                  </ul>
                )}
              </Cristal>
              {v.year && <GastoAno chart={v.year} mes={d.month} />}
              {v.excluded.length > 0 && (
                <Cristal as="section" aria-labelledby="mes-fuera-t" className="mes-cats">
                  <h3 id="mes-fuera-t">{ENTRY_TEXTS.excludedMark}</h3>
                  <p className="pie">{ENTRY_TEXTS.excludedList}</p>
                  <div className="mc-bloque mc-movs">
                    <ul>
                      {v.excluded.map((e) => (
                        <Movimiento
                          key={e.id}
                          e={e}
                          fuera
                          onEntry={setEntry}
                          accountName={accName}
                        />
                      ))}
                    </ul>
                  </div>
                </Cristal>
              )}
              <Flujo version={`${d.period.from}-${version}`} month={d.month} tonos={tonos} />
            </>
          );
        }}
      </Status>
      {entry && (
        <EntrySheet
          entryId={entry}
          categories={cats.data?.categories ?? []}
          accountName={accName}
          onClose={() => setEntry(null)}
          onChanged={() => setVersion((n) => n + 1)}
        />
      )}
    </section>
  );
}
