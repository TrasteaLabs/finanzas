/**
 * Ajustes, «Cuentas» (encargo 019): dar de alta una cuenta con el arranque ya terminado, cambiarle
 * el nombre, el IBAN o los últimos dígitos, archivarla o recuperarla y, desde el 020, cambiar el
 * orden en que se ven (con «Subir» y «Bajar», también con teclado). Usa la misma hoja que el
 * asistente (`CuentaForm`).
 */
import { formatCents, TEXTS } from "@finanzas/panel";
import { ACCOUNT_TEMPLATES, accountTemplate } from "@finanzas/schema";
import {
  type AccountSummary,
  MoveOrphanRulesResponse,
  OrphanRulesResponse,
  SetupResponse,
} from "@finanzas/schema/api";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useApi } from "../ApiContext";
import { Pildora } from "../cristal";
import { Status } from "../ui";
import { useLoad } from "../useLoad";
import { CuentaForm, madridToday } from "./Setup";

/** Lo pequeño de cada cuenta: su banco y su saldo de hoy, o que espera su primer extracto. */
function subDe(a: AccountSummary): string {
  const label = (a.setup && accountTemplate(a.setup.template)?.label) ?? a.institution ?? "Cuenta";
  if (a.setup?.pending) return `${label} · ${TEXTS.pendingAccount}`;
  return `${label} · ${formatCents(a.balanceCents)}`;
}

/**
 * Las reglas limitadas a una cuenta que ya no existe (019; pasa al empezar un libro nuevo): se
 * pasan a una de las cuentas de ahora o a todas. No sale nada si no hay ninguna.
 */
export function ReglasHuerfanas({ cuentas }: { cuentas: readonly AccountSummary[] }) {
  const api = useApi();
  const s = useLoad(() => api.get("/api/rules/orphans", OrphanRulesResponse), "reglas-huerfanas");
  const [destino, setDestino] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const orphans = s.data?.orphans ?? [];
  if (orphans.length === 0) return msg ? <p className="pie">{msg}</p> : null;

  async function pasar(from: string) {
    const to = destino[from] ?? "";
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.send("POST", "/api/rules/orphans/move", MoveOrphanRulesResponse, {
        from,
        to: to === "" ? null : to,
      });
      setMsg(
        `${r.moved === 1 ? "Regla pasada" : `${r.moved} reglas pasadas`}${
          r.applied > 0 ? `; han clasificado ${r.applied} movimientos` : ""
        }.`,
      );
      s.reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="huerfanas" data-testid="reglas-huerfanas">
      <h5 className="sub-t">Reglas de cuentas que ya no están</h5>
      {orphans.map((o) => (
        <div key={o.accountId} className="fila-cuenta">
          <div>
            <div className="n">
              {o.count === 1 ? "1 regla" : `${o.count} reglas`} de «{o.accountId}»
            </div>
            <label className="s">
              Pasarlas a{" "}
              <select
                value={destino[o.accountId] ?? ""}
                onChange={(e) => setDestino({ ...destino, [o.accountId]: e.target.value })}
              >
                <option value="">todas las cuentas</option>
                {cuentas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="acc">
            <Pildora
              mini
              escribe
              disabled={busy}
              aria-label={`Pasar las reglas de ${o.accountId}`}
              onClick={() => void pasar(o.accountId)}
            >
              Pasar
            </Pildora>
          </div>
        </div>
      ))}
      {msg && <p className="pie">{msg}</p>}
    </div>
  );
}

export function CuentasAjustes({ now = () => new Date() }: { now?: () => Date }) {
  const api = useApi();
  const s = useLoad(() => api.get("/api/setup", SetupResponse), "ajustes-cuentas");
  const [editando, setEditando] = useState<string | "nueva" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = madridToday(now());
  // Al abrir la hoja de una cuenta (o la de una nueva), el foco va a su primer campo: el botón que
  // la abrió desaparece y el teclado se quedaría sin sitio.
  const zona = useRef<HTMLElement>(null);
  useEffect(() => {
    if (editando === null) return;
    zona.current?.querySelector<HTMLElement>("form input, form select")?.focus();
  }, [editando]);

  // Orden (020): tras subir o bajar una cuenta, el foco sigue en el botón que se pulsó (o en el
  // otro de la misma cuenta si ese ya no se puede pulsar), aunque la fila haya cambiado de sitio.
  const [foco, setFoco] = useState<{ id: string; dir: "up" | "down" } | null>(null);
  useEffect(() => {
    if (foco === null || s.loading) return;
    const fila = zona.current?.querySelector<HTMLElement>(`[data-cuenta="${foco.id}"]`);
    const boton =
      fila?.querySelector<HTMLButtonElement>(`[data-dir="${foco.dir}"]:not(:disabled)`) ??
      fila?.querySelector<HTMLButtonElement>("[data-dir]:not(:disabled)");
    boton?.focus();
  }, [foco, s.loading]);

  async function mover(ids: readonly string[], index: number, dir: "up" | "down") {
    const to = dir === "up" ? index - 1 : index + 1;
    const id = ids[index];
    if (id === undefined || to < 0 || to >= ids.length) return;
    const next = [...ids];
    next.splice(index, 1);
    next.splice(to, 0, id);
    setBusy(true);
    setError(null);
    try {
      await api.send("PUT", "/api/accounts/order", z.unknown(), { ids: next });
      setFoco({ id, dir });
      s.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function archivar(id: string, archived: boolean) {
    setBusy(true);
    setError(null);
    try {
      await api.send("PATCH", `/api/accounts/${encodeURIComponent(id)}`, z.unknown(), {
        archived,
      });
      s.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section ref={zona} className="cristal tarjeta ajuste-grupo" aria-label="Tus cuentas">
      <div className="t-cab">
        <h4>Tus cuentas</h4>
      </div>
      <Status s={s} filas={3}>
        {(d) => {
          const taken = new Set(d.accounts.map((a) => a.id));
          const plantillas = ACCOUNT_TEMPLATES.filter(
            (t) => t.fixedId === null || !taken.has(t.fixedId),
          );
          // Las del manifiesto aún sin importar no se cambian desde aquí: no están en la base.
          const cuentas = d.accounts.filter((a) => a.imported);
          return (
            <>
              <ul className="cuentas-arranque" aria-label="Tus cuentas, en el orden en que se ven">
                {cuentas.map((a, i) =>
                  editando === a.id ? (
                    <li key={a.id}>
                      <CuentaForm
                        data={d}
                        today={today}
                        cuenta={a}
                        plantillas={plantillas}
                        onCancel={() => setEditando(null)}
                        onSaved={() => {
                          setEditando(null);
                          s.reload();
                        }}
                      />
                    </li>
                  ) : (
                    <li
                      key={a.id}
                      className="fila-cuenta"
                      data-testid="cuenta-ajustes"
                      data-cuenta={a.id}
                    >
                      <div>
                        <div className="n">{a.name}</div>
                        <div className="s">{subDe(a)}</div>
                      </div>
                      <div className="acc">
                        <Pildora
                          mini
                          escribe
                          data-dir="up"
                          disabled={busy || i === 0}
                          aria-label={`Subir ${a.name}`}
                          onClick={() =>
                            void mover(
                              cuentas.map((c) => c.id),
                              i,
                              "up",
                            )
                          }
                        >
                          Subir
                        </Pildora>
                        <Pildora
                          mini
                          escribe
                          data-dir="down"
                          disabled={busy || i === cuentas.length - 1}
                          aria-label={`Bajar ${a.name}`}
                          onClick={() =>
                            void mover(
                              cuentas.map((c) => c.id),
                              i,
                              "down",
                            )
                          }
                        >
                          Bajar
                        </Pildora>
                        <Pildora
                          mini
                          onClick={() => setEditando(a.id)}
                          aria-label={`Cambiar ${a.name}`}
                        >
                          Cambiar
                        </Pildora>
                        <Pildora
                          mini
                          escribe
                          disabled={busy}
                          aria-label={`Archivar ${a.name}`}
                          onClick={() => void archivar(a.id, true)}
                        >
                          Archivar
                        </Pildora>
                      </div>
                    </li>
                  ),
                )}
              </ul>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              {editando === "nueva" ? (
                <CuentaForm
                  data={d}
                  today={today}
                  plantillas={plantillas}
                  despues
                  onCancel={() => setEditando(null)}
                  onSaved={() => {
                    setEditando(null);
                    s.reload();
                  }}
                />
              ) : (
                editando === null && (
                  <div>
                    <Pildora icono="add" onClick={() => setEditando("nueva")}>
                      Añadir una cuenta
                    </Pildora>
                  </div>
                )
              )}
              <p className="pie">
                El orden de aquí es el de Inicio, Patrimonio y los selectores. Archivar una cuenta
                la quita de la app sin borrar nada. Solo se puede sin dinero dentro, o si aún no
                tiene movimientos.
              </p>
              <ReglasHuerfanas cuentas={cuentas} />
              {(d.archived ?? []).length > 0 && (
                <>
                  <h5 className="sub-t">Archivadas</h5>
                  <ul className="cuentas-arranque">
                    {(d.archived ?? []).map((a) => (
                      <li key={a.id} className="fila-cuenta">
                        <div>
                          <div className="n">{a.name}</div>
                        </div>
                        <div className="acc">
                          <Pildora
                            mini
                            escribe
                            disabled={busy}
                            aria-label={`Recuperar ${a.name}`}
                            onClick={() => void archivar(a.id, false)}
                          >
                            Recuperar
                          </Pildora>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          );
        }}
      </Status>
    </section>
  );
}
