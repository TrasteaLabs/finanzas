import {
  createEntriesList,
  dayName,
  ENTRIES_TEXTS,
  ENTRY_STATUS_TEXTS,
  ENTRY_TEXTS,
  type EntriesListState,
  type EntryFilters,
  entriesHref,
  entriesSummary,
  entryDays,
  entryMarks,
  filterTags,
  hasEntryFilters,
  maskText,
  monthFilter,
  NO_ENTRY_FILTERS,
  readEntriesHref,
  wholeMonth,
} from "@finanzas/panel";
import {
  AccountsResponse,
  CategoriesResponse,
  EntriesResponse,
  type EntrySummary,
  type EntryTotals,
} from "@finanzas/schema/api";
import { type CSSProperties, useCallback, useEffect, useMemo, useState } from "react";
import { useApi } from "../ApiContext";
import { downloadEntriesCsv, ENTRIES_CHANGED } from "../api";
import { categoryLabel } from "../CategoryPicker";
import { conexion } from "../conexion";
import { Cristal, Pildora } from "../cristal";
import { EntrySheet } from "../entries/EntrySheet";
import { Cabecera, Empty, Money, Status } from "../ui";
import { useLoad } from "../useLoad";
import { PorDecidir } from "./Review";

/** Lo que se espera a que se deje de escribir antes de buscar (ms). */
const ESPERA_MS = 250;

/**
 * Los filtros viven en la dirección (`#/movimientos?desde=…&categoria=…`, 023): se llega ya filtrado
 * desde una cifra y se puede volver. Escribirlos no recarga ni dispara `hashchange`.
 */
function writeUrl(filters: EntryFilters, decidir: boolean) {
  const { pathname, search } = window.location;
  window.history.replaceState(null, "", `${pathname}${search}${entriesHref(filters, decidir)}`);
}

type Lista = EntriesListState<EntrySummary, EntryTotals>;

/** La lista por páginas: vuelve a empezar al cambiar los filtros y no se vacía al recargar. */
function useMovimientos(filters: EntryFilters) {
  const api = useApi();
  const [estado, setEstado] = useState<Lista | null>(null);
  const lista = useMemo(
    () =>
      createEntriesList<EntrySummary, EntryTotals>(
        (f, page) =>
          api.get("/api/entries", EntriesResponse, {
            ...f,
            limit: String(page.limit),
            ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
          }),
        setEstado,
      ),
    [api],
  );
  useEffect(() => {
    void lista.load(filters);
  }, [lista, filters]);
  // Lo que cambia en la hoja o en «Por decidir», y al volver el servidor, se vuelve a pedir en su
  // sitio: sin vaciar la lista ni volver a los primeros 100.
  useEffect(() => {
    const reload = () => void lista.reload();
    window.addEventListener(ENTRIES_CHANGED, reload);
    const quitar = conexion.alVolver(reload);
    return () => {
      window.removeEventListener(ENTRIES_CHANGED, reload);
      quitar();
    };
  }, [lista]);
  return { lista, estado };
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
 * Movimientos (014; sección del menú desde el 023): arriba «Por decidir», si hay algo; debajo, los
 * filtros (cuenta, categoría, mes, buscar; lo demás y el CSV, en «Más filtros»), lo que está puesto
 * con su ✕ y lo que suma, y la lista, del más reciente al más antiguo, por días. Al tocar un
 * movimiento se abre su hoja, donde todo se edita. Los filtros, el total y lo que cuenta cada día
 * salen de `@finanzas/panel`, lo mismo que en el móvil.
 */
export function Entries() {
  const api = useApi();
  const [f, setF] = useState(() => readEntriesHref(window.location.hash).filters);
  const [decidir, setDecidir] = useState(() => readEntriesHref(window.location.hash).decide);
  /** Lo que se está escribiendo en «Buscar». */
  const [busca, setBusca] = useState(f.q);
  useEffect(() => writeUrl(f, decidir), [f, decidir]);
  // «Movimientos» del menú estando ya aquí: la dirección cambia y los filtros, con ella.
  useEffect(() => {
    const on = () => {
      if (window.location.hash.split("?")[0] !== "#/movimientos") return;
      const { filters, decide } = readEntriesHref(window.location.hash);
      setF((antes) => (entriesHref(antes) === entriesHref(filters) ? antes : filters));
      setBusca(filters.q);
      setDecidir(decide);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // Se busca al dejar de escribir, no con cada letra.
  useEffect(() => {
    const q = busca.trim();
    if (q === f.q) return;
    const id = setTimeout(() => setF({ ...f, q }), ESPERA_MS);
    return () => clearTimeout(id);
  }, [busca, f]);
  const [open, setOpen] = useState<string | null>(null);
  const accounts = useLoad(() => api.get("/api/accounts", AccountsResponse), "accounts");
  const cats = useLoad(() => api.get("/api/categories", CategoriesResponse), "cats");
  const { lista, estado } = useMovimientos(f);
  const reload = useCallback(() => void lista.reload(), [lista]);

  const categories = cats.data?.categories ?? [];
  const catOf = (id: string | null) => (id ? categories.find((c) => c.id === id) : undefined);
  const catName = (id: string | null) =>
    id ? (catOf(id)?.name ?? id) : ENTRIES_TEXTS.uncategorized;
  const accOf = (id: string) => accounts.data?.accounts.find((a) => a.id === id);
  const accName = (id: string) => accOf(id)?.name ?? id;
  /** Cambia filtros; si toca lo que se busca, también lo escrito. */
  const poner = (cambio: Partial<EntryFilters>) => {
    if (cambio.q !== undefined) setBusca(cambio.q);
    setF({ ...f, q: busca.trim(), ...cambio });
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    poner({ [k]: e.target.value });
  const quitar = () => poner(NO_ENTRY_FILTERS);
  const month = wholeMonth(f.from, f.to);
  const filtrado = hasEntryFilters(f);
  const etiquetas = filterTags(f, {
    account: accName,
    category: (id) => {
      const c = catOf(id);
      return c ? categoryLabel(c, categories) : id;
    },
  });
  const listo = estado?.phase === "ready";
  const suma =
    filtrado && estado?.totals ? entriesSummary(estado.totals, f, accOf(f.accountId)) : null;
  // Con filtros nuevos se sigue viendo lo de antes, apagado, hasta que llega lo suyo.
  const pidiendo = estado?.phase === "loading" ? "pidiendo" : undefined;
  const cargado = estado && (listo || estado.entries.length > 0) ? estado : null;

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
              onChange={(e) => poner(monthFilter(e.target.value))}
            />
          </label>
          <label className="buscar">
            {ENTRIES_TEXTS.search}{" "}
            <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} />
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
              Tipo
              <select value={f.flow} onChange={set("flow")}>
                <option value="">Todos</option>
                {Object.entries(ENTRIES_TEXTS.flows).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Estado
              <select value={f.status} onChange={set("status")}>
                <option value="">Todos</option>
                {Object.entries(ENTRY_STATUS_TEXTS).map(([value, label]) => (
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
                onChange={(e) => poner({ excluded: e.target.checked ? "1" : "" })}
              />
              Solo los que están fuera del análisis
            </label>
          </div>
          <BotonCsv filters={{ ...f }} empty={listo && estado.entries.length === 0} />
        </details>
        {etiquetas.length > 0 && (
          <ul className="filtros-puestos" aria-label="Filtros puestos">
            {etiquetas.map((e) => (
              <li key={e.key}>
                <Pildora
                  mini
                  icono="close"
                  aria-label={`Quitar el filtro ${e.label}`}
                  onClick={() => poner(e.clear)}
                >
                  {e.label}
                </Pildora>
              </li>
            ))}
            <li>
              <button type="button" className="enlace" onClick={quitar}>
                {ENTRIES_TEXTS.clear}
              </button>
            </li>
          </ul>
        )}
      </Cristal>
      {suma && (
        <Cristal
          as="section"
          aria-label="Total de lo filtrado"
          {...(pidiendo ? { className: pidiendo } : {})}
        >
          <dl className="total-filtrado" data-testid="total-filtrado">
            {suma.figures.map((x) => (
              <div key={x.key}>
                <dt>{x.label}</dt>
                <dd>{x.value}</dd>
              </div>
            ))}
          </dl>
          <p className="pie" role="status">
            {suma.count}
            {suma.note && `. ${suma.note}`}
          </p>
        </Cristal>
      )}
      <Status
        s={{ data: cargado, error: estado?.phase === "error" ? estado.error : null, reload }}
        filas={6}
      >
        {({ entries, next, busy, error }) =>
          entries.length === 0 ? (
            <Cristal>
              {filtrado ? (
                <Empty acciones={<Pildora onClick={quitar}>{ENTRIES_TEXTS.clear}</Pildora>}>
                  {ENTRIES_TEXTS.noneFiltered}
                </Empty>
              ) : (
                <Empty acciones={<Pildora href="#/importar">Importar un extracto</Pildora>}>
                  {ENTRIES_TEXTS.none}
                </Empty>
              )}
            </Cristal>
          ) : (
            <Cristal className={pidiendo ? `dias ${pidiendo}` : "dias"}>
              {entryDays(entries).map((day) => (
                <section key={day.date} aria-label={dayName(day.date)}>
                  <h3 className="dia-cab">
                    <span>{dayName(day.date)}</span>
                    {/* Con un solo movimiento, su total ya está en la fila (024). */}
                    {day.total !== null && day.entries.length > 1 && (
                      <span className="dia-total">
                        <Money cents={day.total} movimiento />
                      </span>
                    )}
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
                          <span className="fm-n">{maskText(e.description)}</span>
                          <span className="fm-s">
                            <Etiqueta
                              e={e}
                              name={catName(e.categoryId)}
                              color={catOf(e.categoryId)?.color ?? null}
                            />
                            <span>{accName(e.accountId)}</span>
                            {entryMarks(e).map((marca) => (
                              <span
                                key={marca}
                                className={
                                  marca === ENTRY_TEXTS.excludedMark ? "marca-fuera" : undefined
                                }
                              >
                                {marca}
                              </span>
                            ))}
                          </span>
                          <span className="fm-v">
                            <Money cents={e.amountCents} movimiento />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {next !== null && (
                <Pildora disabled={busy} onClick={() => void lista.more()}>
                  {ENTRIES_TEXTS.more}
                </Pildora>
              )}
              {error !== null && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
            </Cristal>
          )
        }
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
