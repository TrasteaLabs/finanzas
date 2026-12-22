import {
  BILL_TEXTS,
  type BillTab,
  billsRange,
  billTabFromParam,
  billTabs,
  dayName,
  explainBills,
  formatCents,
  inBillTab,
  monthTitle,
  noBillsMonthText,
  shiftMonth,
  shortDate,
  showsFree,
} from "@finanzas/panel";
import type { BillRow, BillsMonth, Category } from "@finanzas/schema";
import { CategoriesResponse } from "@finanzas/schema/api";
import { useCallback, useState } from "react";
import { useApi } from "../ApiContext";
import { getBills, undoAction } from "../api";
import {
  Aviso,
  Banda,
  Cifra,
  Cristal,
  Esqueleto,
  EstadoCentro,
  LineaDatos,
  Pildora,
} from "../cristal";
import { Explica } from "../explica";
import { Cabecera } from "../ui";
import { useLoad } from "../useLoad";
import { BillSheet } from "./bills/BillSheet";
import { Calendar } from "./bills/Calendar";
import { FilaRecibo } from "./bills/FilaRecibo";
import { FreeSheet } from "./bills/FreeSheet";
import { Proposals } from "./bills/Proposals";
import { BarraPagado } from "./Worth";

/** Meses de historial que hacen falta para que se vea qué se repite (H1). */
const MIN_MONTHS = 3;

const madridTime = (iso: string): string =>
  new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

type Open = { kind: "bill"; row: BillRow } | { kind: "free" } | { kind: "proposals" } | null;

/** Un grupo de la lista: título, lo pagado/queda y sus filas (nada si no hay filas). */
function Grupo({
  titulo,
  sub,
  nota,
  rows,
  onOpen,
}: {
  titulo: string;
  sub?: string;
  nota?: string;
  rows: readonly BillRow[];
  onOpen: (r: BillRow) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <Cristal as="section" aria-label={titulo} className="grupo-r">
      <div className="g-cab">
        <h3>{titulo}</h3>
        {sub && <span className="bm">{sub}</span>}
      </div>
      {nota && <p className="nota">{nota}</p>}
      <div>
        {rows.map((r) => (
          <FilaRecibo key={r.id} row={r} onOpen={onOpen} />
        ))}
      </div>
    </Cristal>
  );
}

const total = (rows: readonly BillRow[], f: (r: BillRow) => boolean) =>
  rows
    .filter(f)
    .reduce(
      (a, r) => a + (r.status === "PAID" ? (r.paidCents ?? r.expectedCents) : r.expectedCents),
      0,
    );

/** La tarjeta «Libre hasta la nómina»: la cifra o, si falta algo, qué falta y el siguiente paso. */
function LibreCard({ m, onOpen }: { m: BillsMonth; onOpen: () => void }) {
  const { free, payday } = m;
  let cuerpo: React.ReactNode;
  if (!payday) {
    cuerpo = (
      <>
        <p className="l-sub">{BILL_TEXTS.noPayday}</p>
        <span className="pildora t prim mini">Elegir mi nómina</span>
      </>
    );
  } else if (!free) {
    cuerpo = (
      <>
        <p className="l-sub">{BILL_TEXTS.noBalance}</p>
        <span className="l-sub">Cobras el {dayName(payday.on)} (estimada).</span>
      </>
    );
  } else {
    cuerpo = (
      <>
        <span className="l-cifra">
          {free.freeCents < 0
            ? `Te faltan ${formatCents(-free.freeCents)}`
            : formatCents(free.freeCents)}
        </span>
        <span className="l-sub">
          {payday.late
            ? `La nómina se retrasa: esperaba cobrar el ${dayName(payday.on)}`
            : `${free.freeCents < 0 ? "hasta" : "hasta que cobres"} el ${dayName(payday.on)} (estimada)`}
          {" · "}
          {free.count === 1 ? "1 pago pendiente" : `${free.count} pagos pendientes`}
        </span>
        {free.accountName && (
          <span className="l-sub">Mira solo {free.accountName}, donde cobras.</span>
        )}
      </>
    );
  }
  return (
    <button type="button" className="cristal tarjeta libre t" onClick={onOpen}>
      <span className="t-cab">
        <h3>{BILL_TEXTS.free}</h3>
      </span>
      {cuerpo}
    </button>
  );
}

/** La pestaña de la URL (`#/recibos?ver=suscripciones`). */
const tabFromUrl = (): BillTab =>
  billTabFromParam(new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("ver"));

/** El recibo que pide la URL (`#/recibos?recibo=<id>`), abierto si está entre las filas del mes. */
function openFromUrl(m: BillsMonth): Open {
  const id = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("recibo");
  const row = [...m.bills, ...m.loans, ...m.own, ...m.upcoming].find((r) => r.id === id);
  return row ? { kind: "bill", row } : null;
}

/** Al cerrar la hoja se quita `recibo` de la URL, para que recargar no la reabra. */
function forgetBill() {
  const params = new URLSearchParams(window.location.hash.split("?")[1] ?? "");
  if (!params.has("recibo")) return;
  params.delete("recibo");
  const query = params.toString();
  const url = `${window.location.pathname}${window.location.search}#/recibos${query ? `?${query}` : ""}`;
  window.history.replaceState(null, "", url);
}

function Ready({
  m,
  onMonth,
  reload,
  topOf,
  categories,
}: {
  m: BillsMonth;
  onMonth: (month: string) => void;
  reload: () => void;
  topOf: (id: string) => string | null;
  categories: Category[];
}) {
  const api = useApi();
  const [view, setView] = useState<"lista" | "calendario">("lista");
  const [tab, setTab] = useState<BillTab>(tabFromUrl);
  const [open, setOpen] = useState<Open>(() => openFromUrl(m));
  const openRow = (row: BillRow) => setOpen({ kind: "bill", row });
  const all = [...m.bills, ...m.loans, ...m.own];
  const tabs = billTabs(all, topOf);
  const shown = tabs.find((t) => t.tab === tab) ?? (tabs[0] as (typeof tabs)[number]);
  const keep = (r: BillRow) => inBillTab(r, tab, topOf);
  const bills = m.bills.filter(keep);
  const late = bills.filter((r) => r.status === "LATE");
  const pending = bills.filter((r) => r.status === "PENDING");
  const paid = bills.filter((r) => r.status === "PAID");
  const idle = bills.filter((r) => r.status === "STOPPED" || r.status === "NOT_THIS_MONTH");
  const next = all
    .filter(keep)
    .filter((r) => r.status === "PENDING" || r.status === "LATE")
    .sort((a, b) => (a.dueOn ?? "").localeCompare(b.dueOn ?? ""))[0];
  const tooLittle = m.historyMonths < MIN_MONTHS && all.length === 0;
  const calendarRows = [...all, ...m.upcoming].filter(keep);
  const close = () => {
    forgetBill();
    setOpen(null);
  };
  /** Lo que se acaba de quitar con «No es un recibo» y con qué vuelve (023). */
  const [removed, setRemoved] = useState<{ name: string; undo: string } | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  const closeRemoved = useCallback(() => setRemoved(null), []);
  const undoRemoved = async (id: string) => {
    setRemoved(null);
    try {
      await undoAction(api, id);
      reload();
    } catch (e) {
      setUndoError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <>
      {undoError && (
        <p role="alert" className="error">
          {undoError}
        </p>
      )}
      <div className="controles">
        <div className="mes-nav">
          <Pildora mini aria-label="Mes anterior" onClick={() => onMonth(shiftMonth(m.month, -1))}>
            ‹
          </Pildora>
          <span className="mes-t" aria-live="polite">
            {monthTitle(m.month)} de {m.month.slice(0, 4)}
          </span>
          <Pildora mini aria-label="Mes siguiente" onClick={() => onMonth(shiftMonth(m.month, 1))}>
            ›
          </Pildora>
        </div>
        <div className="seg" role="toolbar" aria-label="Vista">
          <button type="button" aria-pressed={view === "lista"} onClick={() => setView("lista")}>
            Lista
          </button>
          <button
            type="button"
            aria-pressed={view === "calendario"}
            onClick={() => setView("calendario")}
          >
            Calendario
          </button>
        </div>
      </div>
      {!tooLittle && (
        <div className="pestanas-rec">
          <div className="seg" role="toolbar" aria-label="Qué recibos">
            {tabs.map((t) => (
              <button
                key={t.tab}
                type="button"
                aria-pressed={tab === t.tab}
                onClick={() => setTab(t.tab)}
              >
                {t.label} <span className="n">{t.count}</span>
              </button>
            ))}
          </div>
          <p className="al-mes" data-testid="recibos-al-mes">
            {shown.monthly}
          </p>
        </div>
      )}
      {tooLittle ? (
        <Cristal>
          <EstadoCentro
            icono="info"
            acciones={
              <Pildora variante="prim" href="#/movimientos">
                Ver movimientos
              </Pildora>
            }
          >
            {BILL_TEXTS.tooLittle}
          </EstadoCentro>
        </Cristal>
      ) : (
        <>
          <Cristal as="section" halo className="hero tarjeta" aria-label={shown.leftTitle}>
            <div className="izq">
              <div className="ex-zona">
                <div className="ex-tit">
                  <p className="muted">{shown.leftTitle}</p>
                  <Explica e={explainBills(shown, all.filter(keep), billsRange(m.month))} cubre />
                </div>
                <Cifra cents={shown.leftCents} />
              </div>
              <BarraPagado pct={shown.pct} label={shown.paidLabel} />
              <LineaDatos
                tramos={[
                  billsRange(m.month),
                  shown.what,
                  next?.dueOn ? `el próximo, el ${shortDate(next.dueOn)}` : null,
                  m.dataAt ? `datos de las ${madridTime(m.dataAt)}` : null,
                ]}
              />
            </div>
          </Cristal>
          {showsFree(m) && <LibreCard m={m} onOpen={() => setOpen({ kind: "free" })} />}
          {m.proposalsCount > 0 && (
            <Banda
              icono="info"
              accion={
                <Pildora variante="prim" mini onClick={() => setOpen({ kind: "proposals" })}>
                  Revisar
                </Pildora>
              }
            >
              {m.proposalsCount === 1
                ? "1 posible recibo nuevo"
                : `${m.proposalsCount} posibles recibos nuevos`}
            </Banda>
          )}
          {view === "calendario" ? (
            <Cristal as="section" aria-label="Calendario">
              <Calendar
                key={m.month}
                month={m.month}
                today={m.today}
                rows={calendarRows}
                paydayOn={m.payday?.on ?? null}
                onOpen={openRow}
              />
            </Cristal>
          ) : (
            <>
              <Grupo
                titulo={BILL_TEXTS.status.LATE}
                sub={`Queda ${formatCents(total(late, () => true))}`}
                rows={late}
                onOpen={openRow}
              />
              <Grupo
                titulo={BILL_TEXTS.status.PENDING}
                sub={`Queda ${formatCents(total(pending, () => true))}`}
                rows={pending}
                onOpen={openRow}
              />
              <Grupo
                titulo={BILL_TEXTS.status.PAID}
                sub={formatCents(total(paid, () => true))}
                rows={paid}
                onOpen={openRow}
              />
              {m.bills.length === 0 ? (
                <Cristal>
                  <EstadoCentro icono="inbox">{noBillsMonthText(m.loans.length)}</EstadoCentro>
                </Cristal>
              ) : (
                bills.length === 0 &&
                tab !== "LOANS" && <p className="vacio-txt">Ninguno en {shown.label} este mes.</p>
              )}
              <Grupo
                titulo={BILL_TEXTS.loans}
                sub={BILL_TEXTS.loanNote}
                rows={m.loans.filter(keep)}
                onOpen={openRow}
              />
              <Grupo
                titulo={BILL_TEXTS.own}
                nota={BILL_TEXTS.ownNote}
                rows={m.own.filter(keep)}
                onOpen={openRow}
              />
              {idle.length > 0 && (
                <Cristal as="section">
                  <details className="plegado">
                    <summary>
                      {BILL_TEXTS.stopped} y que no tocan este mes ({idle.length})
                    </summary>
                    {idle.map((r) => (
                      <FilaRecibo key={r.id} row={r} onOpen={openRow} />
                    ))}
                  </details>
                </Cristal>
              )}
            </>
          )}
        </>
      )}
      {open?.kind === "bill" && (
        <BillSheet
          row={open.row}
          others={m.bills}
          categories={categories}
          onChanged={reload}
          onRemoved={(name, undo) => {
            setUndoError(null);
            setRemoved(undo === undefined ? null : { name, undo });
          }}
          onClose={close}
        />
      )}
      {removed && (
        <Aviso
          texto={BILL_TEXTS.removed(removed.name)}
          onClose={closeRemoved}
          accion={{ label: BILL_TEXTS.undo, onClick: () => void undoRemoved(removed.undo) }}
        />
      )}
      {open?.kind === "free" && (
        <FreeSheet free={m.free} payday={m.payday} onChanged={reload} onClose={close} />
      )}
      {open?.kind === "proposals" && (
        <Proposals others={m.bills} onChanged={reload} onClose={close} />
      )}
    </>
  );
}

/**
 * Recibos (encargo 007, P3; variante A): lo que queda por pagar del mes con su barra «Pagado»,
 * «Libre hasta la nómina», los posibles recibos y la lista (o el calendario). Todo se calcula en
 * el servidor al leer; nada de aquí escribe un asiento.
 */
export function Bills() {
  const api = useApi();
  const [month, setMonth] = useState<string | undefined>();
  const s = useLoad(() => getBills(api, month), `recibos-${month ?? "hoy"}`);
  const cats = useLoad(() => api.get("/api/categories", CategoriesResponse), "cats-recibos");
  const categories = cats.data?.categories ?? [];
  const topOf = (id: string) => {
    const c = categories.find((x) => x.id === id);
    return c?.parentId ?? c?.id ?? id;
  };
  const offline = s.error?.startsWith("No se puede conectar") ?? false;
  return (
    <section className="pantalla recibos ancha">
      {/* El mes y la hora de los datos ya están en el selector y bajo la cifra (013: sin repetirlos). */}
      <Cabecera titulo={BILL_TEXTS.title} />
      {s.error ? (
        <Cristal>
          <EstadoCentro
            icono="cloud_off"
            alerta
            className="error"
            acciones={
              <Pildora icono="refresh" onClick={s.reload}>
                Reintentar
              </Pildora>
            }
          >
            {offline
              ? "El servidor de casa no contesta. Reintenta cuando vuelva; no he cambiado nada."
              : "No he podido calcular los recibos. No he cambiado nada."}{" "}
            <span className="causa">({s.error})</span>
          </EstadoCentro>
        </Cristal>
      ) : s.data ? (
        <Ready
          m={s.data}
          onMonth={setMonth}
          reload={s.reload}
          topOf={topOf}
          categories={categories}
        />
      ) : (
        <Esqueleto filas={5} />
      )}
    </section>
  );
}
