/**
 * Avisos y resumen en Inicio (encargo 008; 013): la burbuja de la cabecera y su hoja, con la lista
 * completa de avisos y, debajo, «Tu semana».
 *
 * El servidor decide qué avisa y cuándo (ventana, máximo al día, agrupado): la web solo enseña y
 * confirma «Entendido». Los textos son los de `@finanzas/panel` (los mismos que el móvil) y nada se
 * entiende solo por color: el nivel va con palabra e icono (H16).
 */
import {
  ALERT_TEXTS,
  alertsBubble,
  alertTarget,
  alertText,
  formatCents,
  type IconName,
  lastDayOfMonth,
  nothingToSee,
  shortDate,
  spoken,
  weekLines,
} from "@finanzas/panel";
import type { AlertsResponse, AlertView, PanelAlerts, WeekSummary } from "@finanzas/schema";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useApi } from "../../ApiContext";
import {
  ApiRequestError,
  dismissAlert,
  getAlerts,
  notifyAlertsChanged,
  recomputeAlerts,
  undismissAlert,
} from "../../api";
import { Aviso, Cifra, Esqueleto, Hoja, Icono, Pildora } from "../../cristal";
import { OPEN_ALERTS } from "./Gasto";

type Problem = "error" | "offline";

/** `HH:MM` de Madrid de una marca de tiempo ISO (la hora de la última revisión). */
function madridTime(iso: string | null): string | null {
  if (iso === null) return null;
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

const problemOf = (e: unknown): Problem =>
  e instanceof ApiRequestError && e.status === 0 ? "offline" : "error";

/**
 * Adónde lleva tocar un aviso: a su pantalla y, el ritmo, a Movimientos con el periodo del aviso
 * (el de nómina si lo trae; si no, el mes natural).
 */
function goTo(view: AlertView) {
  const t = alertTarget(view);
  if (t.loanId) {
    window.location.hash = `#/prestamo/${encodeURIComponent(t.loanId)}`;
    return;
  }
  if (t.billId) {
    window.location.hash = `#/recibos?recibo=${encodeURIComponent(t.billId)}`;
    return;
  }
  const range =
    t.route === "movimientos" && t.month !== undefined
      ? { from: t.from ?? `${t.month}-01`, to: t.to ?? lastDayOfMonth(t.month) }
      : null;
  window.location.hash = range
    ? `#/movimientos?desde=${range.from}&hasta=${range.to}`
    : `#/${t.route}`;
}

const LEVEL_ICON: Record<"IMPORTANT" | "INFO" | "RESOLVED", IconName> = {
  IMPORTANT: "priority_high",
  INFO: "info",
  RESOLVED: "check",
};

/** «Importante» (relleno invertido), «Informativo» (contorno) o «Resuelto» (borde discontinuo). */
export function ChipNivel({ view }: { view: AlertView }) {
  const kind = view.state === "OPEN" ? view.level : "RESOLVED";
  const word = alertText(view).level;
  return (
    <span className={`chip-nivel ${kind.toLowerCase()}`}>
      <Icono name={LEVEL_ICON[kind]} size={16} />
      {word}
    </span>
  );
}

/** Un aviso: toda la fila lleva a su pantalla y «Entendido» es un botón aparte (48 px). */
export function FilaAviso({
  view,
  compact,
  onDismiss,
}: {
  view: AlertView;
  /** En la tarjeta el detalle se recorta a 2 líneas; en la lista va entero. */
  compact: boolean;
  onDismiss: (view: AlertView) => void;
}) {
  const t = alertText(view);
  return (
    <li className="aviso-fila">
      <button type="button" className="aviso-ir t" onClick={() => goTo(view)}>
        {/* El nombre completo, para el lector de pantalla; lo visible va aparte (axe: el nombre
            tiene que contener el texto visible, y aquí lleva más: nivel, tipo, fecha y destino). */}
        <span className="sr-only">{t.label}</span>
        <span className="aviso-vis" aria-hidden="true">
          <ChipNivel view={view} />
          <span className="aviso-t">{t.title}</span>
          <span className={compact ? "aviso-d dos-lineas" : "aviso-d"}>{t.detail}</span>
        </span>
      </button>
      {view.state === "OPEN" && (
        <Pildora
          variante="sec"
          mini
          escribe
          className="aviso-entendido"
          aria-label={spoken(`${ALERT_TEXTS.understood}: ${t.title}`)}
          onClick={() => onDismiss(view)}
        >
          {ALERT_TEXTS.understood}
        </Pildora>
      )}
    </li>
  );
}

function Problema({ kind, onRetry }: { kind: Problem; onRetry: () => void }) {
  return (
    <div className="aviso-problema" role="alert">
      <Icono name={kind === "offline" ? "cloud_off" : "warning"} />
      <span>{kind === "offline" ? ALERT_TEXTS.offline : ALERT_TEXTS.error}</span>
      <Pildora variante="prim" mini icono="refresh" onClick={onRetry}>
        {ALERT_TEXTS.retry}
      </Pildora>
    </div>
  );
}

function Lista({ items, onDismiss }: { items: AlertView[]; onDismiss: (v: AlertView) => void }) {
  return (
    <ul className="aviso-lista">
      {items.map((a) => (
        <FilaAviso key={a.id} view={a} compact={false} onDismiss={onDismiss} />
      ))}
    </ul>
  );
}

/** La lista completa: importantes, «para mirar con calma» y los resueltos de la semana (plegados). */
function ListaAvisos({
  data,
  list,
  allOff,
  lastRunAt,
  problem,
  onRetry,
  onDismiss,
}: {
  data: AlertsResponse | null;
  list: AlertView[];
  allOff: boolean;
  lastRunAt: string | null;
  problem: Problem | null;
  onRetry: () => void;
  onDismiss: (v: AlertView) => void;
}) {
  const important = list.filter((a) => a.level === "IMPORTANT");
  const calm = list.filter((a) => a.level === "INFO");
  return (
    <>
      {problem && <Problema kind={problem} onRetry={onRetry} />}
      {allOff ? (
        <p className="pie">{ALERT_TEXTS.allOff}</p>
      ) : list.length === 0 ? (
        <div className="aviso-vacio">
          <Icono name="check" size={22} />
          <span>
            <b>{ALERT_TEXTS.nothing}</b>
            <span className="pie">{nothingToSee(madridTime(lastRunAt))}</span>
          </span>
        </div>
      ) : (
        <>
          {important.length > 0 && (
            <section aria-label={ALERT_TEXTS.important}>
              <h3>{ALERT_TEXTS.important}</h3>
              <Lista items={important} onDismiss={onDismiss} />
            </section>
          )}
          {calm.length > 0 && (
            <section aria-label={ALERT_TEXTS.calm}>
              <h3>{ALERT_TEXTS.calm}</h3>
              <Lista items={calm} onDismiss={onDismiss} />
            </section>
          )}
        </>
      )}
      {data && data.recent.length > 0 && (
        <details className="aviso-resueltos">
          <summary>
            {ALERT_TEXTS.resolvedWeek} · {data.recent.length}
          </summary>
          <Lista items={data.recent} onDismiss={onDismiss} />
        </details>
      )}
    </>
  );
}

/** Semanas con su diferencia respecto a la media, con las mismas palabras que el resumen. */
function reference(w: WeekSummary["facts"]): string | null {
  if (w.avg4Cents === null || w.avg4Cents <= 0) return null;
  const diff = Math.round(((w.spentCents - w.avg4Cents) * 100) / w.avg4Cents);
  return diff === 0
    ? "como la media de las 4 anteriores"
    : `un ${Math.abs(diff)} % ${diff > 0 ? "más" : "menos"} que la media de las 4 anteriores`;
}

const span = (w: WeekSummary["facts"]) =>
  `del ${shortDate(w.weekStart)} al ${shortDate(w.weekEnd)}`;

function Linea({ icono, children }: { icono: IconName; children: ReactNode }) {
  return (
    <div className="sem-linea">
      <Icono name={icono} />
      <span>{children}</span>
    </div>
  );
}

/**
 * «Tu semana», debajo de los avisos en la misma hoja (013): el gasto con su gráfica (esta semana y
 * la media), lo que ha pasado y lo bueno. Filas separadas por aire, sin tarjetas dentro.
 */
function Semana({ week }: { week: WeekSummary | null }) {
  if (week === null) {
    return (
      <section className="sem" aria-labelledby="semana-t">
        <h3 id="semana-t">{ALERT_TEXTS.week}</h3>
        <p className="pie">{ALERT_TEXTS.noWeek}</p>
      </section>
    );
  }
  const f = week.facts;
  const lines = weekLines(f);
  const good =
    f.good.length > 0 ? lines[lines.length - 1]?.replace(/^Buenas noticias: /, "") : null;
  const happened = lines.slice(1, f.good.length > 0 ? -1 : undefined);
  const ref = reference(f);
  const max = Math.max(f.spentCents, f.avg4Cents ?? 0, 1);
  const bars: { label: string; cents: number; now: boolean }[] = [
    ...(f.avg4Cents !== null ? [{ label: "media de 4", cents: f.avg4Cents, now: false }] : []),
    { label: "esta semana", cents: f.spentCents, now: true },
  ];
  const summary = `Gastaste ${formatCents(f.spentCents)} ${span(f)}${
    ref ? `, ${ref}` : ""
  }${f.avg4Cents !== null ? ` (media: ${formatCents(f.avg4Cents)})` : ""}.`;
  return (
    <section className="sem" aria-labelledby="semana-t" data-area="semana">
      <div className="t-cab">
        <h3 id="semana-t">{ALERT_TEXTS.week}</h3>
        <small>{span(f)}</small>
      </div>
      <Cifra cents={f.spentCents} />
      <span className="pie">
        gastado{ref && ` · ${ref}`}
        {f.alertsOpen > 0 && ` · siguen abiertos ${f.alertsOpen} avisos`}
      </span>
      <div className="sem-gr" role="img" aria-label={spoken(summary)}>
        <div className="sem-barras">
          {bars.map((b) => (
            <span
              key={b.label}
              className={b.now ? "barra hoy" : "barra"}
              style={{ height: `${Math.max(4, Math.round((b.cents / max) * 100))}%` }}
            />
          ))}
        </div>
        <div className="sem-eje">
          {bars.map((b) => (
            <span key={b.label}>{b.label}</span>
          ))}
        </div>
      </div>
      {happened.length > 0 && (
        <>
          <h4>Lo que ha pasado</h4>
          {happened.map((l) => (
            <Linea key={l} icono="info">
              {l}
            </Linea>
          ))}
        </>
      )}
      {good && (
        <>
          <h4>Buenas noticias</h4>
          <Linea icono="check">{good}</Linea>
        </>
      )}
    </section>
  );
}

/**
 * La burbuja de avisos de la cabecera de Inicio (013): la campana con el número de avisos
 * importantes y, al tocarla, una hoja con todos los avisos, la fila de Revisión si hay pendientes,
 * y debajo «Tu semana». `alerts` es lo que trae el panel; al abrir la hoja y en cuanto se toca algo,
 * la lista se vuelve a pedir al servidor (`GET /api/alerts`).
 */
export function BurbujaAvisos({
  alerts,
  reviewPending,
}: {
  alerts: PanelAlerts | null;
  reviewPending: number;
}) {
  const api = useApi();
  const [data, setData] = useState<AlertsResponse | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [undo, setUndo] = useState<AlertView | null>(null);
  const [open, setOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setData(await getAlerts(api));
      setProblem(null);
      notifyAlertsChanged();
    } catch (e) {
      setProblem(problemOf(e));
    }
  }, [api]);

  const dismiss = async (view: AlertView) => {
    try {
      await dismissAlert(api, view.id);
      setUndo(view);
      // Ya descartado: se quita de lo que se ve aunque falle volver a pedir la lista.
      setData((prev) => ({
        open: (prev?.open ?? alerts?.top ?? []).filter((a) => a.id !== view.id),
        recent: prev?.recent ?? [],
        importantCount: Math.max(
          0,
          (prev?.importantCount ?? alerts?.importantCount ?? 0) -
            (view.level === "IMPORTANT" ? 1 : 0),
        ),
        lastRunAt: prev?.lastRunAt ?? alerts?.lastRunAt ?? null,
        allOff: prev?.allOff ?? alerts?.allOff ?? false,
      }));
      await refresh();
      // El botón pulsado ya no existe: el foco no se pierde en el <body>.
      document.querySelector<HTMLElement>('[role="dialog"]')?.focus();
    } catch (e) {
      setProblem(problemOf(e));
    }
  };
  const undismiss = async () => {
    const view = undo;
    setUndo(null);
    if (!view) return;
    try {
      await undismissAlert(api, view.id);
      await refresh();
    } catch (e) {
      setProblem(problemOf(e));
    }
  };
  /** Sin conexión basta volver a pedir; si falló el cálculo, se recalcula antes. */
  const retry = async () => {
    try {
      if (problem === "error") await recomputeAlerts(api);
    } catch (e) {
      setProblem(problemOf(e));
      return;
    }
    await refresh();
  };

  // La franja de Inicio (014) abre esta misma hoja.
  useEffect(() => {
    const on = () => {
      setOpen(true);
      void refresh();
    };
    window.addEventListener(OPEN_ALERTS, on);
    return () => window.removeEventListener(OPEN_ALERTS, on);
  }, [refresh]);

  const important = data ? data.importantCount : (alerts?.importantCount ?? 0);
  const bubble = alertsBubble(important, reviewPending);
  return (
    <>
      <button
        type="button"
        className={bubble.count > 0 ? "burbuja t con" : "burbuja t"}
        aria-label={bubble.label}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          void refresh();
        }}
      >
        <Icono name="notifications" filled={bubble.count > 0} size={22} />
        {bubble.count > 0 && (
          <span className="burbuja-n" aria-hidden="true">
            {bubble.count}
          </span>
        )}
      </button>
      {open && (
        <Hoja titulo={ALERT_TEXTS.title} onClose={() => setOpen(false)}>
          <div className="aviso-hoja">
            {bubble.review && (
              <a className="aviso-revision t" href={bubble.review.href}>
                <Icono name="fact_check" />
                <span>{bubble.review.text}</span>
                <span className="ir">Revisar</span>
              </a>
            )}
            {data === null && problem === null && alerts === null ? (
              <Esqueleto filas={4} />
            ) : (
              <ListaAvisos
                data={data}
                list={data ? data.open : (alerts?.top ?? [])}
                allOff={data ? data.allOff : (alerts?.allOff ?? false)}
                lastRunAt={data ? data.lastRunAt : (alerts?.lastRunAt ?? null)}
                problem={problem}
                onRetry={retry}
                onDismiss={dismiss}
              />
            )}
            <Semana week={alerts?.week ?? null} />
          </div>
        </Hoja>
      )}
      {undo && (
        <Aviso
          texto={ALERT_TEXTS.dismissed}
          accion={{ label: ALERT_TEXTS.undo, onClick: undismiss }}
          onClose={() => setUndo(null)}
        />
      )}
    </>
  );
}
