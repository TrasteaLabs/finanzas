import { formatCents, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import {
  BankAuthorizeResponse,
  type BankConnection,
  BankStatusResponse,
  BankSyncResponse,
  OkResponse,
} from "@finanzas/schema/api";
import { useEffect, useState } from "react";
import { useApi } from "../ApiContext";
import { useSinServidor } from "../conexion";
import { Banda, Cristal, Pildora } from "../cristal";
import { formatDate } from "../format";
import { Cabecera, Empty, Status } from "../ui";
import { useLoad } from "../useLoad";

const WARN_DAYS = 15;
const STALE_MS = 48 * 3600 * 1000;

const RESULT_LABEL = { RUNNING: "En marcha", OK: "Bien", PARTIAL: "Parcial", ERROR: "Error" };
const TRIGGER_LABEL = { SCHEDULED: "Diaria", STARTUP: "Al arrancar", MANUAL: "A mano" };

/** Aviso a la banda de que el estado del banco cambió (tras sincronizar o desconectar). */
const BANK_CHANGED = "finanzas:bank-changed";
const notifyChanged = () => window.dispatchEvent(new Event(BANK_CHANGED));

const time = (iso: string) => `${formatDate(iso)} ${iso.slice(11, 16)}`;

/** Avisos de una conexión (caducidad, caída, sin sincronizar). Vacío si va bien o nunca se conectó. */
function connectionProblems(c: BankConnection, now: Date): string[] {
  if (c.status === "NOT_CONFIGURED" || c.validUntil === null) return [];
  const out: string[] = [];
  if (c.status === "EXPIRED") out.push(`${c.name}: el permiso ha caducado.`);
  else if (c.status === "REVOKED") out.push(`${c.name}: el permiso se ha revocado.`);
  else if (c.status === "ERROR") out.push(`${c.name}: la última sincronización falló.`);
  else if (c.daysLeft !== null && c.daysLeft <= WARN_DAYS)
    out.push(`${c.name}: el permiso caduca en ${c.daysLeft} días.`);
  if (
    out.length === 0 &&
    c.lastSyncAt !== null &&
    now.getTime() - new Date(c.lastSyncAt).getTime() > STALE_MS
  )
    out.push(`${c.name}: lleva más de 48 h sin sincronizar.`);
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
    () => api.get("/api/bank/status", BankStatusResponse),
    `banner-${refreshKey}-${tick}`,
  );
  if (!s.data) return null;
  const lines = s.data.connections.flatMap((c) => connectionProblems(c, now));
  const mismatches = s.data.mismatches.map(
    (m) =>
      `${m.accountName}: el banco dice ${formatCents(m.bankBalanceCents)}, el libro ${formatCents(m.ledgerBalanceCents)}.`,
  );
  if (lines.length + mismatches.length === 0) return null;
  return (
    <Banda
      icono="warning"
      amarilla
      accion={
        <Pildora mini href="#/banco">
          {lines.length > 0 ? "Renovar" : "Ver"}
        </Pildora>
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
  const s = useLoad(() => api.get("/api/bank/status", BankStatusResponse), "bank");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
  const connect = (c: BankConnection) =>
    act(async () => {
      const r = await api.send("POST", `/api/bank/${c.aspsp}/authorize`, BankAuthorizeResponse, {
        client: "WEB",
      });
      open(r.url);
    });
  const sync = () =>
    act(async () => {
      await api.send("POST", "/api/bank/sync", BankSyncResponse);
      s.reload();
      notifyChanged();
    });
  const disconnect = (c: BankConnection) => {
    if (
      !confirm(`¿Desconectar ${c.name}? Dejará de sincronizarse hasta que lo vuelvas a conectar.`)
    )
      return;
    void act(async () => {
      await api.send("DELETE", `/api/bank/${c.aspsp}`, OkResponse);
      s.reload();
      notifyChanged();
    });
  };

  return (
    <section className="pantalla">
      <Cabecera titulo="Banco" />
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
                  Banco sin configurar: faltan el id de la aplicación y la clave en el servidor.
                </Empty>
              </Cristal>
            ) : null}
            {d.connections.map((c) => {
              const connected = c.validUntil !== null;
              const problems = connectionProblems(c, now);
              return (
                <Cristal as="article" key={c.aspsp} className="bank-card">
                  <h3>
                    {c.name}{" "}
                    <span className={problems.length > 0 ? "error" : "muted"}>{c.status}</span>
                  </h3>
                  {connected ? (
                    <p>
                      Permiso hasta {formatDate(c.validUntil ?? "")} ({c.daysLeft} días). Última
                      sincronización:{" "}
                      {c.lastSyncAt
                        ? `${time(c.lastSyncAt)} (${c.lastSyncOk ? "bien" : "con error"})`
                        : "nunca"}
                      .
                    </p>
                  ) : null}
                  {c.lastError ? <p className="error">{c.lastError}</p> : null}
                  {c.authorizingSince ? (
                    <p className="muted">
                      Autorización en marcha desde las {c.authorizingSince.slice(11, 16)}.
                    </p>
                  ) : null}
                  <ul>
                    {c.accounts.map((a) => (
                      <li key={a.accountId}>
                        {a.name} · ···{a.ibanLast4}
                      </li>
                    ))}
                    {c.unlinkedAccounts.map((a, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: lista fija sin identificador
                      <li key={i} className="muted">
                        Sin asociar: {a.name ?? "cuenta sin nombre"}
                        {a.ibanLast4 ? ` · ···${a.ibanLast4}` : ""}
                      </li>
                    ))}
                  </ul>
                  <p>
                    <button
                      type="button"
                      disabled={busy || !d.configured || sinServidor}
                      title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                      onClick={() => void connect(c)}
                    >
                      {connected ? "Renovar" : "Conectar"}
                    </button>{" "}
                    {connected ? (
                      <button
                        type="button"
                        disabled={busy || sinServidor}
                        title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                        onClick={() => disconnect(c)}
                      >
                        Desconectar
                      </button>
                    ) : null}
                  </p>
                </Cristal>
              );
            })}
            {d.mismatches.length > 0 ? (
              <ul className="warning">
                {d.mismatches.map((m) => (
                  <li key={m.accountId}>
                    {m.accountName} ({formatDate(m.date)}): el banco dice{" "}
                    {formatCents(m.bankBalanceCents)}, el libro {formatCents(m.ledgerBalanceCents)}.
                  </li>
                ))}
              </ul>
            ) : null}
            <p>
              <button
                type="button"
                disabled={busy || !d.configured || sinServidor}
                title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
                onClick={() => void sync()}
              >
                Sincronizar ahora
              </button>
            </p>
            <Cristal>
              <h3>Últimas ejecuciones</h3>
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
                        <tr
                          key={r.id}
                          title={r.error ?? r.accounts.find((a) => a.error)?.error ?? ""}
                        >
                          <td>{time(r.startedAt)}</td>
                          <td>{TRIGGER_LABEL[r.trigger]}</td>
                          <td>{RESULT_LABEL[r.result]}</td>
                          <td className="num">{r.accounts.reduce((n, a) => n + a.newCount, 0)}</td>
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
          </>
        )}
      </Status>
    </section>
  );
}
