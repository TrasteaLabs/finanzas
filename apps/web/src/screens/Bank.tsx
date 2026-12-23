/**
 * «Bancos» (fase 4; encargo 021): las conexiones con su estado y sus cuentas, añadir cualquier banco
 * de la lista de Enable Banking con un buscador, asociar o dar de alta las cuentas que llegan sin
 * pareja, y la sincronización. La banda de avisos del banco (`BankBanner`) sale en todas las
 * pantallas.
 */
import {
  buscarBancos,
  conexionesDe,
  ESTADO_CONEXION,
  formatCents,
  localParts,
  nombreConexion,
  PANEL_ENABLE_BANKING,
  SIN_CONEXION_ESCRIBIR,
  TEXTOS_BANCOS,
} from "@finanzas/panel";
import { ACCOUNT_TEMPLATES } from "@finanzas/schema";
import {
  BANK_COUNTRIES,
  type BankAspsp,
  BankAspspsResponse,
  BankAuthorizeResponse,
  type BankConnection,
  type BankStatusResponse,
  BankStatusResponse as BankStatusSchema,
  BankSyncResponse,
  OkResponse,
  SetupResponse,
} from "@finanzas/schema/api";
import { useEffect, useId, useRef, useState } from "react";
import { useApi } from "../ApiContext";
import { useSinServidor } from "../conexion";
import { Banda, Cristal, Hoja, Pildora } from "../cristal";
import { formatDate } from "../format";
import { Cabecera, Empty, Status } from "../ui";
import { useLoad } from "../useLoad";
import { CuentaForm, madridToday } from "./Setup";

const WARN_DAYS = 15;
const STALE_MS = 48 * 3600 * 1000;

const RESULT_LABEL = { RUNNING: "En marcha", OK: "Bien", PARTIAL: "Parcial", ERROR: "Error" };
const TRIGGER_LABEL = { SCHEDULED: "Diaria", STARTUP: "Al arrancar", MANUAL: "A mano" };

/** Aviso a la banda de que el estado del banco cambió (tras sincronizar o desconectar). */
const BANK_CHANGED = "finanzas:bank-changed";
const notifyChanged = () => window.dispatchEvent(new Event(BANK_CHANGED));

/** Fecha y hora en Madrid de un instante (el servidor los manda en UTC). */
const time = (iso: string) => {
  const { date, time } = localParts(new Date(iso));
  return `${formatDate(date)} ${time}`;
};

/** Avisos de una conexión (caducidad, caída, sin sincronizar). Vacío si va bien o nunca se conectó. */
function connectionProblems(c: BankConnection, now: Date): string[] {
  if (c.status === "NOT_CONFIGURED" || c.validUntil === null) return [];
  const out: string[] = [];
  const name = nombreConexion(c);
  if (c.status === "EXPIRED") out.push(`${name}: el permiso ha caducado.`);
  else if (c.status === "REVOKED") out.push(`${name}: el permiso se ha revocado.`);
  else if (c.status === "ERROR") out.push(`${name}: la última sincronización falló.`);
  else if (c.daysLeft !== null && c.daysLeft <= WARN_DAYS)
    out.push(`${name}: el permiso caduca en ${c.daysLeft} días.`);
  if (
    out.length === 0 &&
    c.lastSyncAt !== null &&
    now.getTime() - new Date(c.lastSyncAt).getTime() > STALE_MS
  )
    out.push(`${name}: lleva más de 48 h sin sincronizar.`);
  return out;
}

/** Banda en todas las pantallas: caducidad, conexión caída o descuadre. Si falla la carga, no sale. */
export function BankBanner({
  now = new Date(),
  refreshKey = "",
}: {
  now?: Date;
  refreshKey?: string;
}) {
  const api = useApi();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(BANK_CHANGED, on);
    return () => window.removeEventListener(BANK_CHANGED, on);
  }, []);
  const s = useLoad(
    () => api.get("/api/bank/status", BankStatusSchema),
    `banner-${refreshKey}-${tick}`,
  );
  if (!s.data) return null;
  const lines = s.data.connections.flatMap((c) => connectionProblems(c, now));
  const mismatches = s.data.mismatches.map(
    (m) =>
      `${m.accountName}: el banco dice ${formatCents(m.bankBalanceCents)}, la app ${formatCents(m.ledgerBalanceCents)}.`,
  );
  if (lines.length + mismatches.length === 0) return null;
  return (
    <Banda
      icono="warning"
      discreta
      accion={
        <a className="banda-accion" href="#/banco">
          {lines.length > 0 ? "Renovar" : "Ver"}
        </a>
      }
    >
      <ul>
        {[...lines, ...mismatches].map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </Banda>
  );
}

const horaMadrid = (iso: string) =>
  new Date(iso).toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Madrid",
  });

/** Acción con su «ocupado» y su error en lenguaje llano. */
function useAccion() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, act };
}

export function Bank({
  now = new Date(),
  open = (url: string) => {
    window.open(url, "_blank", "noopener");
  },
  confirm = (m: string) => window.confirm(m),
}: {
  now?: Date;
  open?: (url: string) => void;
  confirm?: (message: string) => boolean;
} = {}) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const s = useLoad(() => api.get("/api/bank/status", BankStatusSchema), "bank");
  const { busy, error, act } = useAccion();
  const [anadiendo, setAnadiendo] = useState(false);

  const renew = (c: BankConnection) =>
    act(async () => {
      const r = await api.send("POST", `/api/bank/${c.aspsp}/authorize`, BankAuthorizeResponse, {
        client: "WEB",
      });
      open(r.url);
      s.reload();
    });
  const sync = () =>
    act(async () => {
      await api.send("POST", "/api/bank/sync", BankSyncResponse);
      s.reload();
      notifyChanged();
    });
  const disconnect = (c: BankConnection) => {
    if (
      !confirm(
        `¿Desconectar ${nombreConexion(c)}? Dejará de sincronizarse hasta que lo vuelvas a conectar.`,
      )
    )
      return;
    void act(async () => {
      await api.send("DELETE", `/api/bank/${c.aspsp}`, OkResponse);
      s.reload();
      notifyChanged();
    });
  };

  return (
    <section className="pantalla bancos">
      <Cabecera titulo="Bancos">
        <Pildora mini href="#/ajustes">
          Volver a Ajustes
        </Pildora>
      </Cabecera>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <Status s={s}>
        {(d) => (
          <>
            {!d.configured ? (
              <Cristal>
                <Empty>
                  Banco sin configurar: faltan el id de la aplicación y la clave en el servidor. Los
                  movimientos entran subiendo el extracto en <a href="#/importar">Importar</a>.
                </Empty>
              </Cristal>
            ) : null}
            <section className="zona" aria-labelledby="bancos-tuyos">
              <h3 className="zona-t" id="bancos-tuyos">
                Tus bancos
              </h3>
              {d.connections.length === 0 && d.authorizing.length === 0 ? (
                <p className="muted">Aún no hay ningún banco conectado.</p>
              ) : null}
              {d.authorizing.map((a) => (
                <p key={`${a.name}-${a.since}`} className="muted autorizando">
                  Autorización en marcha con {a.name} desde las {horaMadrid(a.since)}.{" "}
                  <Pildora mini icono="refresh" onClick={s.reload}>
                    Ya he vuelto
                  </Pildora>
                </p>
              ))}
              {d.connections.map((c) => (
                <TarjetaBanco
                  key={c.aspsp}
                  c={c}
                  status={d}
                  now={now}
                  busy={busy}
                  configured={d.configured}
                  onRenew={() => void renew(c)}
                  onDisconnect={() => disconnect(c)}
                  onChanged={() => {
                    s.reload();
                    notifyChanged();
                  }}
                />
              ))}
            </section>
            {d.configured ? (
              <p>
                <Pildora
                  variante={d.connections.length === 0 ? "prim" : "sec"}
                  aria-haspopup="dialog"
                  onClick={() => setAnadiendo(true)}
                >
                  Añadir un banco
                </Pildora>
              </p>
            ) : null}
            {anadiendo && d.configured ? (
              <Hoja titulo="Añadir un banco" onClose={() => setAnadiendo(false)}>
                <AnadirBanco enHoja conexiones={d.connections} open={open} onReturned={s.reload} />
              </Hoja>
            ) : null}
            <section className="zona" aria-labelledby="bancos-sync">
              <h3 className="zona-t" id="bancos-sync">
                Sincronización
              </h3>
              <p className="muted">
                Cada mañana a las 07:00 y al arrancar el servidor, si ese día aún no se hizo.
              </p>
              {d.mismatches.length > 0 ? (
                <>
                  <ul className="warning">
                    {d.mismatches.map((m) => (
                      <li key={m.accountId}>
                        {m.accountName} ({formatDate(m.date)}): el banco dice{" "}
                        {formatCents(m.bankBalanceCents)}, la app{" "}
                        {formatCents(m.ledgerBalanceCents)}.{" "}
                        <a href={`#/movimientos?cuenta=${encodeURIComponent(m.accountId)}`}>
                          Ver sus movimientos
                        </a>
                      </li>
                    ))}
                  </ul>
                  <p className="muted">
                    Suele pasar porque faltan días por importar, porque hay algo en «Por decidir»
                    sin confirmar, porque un movimiento está dos veces o porque el saldo de partida
                    de la cuenta no es el bueno.
                  </p>
                </>
              ) : null}
              <p>
                <Pildora
                  icono="sync"
                  escribe
                  disabled={busy || !d.configured || d.connections.length === 0}
                  onClick={() => void sync()}
                >
                  Sincronizar ahora
                </Pildora>
              </p>
              <Cristal>
                <h4>Últimas ejecuciones</h4>
                {d.recentRuns.length === 0 ? (
                  <Empty>Aún no hay ejecuciones.</Empty>
                ) : (
                  <div className="tabla">
                    <table>
                      <thead>
                        <tr>
                          <th>Inicio</th>
                          <th>Origen</th>
                          <th>Resultado</th>
                          <th className="num">Nuevos</th>
                          <th className="num">Ya estaban</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.recentRuns.map((r) => (
                          <tr key={r.id}>
                            <td>{time(r.startedAt)}</td>
                            <td>{TRIGGER_LABEL[r.trigger]}</td>
                            <td>
                              {RESULT_LABEL[r.result]}
                              {/* El motivo, escrito: con el dedo no hay «al pasar el ratón» (024). */}
                              <span className="motivo">
                                {r.error ?? r.accounts.find((a) => a.error)?.error}
                              </span>
                            </td>
                            <td className="num">
                              {r.accounts.reduce((n, a) => n + a.newCount, 0)}
                            </td>
                            <td className="num">
                              {r.accounts.reduce((n, a) => n + a.matchedCount, 0)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Cristal>
            </section>
            {sinServidor ? <p className="muted small">{SIN_CONEXION_ESCRIBIR}</p> : null}
          </>
        )}
      </Status>
    </section>
  );
}

/** Una conexión: su estado, su permiso, sus cuentas (con o sin pareja) y renovar o desconectar. */
function TarjetaBanco({
  c,
  status,
  now,
  busy,
  configured,
  onRenew,
  onDisconnect,
  onChanged,
}: {
  c: BankConnection;
  status: BankStatusResponse;
  now: Date;
  busy: boolean;
  configured: boolean;
  onRenew: () => void;
  onDisconnect: () => void;
  onChanged: () => void;
}) {
  const problems = connectionProblems(c, now);
  const titulo = useId();
  return (
    <Cristal as="article" className="bank-card" aria-labelledby={titulo}>
      <h4 id={titulo}>
        {nombreConexion(c)}{" "}
        <span className={problems.length > 0 ? "estado-banco error" : "estado-banco muted"}>
          {ESTADO_CONEXION[c.status]}
        </span>
      </h4>
      {c.validUntil !== null ? (
        <p className="muted">
          Permiso hasta el {formatDate(c.validUntil)} ({c.daysLeft} días). Última sincronización:{" "}
          {c.lastSyncAt
            ? `${time(c.lastSyncAt)} (${c.lastSyncOk ? "bien" : "con error"})`
            : "nunca"}
          .
        </p>
      ) : null}
      {c.lastError ? <p className="error">{c.lastError}</p> : null}
      {c.authorizingSince ? (
        <p className="muted">Renovación en marcha desde las {horaMadrid(c.authorizingSince)}.</p>
      ) : null}
      <CuentasDelBanco c={c} status={status} onChanged={onChanged} />
      <div className="acciones">
        <Pildora mini escribe disabled={busy || !configured} onClick={onRenew}>
          Renovar
        </Pildora>
        <Pildora mini escribe disabled={busy} onClick={onDisconnect}>
          Desconectar
        </Pildora>
      </div>
    </Cristal>
  );
}

/**
 * Las cuentas que trae el banco. Las que no tienen pareja en el libro se asocian a una cuenta que ya
 * hay o se dan de alta aquí mismo (con la misma hoja que Ajustes, «Cuentas»).
 */
function CuentasDelBanco({
  c,
  status,
  onChanged,
}: {
  c: BankConnection;
  status: BankStatusResponse;
  onChanged: () => void;
}) {
  const api = useApi();
  const setup = useLoad(() => api.get("/api/setup", SetupResponse), `bank-cuentas-${c.aspsp}`);
  const { busy, error, act } = useAccion();
  const [alta, setAlta] = useState<string | null>(null);
  const [eleccion, setEleccion] = useState<Record<string, string>>({});
  const linked = new Set(status.connections.flatMap((x) => x.accounts.map((a) => a.accountId)));
  const libres = (setup.data?.accounts ?? []).filter((a) => !linked.has(a.id));

  const link = (ref: string, accountId: string | null) =>
    act(async () => {
      await api.send(
        "POST",
        `/api/bank/${c.aspsp}/accounts/${encodeURIComponent(ref)}/link`,
        OkResponse,
        { accountId },
      );
      onChanged();
      setup.reload();
    });

  if (c.accounts.length + c.unlinkedAccounts.length === 0)
    return <p className="muted">El banco no ha dado ninguna cuenta.</p>;
  return (
    <>
      <ul className="cuentas-banco">
        {c.accounts.map((a) => (
          <li key={a.ref} className="fila-cuenta-banco">
            <span className="n">
              {a.name}
              {a.ibanLast4 ? ` · ···${a.ibanLast4}` : ""}
            </span>
            <Pildora
              mini
              escribe
              disabled={busy}
              aria-label={`Desasociar ${a.name}`}
              onClick={() => void link(a.ref, null)}
            >
              Desasociar
            </Pildora>
          </li>
        ))}
        {c.unlinkedAccounts.map((a) => {
          const nombre = a.name ?? "Cuenta sin nombre";
          const elegida = eleccion[a.ref] ?? "";
          return (
            <li key={a.ref} className="fila-cuenta-banco sin-pareja">
              <span className="n">
                {nombre}
                {a.ibanLast4 ? ` · ···${a.ibanLast4}` : ""}
                <span className="s">{TEXTOS_BANCOS.sinPareja}</span>
              </span>
              <span className="acc">
                <select
                  aria-label={`Asociar ${nombre} a`}
                  value={elegida}
                  onChange={(e) => setEleccion({ ...eleccion, [a.ref]: e.target.value })}
                >
                  <option value="">Elige una cuenta…</option>
                  {libres.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
                <Pildora
                  mini
                  escribe
                  disabled={busy || elegida === ""}
                  aria-label={`Asociar ${nombre}`}
                  onClick={() => void link(a.ref, elegida)}
                >
                  Asociar
                </Pildora>
                <Pildora
                  mini
                  aria-label={`Dar de alta ${nombre}`}
                  aria-expanded={alta === a.ref}
                  onClick={() => setAlta(alta === a.ref ? null : a.ref)}
                >
                  Dar de alta
                </Pildora>
              </span>
              {alta === a.ref && setup.data ? (
                <CuentaForm
                  data={setup.data}
                  today={madridToday(new Date())}
                  plantillas={ACCOUNT_TEMPLATES.filter(
                    (t) =>
                      t.fixedId === null ||
                      !(setup.data?.accounts ?? []).some((x) => x.id === t.fixedId),
                  )}
                  nombreInicial={nombre}
                  despues
                  onCancel={() => setAlta(null)}
                  onSaved={(id) => {
                    setAlta(null);
                    // Con el IBAN entero se asocia sola; si no, aquí.
                    if (id !== undefined) void link(a.ref, id);
                    else onChanged();
                  }}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** Cuántos bancos se ven a la vez en la lista: el resto, escribiendo. */
const MAX_VISIBLES = 12;

/**
 * «Añadir un banco» (021): el país, un buscador sobre la lista de Enable Banking y, al elegir uno,
 * lo que hay que saber antes de ir al banco (las cuentas vinculadas del modo gratuito y el banco de
 * otra persona) y «De quién es».
 */
export function AnadirBanco({
  conexiones,
  open,
  onReturned,
  enHoja = false,
}: {
  conexiones: readonly BankConnection[];
  open: (url: string) => void;
  onReturned: () => void;
  /** Dentro de una hoja (024): sin título ni tarjetas, que ya los pone la hoja. */
  enHoja?: boolean;
}) {
  const api = useApi();
  const Caja = enHoja ? "div" : Cristal;
  const [pais, setPais] = useState("ES");
  const lista = useLoad(
    () => api.get("/api/bank/aspsps", BankAspspsResponse, { country: pais }),
    `aspsps-${pais}`,
  );
  const [q, setQ] = useState("");
  const [elegido, setElegido] = useState<BankAspsp | null>(null);
  const [quien, setQuien] = useState("");
  const [ido, setIdo] = useState(false);
  const { busy, error, act } = useAccion();
  const ids = { titulo: useId(), buscar: useId(), cuenta: useId(), quien: useId() };
  const detalle = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (elegido) detalle.current?.querySelector<HTMLElement>("h4")?.focus();
  }, [elegido]);

  const encontrados = lista.data ? buscarBancos(lista.data.aspsps, q) : [];
  const ya = elegido ? conexionesDe(conexiones, elegido) : [];

  const conectar = (b: BankAspsp) =>
    act(async () => {
      const r = await api.send("POST", "/api/bank/connect", BankAuthorizeResponse, {
        client: "WEB",
        name: b.name,
        country: b.country,
        ...(quien.trim() === "" ? {} : { label: quien.trim() }),
      });
      open(r.url);
      setIdo(true);
      onReturned();
    });

  return (
    <section className="zona anadir-banco" aria-labelledby={enHoja ? undefined : ids.titulo}>
      {enHoja ? null : (
        <h3 className="zona-t" id={ids.titulo}>
          Añadir un banco
        </h3>
      )}
      <p className="muted">
        La lista es la de Enable Banking. Si tu banco no está, sus movimientos entran subiendo el
        extracto en <a href="#/importar">Importar</a>.
      </p>
      <Caja className="buscador-bancos">
        <div className="fila-campos">
          <label>
            País
            <select
              value={pais}
              onChange={(e) => {
                setPais(e.target.value);
                setElegido(null);
              }}
            >
              {BANK_COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={ids.buscar}>
            Buscar banco
            <input
              id={ids.buscar}
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              placeholder="Nombre del banco"
              value={q}
              aria-describedby={ids.cuenta}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
        </div>
        <Status s={lista} filas={3}>
          {(l) => (
            <>
              {l.stale ? (
                <p className="muted small">{TEXTOS_BANCOS.listaVieja(formatDate(l.fetchedAt))}</p>
              ) : null}
              <p id={ids.cuenta} className="muted small" aria-live="polite">
                {encontrados.length === 0
                  ? "Ningún banco con ese nombre."
                  : encontrados.length === 1
                    ? "1 banco."
                    : `${encontrados.length} bancos.`}
                {encontrados.length > MAX_VISIBLES
                  ? ` Se ven ${MAX_VISIBLES}: escribe para acotar.`
                  : ""}
              </p>
              {encontrados.length > 0 ? (
                <ul className="lista-bancos" aria-label="Bancos de la lista">
                  {encontrados.slice(0, MAX_VISIBLES).map((b) => (
                    <li key={b.name}>
                      <button
                        type="button"
                        className="fila-banco"
                        aria-pressed={elegido?.name === b.name}
                        onClick={() => {
                          setElegido(b);
                          setIdo(false);
                        }}
                      >
                        <span className="n">{b.name}</span>
                        {b.beta ? <span className="s">En pruebas</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </Status>
      </Caja>
      {elegido ? (
        <Caja className="conectar-banco">
          <div ref={detalle}>
            <h4 tabIndex={-1}>Conectar {elegido.name}</h4>
            {ya.length > 0 ? <p>{TEXTOS_BANCOS.yaConectado(ya)}</p> : null}
            <p className="muted">
              {TEXTOS_BANCOS.vincular}{" "}
              <a href={PANEL_ENABLE_BANKING} target="_blank" rel="noopener noreferrer">
                Panel de Enable Banking
              </a>
            </p>
            <p className="muted">{TEXTOS_BANCOS.otraPersona}</p>
            <label htmlFor={ids.quien}>
              De quién es (opcional)
              <input
                id={ids.quien}
                maxLength={40}
                placeholder="Por ejemplo, «mía» o «de casa»"
                value={quien}
                onChange={(e) => setQuien(e.target.value)}
              />
            </label>
            <p className="muted small">
              Se abre la web del banco en otra pestaña. Cuando termines, vuelve aquí.
            </p>
            <div className="acciones">
              <Pildora
                variante="prim"
                escribe
                disabled={busy}
                onClick={() => void conectar(elegido)}
              >
                Ir a {elegido.name}
              </Pildora>
              {ido ? (
                <Pildora icono="refresh" onClick={onReturned}>
                  Ya he vuelto
                </Pildora>
              ) : null}
              <Pildora onClick={() => setElegido(null)}>Cancelar</Pildora>
            </div>
            {error ? (
              <p role="alert" className="error">
                {error}
              </p>
            ) : null}
          </div>
        </Caja>
      ) : null}
    </section>
  );
}
