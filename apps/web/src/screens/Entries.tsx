import { dayName, ENTRY_TEXTS, lastDayOfMonth } from "@finanzas/panel";
import {
  AccountsResponse,
  CategoriesResponse,
  EntriesResponse,
  type EntrySummary,
} from "@finanzas/schema/api";
import { type CSSProperties, useEffect, useState } from "react";
import { useApi } from "../ApiContext";
import { downloadEntriesCsv, ENTRIES_CHANGED } from "../api";
import { categoryLabel } from "../CategoryPicker";
import { Cristal, Pildora } from "../cristal";
import { EntrySheet } from "../entries/EntrySheet";
import { Cabecera, Empty, Money, Status } from "../ui";
import { useLoad } from "../useLoad";
import { PorDecidir } from "./Review";

const STATUS_LABEL: Record<EntrySummary["status"], string> = {
  DRAFT: "Sin confirmar",
  PENDING_REVIEW: "En revisión",
  POSTED: "Confirmado",
  RECONCILED: "Comprobado con el banco",
};

const NO_FILTERS = {
  from: "",
  to: "",
  accountId: "",
  categoryId: "",
  status: "",
  q: "",
  excluded: "",
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * El periodo y la cuenta de la URL (`#/movimientos?desde=…&hasta=…&cuenta=…`); lo que no es una
 * fecha se ignora. La cuenta la pone Patrimonio al tocar una (013).
 */
function periodFromUrl(): { from: string; to: string; accountId: string } {
  const query = window.location.hash.split("?")[1] ?? "";
  const params = new URLSearchParams(query);
  const day = (name: string) => {
    const v = params.get(name) ?? "";
    return ISO_DAY.test(v) ? v : "";
  };
  return { from: day("desde"), to: day("hasta"), accountId: params.get("cuenta") ?? "" };
}

/** ¿La URL pide «Por decidir» abierto? (`#/movimientos?decidir=1`, 023). */
const decidirFromUrl = () =>
  new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("decidir") === "1";

/** Escribe los filtros en la URL sin recargar ni disparar `hashchange`. */
function writePeriodToUrl(from: string, to: string, accountId: string, decidir: boolean) {
  const params = new URLSearchParams();
  if (decidir) params.set("decidir", "1");
  if (from) params.set("desde", from);
  if (to) params.set("hasta", to);
  if (accountId) params.set("cuenta", accountId);
  const query = params.toString();
  const url = `${window.location.pathname}${window.location.search}#/movimientos${query ? `?${query}` : ""}`;
  window.history.replaceState(null, "", url);
}

/**
 * «Descargar CSV» (encargo 010, P4; H17): lo que ves, con los filtros puestos, para abrirlo en una
 * hoja de cálculo. Sin movimientos no hay nada que descargar.
 */
function BotonCsv({ filters, empty }: { filters: Record<string, string>; empty: boolean }) {
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "busy" }
    | { kind: "ok"; filename: string; rows: number }
    | { kind: "error"; text: string }
  >({ kind: "idle" });
  async function download() {
    setState({ kind: "busy" });
    try {
      const r = await downloadEntriesCsv(filters);
      setState({ kind: "ok", ...r });
    } catch (e) {
      setState({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  }
  return (
    <div className="csv-bloque">
      <Pildora mini disabled={empty || state.kind === "busy"} onClick={download}>
        Descargar CSV
      </Pildora>
      <p className="pie">
        {empty ? "No hay nada que descargar." : "El CSV lleva lo que ves, con los filtros puestos."}
      </p>
      {state.kind === "ok" && (
        <p role="status" className="pie">
          Descargado {state.filename} ({state.rows} {state.rows === 1 ? "fila" : "filas"}).
        </p>
      )}
      {state.kind === "error" && (
        <p role="alert" className="error">
          {state.text}
        </p>
      )}
    </div>
  );
}

/** Los movimientos de un día, con su cabecera (fecha y total del día). */
function porDias(entries: readonly EntrySummary[]) {
  const days: { date: string; total: number; entries: EntrySummary[] }[] = [];
  for (const e of entries) {
    const last = days[days.length - 1];
    if (last && last.date === e.effectiveDate) {
      last.entries.push(e);
      last.total += e.amountCents;
    } else {
      days.push({ date: e.effectiveDate, total: e.amountCents, entries: [e] });
    }
  }
  return days;
}

/** El mes `YYYY-MM` de un rango que es un mes natural entero; `""` si no lo es. */
function monthOf(from: string, to: string): string {
  return from && to && from.endsWith("-01") && to === lastDayOfMonth(from.slice(0, 7))
    ? from.slice(0, 7)
    : "";
}

/** La etiqueta de la categoría de una fila (o «Traspaso»), con su color si lo tiene. */
function Etiqueta({ e, name, color }: { e: EntrySummary; name: string; color: string | null }) {
  if (e.type === "TRANSFER") return <span className="etiqueta traspaso">Traspaso</span>;
  return (
    <span
      className={e.categoryId ? "etiqueta" : "etiqueta sin"}
      style={color ? ({ "--c": color } as CSSProperties) : undefined}
    >
      {name}
    </span>
  );
}

/**
 * Movimientos (014; sección del menú desde el 023): arriba «Por decidir», si hay algo; debajo, la
 * lista, del más reciente al más antiguo, separada por días con su fecha y su total.
 * Cada fila: comercio, categoría como etiqueta, cuenta e importe con su signo. Al tocar una se abre
 * su hoja, donde todo se edita. Filtros en una línea (cuenta, categoría, mes, buscar); las fechas
 * sueltas, el estado y el CSV, en «Más filtros».
 */
export function Entries() {
  const api = useApi();
  const [f, setF] = useState(() => ({ ...NO_FILTERS, ...periodFromUrl() }));
  const [decidir, setDecidir] = useState(decidirFromUrl);
  useEffect(
    () => writePeriodToUrl(f.from, f.to, f.accountId, decidir),
    [f.from, f.to, f.accountId, decidir],
  );
  const [open, setOpen] = useState<string | null>(null);
  const [extra, setExtra] = useState<{ entries: EntrySummary[]; cursor: string | null } | null>(
    null,
  );
  const [moreError, setMoreError] = useState<string | null>(null);
  const accounts = useLoad(() => api.get("/api/accounts", AccountsResponse), "accounts");
  const cats = useLoad(() => api.get("/api/categories", CategoriesResponse), "cats");
  const s = useLoad(() => {
    setExtra(null);
    return api.get("/api/entries", EntriesResponse, { ...f, limit: "100" });
  }, JSON.stringify(f));
  const { reload } = s;
  // Lo que cambia en la hoja o en «Por decidir» se ve aquí en el acto (023).
  useEffect(() => {
    window.addEventListener(ENTRIES_CHANGED, reload);
    return () => window.removeEventListener(ENTRIES_CHANGED, reload);
  }, [reload]);

  const categories = cats.data?.categories ?? [];
  const catOf = (id: string | null) => (id ? categories.find((c) => c.id === id) : undefined);
  const catName = (id: string | null) => (id ? (catOf(id)?.name ?? id) : "Sin categoría");
  const accName = (id: string) => accounts.data?.accounts.find((a) => a.id === id)?.name ?? id;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const month = monthOf(f.from, f.to);

  async function loadMore(cursor: string) {
    setMoreError(null);
    try {
      const r = await api.get("/api/entries", EntriesResponse, { ...f, limit: "100", cursor });
      setExtra((x) => ({ entries: [...(x?.entries ?? []), ...r.entries], cursor: r.nextCursor }));
    } catch (e) {
      setMoreError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="pantalla movimientos ancha">
      <Cabecera titulo="Movimientos">
        <Pildora mini href="#/importar">
          Importar un extracto
        </Pildora>
        <Pildora mini href="#/categorias">
          Categorías y reglas
        </Pildora>
      </Cabecera>
      <PorDecidir open={decidir} onOpen={setDecidir} />
      <Cristal className="filtros-mov">
        <div className="filtros-linea">
          <label>
            Cuenta
            <select value={f.accountId} onChange={set("accountId")}>
              <option value="">Todas</option>
              {accounts.data?.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Categoría
            <select value={f.categoryId} onChange={set("categoryId")}>
              <option value="">Todas</option>
              <option value="none">Sin categoría</option>
              {categories.map((c, _, all) => (
                <option key={c.id} value={c.id}>
                  {categoryLabel(c, all)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Mes
            <input
              type="month"
              value={month}
              onChange={(e) => {
                const m = e.target.value;
                setF({ ...f, from: m ? `${m}-01` : "", to: m ? lastDayOfMonth(m) : "" });
              }}
            />
          </label>
          <label className="buscar">
            Buscar <input type="search" value={f.q} onChange={set("q")} />
          </label>
        </div>
        <details className="mas-filtros">
          <summary>Más filtros</summary>
          <div className="filtros-linea">
            <label>
              Desde <input type="date" value={f.from} onChange={set("from")} />
            </label>
            <label>
              Hasta <input type="date" value={f.to} onChange={set("to")} />
            </label>
            <label>
              Estado
              <select value={f.status} onChange={set("status")}>
                <option value="">Todos</option>
                {Object.entries(STATUS_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="casilla">
              <input
                type="checkbox"
                checked={f.excluded === "1"}
                onChange={(e) => setF({ ...f, excluded: e.target.checked ? "1" : "" })}
              />
              Solo los que están fuera del análisis
            </label>
          </div>
          <BotonCsv filters={{ ...f }} empty={s.data !== null && s.data.entries.length === 0} />
        </details>
      </Cristal>
      <Status s={s} filas={6}>
        {({ entries, nextCursor }) => {
          const all = [...entries, ...(extra?.entries ?? [])];
          const next = extra ? extra.cursor : nextCursor;
          return all.length === 0 ? (
            <Cristal>
              <Empty>
                No hay movimientos con estos filtros. Importa un extracto desde «Importar».
              </Empty>
            </Cristal>
          ) : (
            <div className="dias">
              {porDias(all).map((day) => (
                <Cristal as="section" key={day.date} className="dia" aria-label={dayName(day.date)}>
                  <h3 className="dia-cab">
                    <span>{dayName(day.date)}</span>
                    <span className="dia-total">
                      <Money cents={day.total} movimiento />
                    </span>
                  </h3>
                  <ul className="dia-filas">
                    {day.entries.map((e) => (
                      <li key={e.id}>
                        <button
                          type="button"
                          className={`fila-mov t${e.excludedFromAnalysis ? " fuera" : ""}`}
                          data-testid="fila-mov"
                          onClick={() => setOpen(e.id)}
                        >
                          <span className="fm-n">{e.description}</span>
                          <span className="fm-s">
                            <Etiqueta
                              e={e}
                              name={catName(e.categoryId)}
                              color={catOf(e.categoryId)?.color ?? null}
                            />
                            <span>{accName(e.accountId)}</span>
                            {e.status !== "POSTED" && <span>{STATUS_LABEL[e.status]}</span>}
                            {e.origin === "NOTIFICATION" && <span>del móvil</span>}
                            {e.excludedFromAnalysis && (
                              <span className="marca-fuera">{ENTRY_TEXTS.excludedMark}</span>
                            )}
                          </span>
                          <span className="fm-v">
                            <Money cents={e.amountCents} movimiento />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </Cristal>
              ))}
              {next && <Pildora onClick={() => void loadMore(next)}>Cargar más</Pildora>}
              {moreError && (
                <p role="alert" className="error">
                  {moreError}
                </p>
              )}
            </div>
          );
        }}
      </Status>
      {open && (
        <EntrySheet
          entryId={open}
          categories={categories}
          accountName={accName}
          onClose={() => setOpen(null)}
          // La hoja avisa ella misma (`ENTRIES_CHANGED`): la lista, la zona y el menú la oyen.
          onChanged={() => undefined}
        />
      )}
    </section>
  );
}
