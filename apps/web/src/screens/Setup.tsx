/**
 * Primera vez (encargo 018): aparece cuando el servidor no tiene ninguna cuenta, o se empezó y no se
 * terminó. Tres pasos: cómo empezar (de cero o con el historial), tus cuentas (una a una, con su
 * saldo) y traer movimientos (conectar el banco o subir un extracto; se puede dejar para luego).
 */
import { formatCents, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import {
  ACCOUNT_TEMPLATES,
  type AccountTemplate,
  type AccountTemplateId,
  accountTemplate,
  nextDay,
  type StartMode,
} from "@finanzas/schema";
import {
  type AccountSummary,
  BankAuthorizeResponse,
  BankStatusResponse,
  ImportResponse,
  SetupResponse,
} from "@finanzas/schema/api";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useApi } from "../ApiContext";
import { useSinServidor } from "../conexion";
import { Cristal, Marca, Pildora } from "../cristal";
import { formatLongDate } from "../format";
import { Status } from "../ui";
import { useLoad } from "../useLoad";
import { ImportReport } from "./Import";
import { parseMoney } from "./LoanNew";

/** Hoy en Madrid (YYYY-MM-DD). */
export const madridToday = (d: Date): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(d);

/** El último día del mes anterior a `today`: la fecha de corte que se propone. */
export function lastDayOfPreviousMonth(today: string): string {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1, 0));
  return d.toISOString().slice(0, 10);
}

/** El día anterior a `date`. */
const dayBefore = (date: string): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** «1.234,56», «-50» o «0» → céntimos; `null` si no se entiende. */
export function parseBalance(text: string): number | null {
  const t = text.trim().replace(/\s*€$/, "");
  const negative = /^[-−]/.test(t);
  const cents = parseMoney(negative ? t.slice(1).trim() : t);
  if (cents === null) return null;
  return negative ? -cents : cents;
}

const Empty = z.unknown();

const PASOS = ["Cómo empezar", "Tus cuentas", "Tus movimientos"] as const;

/** El asistente entero. `onDone` cuando se termina: la app enseña el panel. */
export function Setup({
  onDone,
  now = () => new Date(),
  open = (url: string) => {
    window.open(url, "_blank", "noopener");
  },
}: {
  onDone: () => void;
  now?: () => Date;
  open?: (url: string) => void;
}) {
  const api = useApi();
  const s = useLoad(() => api.get("/api/setup", SetupResponse), "setup");
  const [paso, setPaso] = useState<number | null>(null);
  const today = madridToday(now());
  const actual = paso ?? (s.data?.start ? 2 : 1);
  // Al cambiar de paso, el foco va a su título: el botón pulsado desaparece y el lector lo anuncia.
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    if (paso !== null) main.current?.querySelector<HTMLElement>("section h2")?.focus();
  }, [paso]);

  return (
    <main className="arranque" ref={main}>
      <div className="marca">
        <Marca />
        <h1>Finanzas</h1>
      </div>
      <ol className="pasos" aria-label="Pasos">
        {PASOS.map((p, i) => (
          <li key={p} aria-current={actual === i + 1 ? "step" : undefined}>
            <span className="num">{i + 1}</span>
            {p}
          </li>
        ))}
      </ol>
      <Status s={s} filas={4}>
        {(d) =>
          actual === 1 ? (
            <Forma
              data={d}
              today={today}
              onSaved={() => {
                s.reload();
                setPaso(2);
              }}
            />
          ) : actual === 2 ? (
            <Cuentas
              data={d}
              today={today}
              reload={s.reload}
              onBack={() => setPaso(1)}
              onNext={() => setPaso(3)}
            />
          ) : (
            <Movimientos
              data={d}
              today={today}
              reload={s.reload}
              open={open}
              onBack={() => setPaso(2)}
              onDone={onDone}
            />
          )
        }
      </Status>
    </main>
  );
}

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
  return { busy, error, setError, act };
}

function Fallo({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="error">
      {children}
    </p>
  );
}

// --- Paso 1 -----------------------------------------------------------------------------------

const FORMAS: { mode: StartMode; titulo: string; texto: string }[] = [
  {
    mode: "FROM_ZERO",
    titulo: "De cero",
    texto:
      "Pones el saldo de cada cuenta a una fecha y la app cuenta desde el día siguiente. No hay que clasificar nada antiguo, porque aprende con lo que va llegando.",
  },
  {
    mode: "WITH_HISTORY",
    titulo: "Con el historial",
    texto:
      "Subes los extractos antiguos de cada cuenta y su saldo sale de ellos. Tienes todo el pasado, pero al principio toca revisar muchos movimientos.",
  },
];

function Forma({
  data,
  today,
  onSaved,
}: {
  data: SetupResponse;
  today: string;
  onSaved: () => void;
}) {
  const api = useApi();
  const [mode, setMode] = useState<StartMode | null>(data.start?.mode ?? null);
  const [cutoff, setCutoff] = useState(data.start?.cutoffDate ?? lastDayOfPreviousMonth(today));
  const { busy, error, act } = useAccion();
  const yesterday = dayBefore(today);
  const cutoffOk = cutoff !== "" && cutoff <= yesterday;

  return (
    <Cristal as="section" className="paso" aria-labelledby="paso-1">
      <h2 id="paso-1" tabIndex={-1}>
        ¿Cómo quieres empezar?
      </h2>
      <div className="opciones">
        {FORMAS.map((f) => (
          <button
            key={f.mode}
            type="button"
            className="opcion t"
            aria-pressed={mode === f.mode}
            onClick={() => setMode(f.mode)}
          >
            <span className="o-t">{f.titulo}</span>
            <span className="o-s">{f.texto}</span>
          </button>
        ))}
      </div>
      {mode === "FROM_ZERO" && (
        <label>
          Saldos a día
          <input
            type="date"
            value={cutoff}
            max={yesterday}
            onChange={(e) => setCutoff(e.target.value)}
          />
          <span className="muted small">
            {cutoffOk
              ? `Lo normal, el último día de un mes. Contará desde el ${formatLongDate(nextDayOf(cutoff))}.`
              : "Tiene que ser un día que ya haya terminado."}
          </span>
        </label>
      )}
      {mode === "FROM_ZERO" &&
        data.accounts.length > 0 &&
        data.start?.cutoffDate != null &&
        cutoffOk &&
        cutoff !== data.start.cutoffDate && (
          <p className="aviso-arranque" data-testid="aviso-corte">
            Tus cuentas tienen el saldo del {formatLongDate(data.start.cutoffDate)}. Después te
            pediré confirmarlo o corregirlo para la fecha nueva.
          </p>
        )}
      {error && <Fallo>{error}</Fallo>}
      <div className="acciones">
        <Pildora
          variante="prim"
          escribe
          disabled={busy || mode === null || (mode === "FROM_ZERO" && !cutoffOk)}
          onClick={() =>
            void act(async () => {
              await api.send("PUT", "/api/setup", SetupResponse, {
                mode,
                cutoffDate: mode === "FROM_ZERO" ? cutoff : null,
              });
              onSaved();
            })
          }
        >
          Seguir
        </Pildora>
      </div>
    </Cristal>
  );
}

const nextDayOf = (date: string): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

// --- Paso 2 -----------------------------------------------------------------------------------

/** El saldo de una cuenta en la lista: a la fecha de corte, o «del primer extracto». */
function saldoDe(a: AccountSummary): string {
  if (a.setup?.pending) return "Su saldo saldrá del primer extracto";
  return `${formatCents(a.openingBalanceCents)} al terminar el ${formatLongDate(dayBefore(a.openingDate))}`;
}

const templateOf = (a: AccountSummary): AccountTemplate | undefined =>
  a.setup ? accountTemplate(a.setup.template) : undefined;

function Cuentas({
  data,
  today,
  reload,
  onBack,
  onNext,
}: {
  data: SetupResponse;
  today: string;
  reload: () => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const api = useApi();
  const [editando, setEditando] = useState<string | "nueva" | null>(
    data.accounts.length === 0 ? "nueva" : null,
  );
  const { busy, error, act } = useAccion();
  const taken = new Set(data.accounts.map((a) => a.id));
  const disponibles = ACCOUNT_TEMPLATES.filter((t) => t.fixedId === null || !taken.has(t.fixedId));
  const mode = data.start?.mode ?? "FROM_ZERO";
  const viejas = data.accounts.filter((a) => a.setup?.staleCutoff);
  const corte = data.start?.cutoffDate ?? null;

  return (
    <Cristal as="section" className="paso" aria-labelledby="paso-2">
      <h2 id="paso-2" tabIndex={-1}>
        Tus cuentas
      </h2>
      <p className="muted">
        {mode === "FROM_ZERO" && data.start?.cutoffDate
          ? `Añade cada cuenta con el saldo que tenía al terminar el ${formatLongDate(data.start.cutoffDate)}. Lo ves en la app del banco.`
          : "Añade cada cuenta. Su saldo de inicio saldrá del primer extracto que subas."}
      </p>
      {data.accounts.length > 0 && (
        <ul className="cuentas-arranque">
          {data.accounts.map((a) =>
            editando === a.id ? (
              <li key={a.id}>
                <CuentaForm
                  data={data}
                  today={today}
                  cuenta={a}
                  plantillas={disponibles}
                  onCancel={() => setEditando(null)}
                  onSaved={() => {
                    setEditando(null);
                    reload();
                  }}
                />
              </li>
            ) : (
              <li key={a.id} className="fila-cuenta">
                <div>
                  <div className="n">{a.name}</div>
                  <div className="s">
                    {templateOf(a)?.label ?? a.institution ?? "Cuenta"} · {saldoDe(a)}
                  </div>
                  {a.setup?.staleCutoff && corte !== null && (
                    <div className="aviso-arranque" data-testid="saldo-viejo">
                      Cambiaste la fecha de corte. ¿Tenía este mismo saldo al terminar el{" "}
                      {formatLongDate(corte)}?
                    </div>
                  )}
                </div>
                {a.setup?.editable && (
                  <div className="acc">
                    {a.setup.staleCutoff && corte !== null && (
                      <Pildora
                        mini
                        variante="prim"
                        escribe
                        disabled={busy}
                        aria-label={`Es el mismo saldo en ${a.name}`}
                        onClick={() =>
                          void act(async () => {
                            await api.send("PATCH", `/api/accounts/${a.id}`, Empty, {
                              opening: {
                                kind: "CUTOFF",
                                balanceAsOf: corte,
                                balanceCents: a.openingBalanceCents,
                              },
                            });
                            reload();
                          })
                        }
                      >
                        Es el mismo
                      </Pildora>
                    )}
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
                      aria-label={`Quitar ${a.name}`}
                      onClick={() =>
                        void act(async () => {
                          await api.send("DELETE", `/api/accounts/${a.id}`, Empty);
                          reload();
                        })
                      }
                    >
                      Quitar
                    </Pildora>
                  </div>
                )}
              </li>
            ),
          )}
        </ul>
      )}
      {error && <Fallo>{error}</Fallo>}
      {editando === "nueva" ? (
        <CuentaForm
          data={data}
          today={today}
          plantillas={disponibles}
          onCancel={data.accounts.length === 0 ? undefined : () => setEditando(null)}
          onSaved={() => {
            setEditando(null);
            reload();
          }}
        />
      ) : (
        editando === null && (
          <div>
            <Pildora icono="add" onClick={() => setEditando("nueva")}>
              Añadir otra cuenta
            </Pildora>
          </div>
        )
      )}
      {data.start?.mode === "FROM_ZERO" &&
        data.accounts.some((a) => a.setup?.template === "myinvestor") && (
          <p className="muted small" data-testid="aviso-fondo">
            El fondo de MyInvestor empieza sin participaciones. Al terminar, pon las que tienes y lo
            invertido en Patrimonio, Inversión, «Mis participaciones».
          </p>
        )}
      <div className="acciones">
        <Pildora onClick={onBack}>Atrás</Pildora>
        <Pildora
          variante="prim"
          disabled={data.accounts.length === 0 || editando !== null || viejas.length > 0}
          onClick={onNext}
        >
          Seguir
        </Pildora>
      </div>
    </Cristal>
  );
}

/** «ES00 1234…» → IBAN; «1234» → últimos dígitos; vacío → ninguno de los dos (019). */
export function readAccountId(text: string): { iban: string | null; digits: string | null } {
  const t = text.replace(/\s+/g, "").toUpperCase();
  if (t === "") return { iban: null, digits: null };
  if (/^\d{4,10}$/.test(t)) return { iban: null, digits: t };
  return { iban: t, digits: null };
}

/**
 * Alta o cambio de una cuenta: el asistente y Ajustes, «Cuentas» (019). `despues`: con el arranque
 * ya terminado, la cuenta nueva pide siempre su saldo y la fecha de ese saldo.
 */
export function CuentaForm({
  data,
  today,
  cuenta,
  plantillas,
  onCancel,
  onSaved,
  despues = false,
}: {
  data: SetupResponse;
  today: string;
  cuenta?: AccountSummary;
  plantillas: readonly AccountTemplate[];
  onCancel: (() => void) | undefined;
  onSaved: () => void;
  despues?: boolean;
}) {
  const api = useApi();
  const editing = cuenta !== undefined;
  // Una cuenta del manifiesto solo cambia de nombre: su IBAN y su inicio están en el servidor.
  const deLaApp = !editing || cuenta.setup !== undefined;
  const [templateId, setTemplateId] = useState<AccountTemplateId>(
    cuenta?.setup?.template ?? (plantillas[0]?.id as AccountTemplateId),
  );
  const template = accountTemplate(templateId);
  const [name, setName] = useState(cuenta?.name ?? template?.defaultName ?? "");
  const [nameTouched, setNameTouched] = useState(editing);
  const [iban, setIban] = useState(cuenta?.iban ?? cuenta?.setup?.digits ?? "");
  const [saldo, setSaldo] = useState(
    cuenta && !cuenta.setup?.pending
      ? formatCents(cuenta.openingBalanceCents).replace(/\s*€$/, "")
      : "",
  );
  const { busy, error, setError, act } = useAccion();
  const mode = despues ? "WITH_HISTORY" : (data.start?.mode ?? "FROM_ZERO");
  const cutoff = despues ? null : (data.start?.cutoffDate ?? null);
  const yesterday = dayBefore(today);
  // Empezando de cero, o si sus extractos no traen el saldo, el saldo va a una fecha.
  // Una cuenta que ya sacó su inicio del extracto también deja corregirlo (un Norma 43 no trae saldo
  // por movimiento y la deja en 0).
  const conSaldo =
    deLaApp &&
    cuenta?.setup?.editable !== false &&
    (despues ||
      mode === "FROM_ZERO" ||
      template?.fromExtract !== true ||
      (cuenta?.setup?.openingKind === "FROM_EXTRACT" && cuenta.setup.pending === false));
  const conNumero = deLaApp && template !== undefined && template.parsers !== null;
  const [fecha, setFecha] = useState(
    cuenta && !cuenta.setup?.pending ? dayBefore(cuenta.openingDate) : (cutoff ?? yesterday),
  );
  const balanceAsOf = mode === "FROM_ZERO" && cutoff !== null ? cutoff : fecha;

  function submit() {
    const cents = parseBalance(saldo === "" ? "0" : saldo);
    if (name.trim() === "") return setError("Ponle un nombre a la cuenta.");
    if (conSaldo && (saldo.trim() === "" || cents === null)) {
      return setError("Escribe el saldo en euros, por ejemplo 1.234,56.");
    }
    const opening = conSaldo
      ? { kind: "CUTOFF", balanceAsOf, balanceCents: cents }
      : { kind: "FROM_EXTRACT" };
    const numero = readAccountId(iban);
    // Al cambiar una cuenta, el inicio solo se manda si cambia y aún se puede cambiar: así renombrar
    // una cuenta que ya tiene movimientos no choca con su inicio.
    const sameOpening =
      opening.kind === "FROM_EXTRACT"
        ? cuenta?.setup?.openingKind === "FROM_EXTRACT"
        : cuenta?.openingBalanceCents === cents && cuenta?.openingDate === nextDay(balanceAsOf);
    const sendOpening = deLaApp && !sameOpening && cuenta?.setup?.editable !== false;
    void act(async () => {
      if (editing) {
        await api.send("PATCH", `/api/accounts/${cuenta.id}`, z.unknown(), {
          name: name.trim(),
          ...(conNumero ? numero : {}),
          ...(sendOpening ? { opening } : {}),
        });
      } else {
        await api.send("POST", "/api/accounts", z.unknown(), {
          template: templateId,
          name: name.trim(),
          ...(conNumero && numero.iban !== null ? { iban: numero.iban } : {}),
          ...(conNumero && numero.digits !== null ? { digits: numero.digits } : {}),
          opening,
        });
      }
      onSaved();
    });
  }

  return (
    <form
      className="cuenta-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {!editing && (
        <label>
          Banco o tipo de cuenta
          <select
            value={templateId}
            onChange={(e) => {
              const t = accountTemplate(e.target.value);
              setTemplateId(e.target.value as AccountTemplateId);
              if (!nameTouched) setName(t?.defaultName ?? "");
            }}
          >
            {plantillas.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          {template && <span className="muted small">{template.hint}</span>}
        </label>
      )}
      <label>
        Nombre
        <input
          value={name}
          maxLength={60}
          onChange={(e) => {
            setName(e.target.value);
            setNameTouched(true);
          }}
        />
      </label>
      {conNumero && (
        <label>
          IBAN o últimos dígitos
          <input
            value={iban}
            autoComplete="off"
            spellCheck={false}
            placeholder="ES00 0000 0000 0000 0000 0000"
            onChange={(e) => setIban(e.target.value)}
          />
          <span className="muted small">
            {template?.bank
              ? "Con ellos sus extractos se reconocen solos. Para conectar el banco, el IBAN entero."
              : "Con ellos sus extractos se reconocen solos al subirlos."}
          </span>
        </label>
      )}
      {conSaldo && (
        <div className="fila-campos">
          <label>
            {mode === "FROM_ZERO" && cutoff !== null
              ? `Saldo al terminar el ${formatLongDate(cutoff)}`
              : "Saldo"}
            <input
              value={saldo}
              inputMode="decimal"
              placeholder="0,00"
              onChange={(e) => setSaldo(e.target.value)}
            />
          </label>
          {!(mode === "FROM_ZERO" && cutoff !== null) && (
            <label>
              A día
              <input
                type="date"
                value={fecha}
                max={yesterday}
                onChange={(e) => setFecha(e.target.value)}
              />
            </label>
          )}
        </div>
      )}
      {error && <Fallo>{error}</Fallo>}
      <div className="acciones">
        {onCancel && (
          <Pildora mini onClick={onCancel}>
            Cancelar
          </Pildora>
        )}
        <Pildora mini variante="prim" type="submit" escribe disabled={busy}>
          {editing ? "Guardar" : "Añadir cuenta"}
        </Pildora>
      </div>
    </form>
  );
}

// --- Paso 3 -----------------------------------------------------------------------------------

/** Días que el banco da hacia atrás la primera vez que se conecta (`DEFAULT_LOOKBACK_DAYS`). */
export const BANK_LOOKBACK_DAYS = 90;

/**
 * El hueco que deja el banco empezando de cero con una fecha de corte de hace más de 90 días
 * (019): del día siguiente al corte hasta el anterior a lo que el banco da, en las cuentas del
 * banco que aún no tienen un extracto que llegue hasta ahí. `null` si no hay hueco.
 */
export function huecoBanco(
  data: SetupResponse,
  today: string,
): { desde: string; hasta: string; cuentas: string[] } | null {
  const cutoff = data.start?.mode === "FROM_ZERO" ? data.start.cutoffDate : null;
  if (cutoff === null || cutoff === undefined) return null;
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - BANK_LOOKBACK_DAYS);
  const ventana = d.toISOString().slice(0, 10);
  const desde = nextDayOf(cutoff);
  if (desde >= ventana) return null;
  const cuentas = data.accounts
    .filter((a) => templateOf(a)?.bank && (a.lastMovementDate ?? "") < ventana)
    .map((a) => a.name);
  return cuentas.length === 0 ? null : { desde, hasta: dayBefore(ventana), cuentas };
}

function Movimientos({
  data,
  today,
  reload,
  open,
  onBack,
  onDone,
}: {
  data: SetupResponse;
  today: string;
  reload: () => void;
  open: (url: string) => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const api = useApi();
  const mode = data.start?.mode ?? "FROM_ZERO";
  const conBanco = data.accounts.filter((a) => templateOf(a)?.bank);
  const conExtracto = data.accounts.filter((a) => templateOf(a)?.parsers !== null);
  const pendientes = data.accounts.filter((a) => a.setup?.pending);
  const hueco = huecoBanco(data, today);
  const { busy, error, act } = useAccion();

  return (
    <Cristal as="section" className="paso" aria-labelledby="paso-3">
      <h2 id="paso-3" tabIndex={-1}>
        Trae tus movimientos
      </h2>
      <p className="muted">
        {mode === "FROM_ZERO"
          ? "Conecta el banco para que lleguen solos cada mañana, o sube un extracto. Lo de antes del inicio no se trae, porque ya está en el saldo. Puedes dejarlo para luego."
          : "Sube primero un extracto de cada cuenta, que es de donde sale su saldo de inicio. Si tienes varios, empieza por el más antiguo. Después puedes conectar el banco para que lleguen solos."}
      </p>
      {pendientes.length > 0 && (
        <p className="muted" data-testid="pendientes">
          Falta el primer extracto de {pendientes.map((a) => a.name).join(", ")}.
        </p>
      )}
      {hueco && (
        <p className="aviso-arranque" data-testid="hueco-banco">
          El banco solo da los últimos {BANK_LOOKBACK_DAYS} días. Del {formatLongDate(hueco.desde)}{" "}
          al {formatLongDate(hueco.hasta)} no llegaría nada de {hueco.cuentas.join(", ")}: sube un
          extracto que cubra esos días.
        </p>
      )}
      {conBanco.length > 0 && <Banco open={open} />}
      {conExtracto.length > 0 && <Extracto cuentas={conExtracto} onImported={reload} />}
      {error && <Fallo>{error}</Fallo>}
      <div className="acciones">
        <Pildora onClick={onBack}>Atrás</Pildora>
        <Pildora
          variante="prim"
          escribe
          disabled={busy}
          onClick={() =>
            void act(async () => {
              await api.send("POST", "/api/setup/finish", SetupResponse);
              onDone();
            })
          }
        >
          Ir al panel
        </Pildora>
      </div>
      <p className="muted small">
        Más tarde, los extractos se suben en Ajustes → Importar y el banco se conecta en Ajustes →
        Banco.
      </p>
    </Cristal>
  );
}

function Banco({ open }: { open: (url: string) => void }) {
  const api = useApi();
  const s = useLoad(() => api.get("/api/bank/status", BankStatusResponse), "arranque-banco");
  const { busy, error, act } = useAccion();
  const [abierto, setAbierto] = useState(false);
  if (s.error)
    return <p className="muted">No se pudo saber si el banco está configurado: {s.error}</p>;
  if (!s.data) return null;
  const bbva = s.data.connections.find((c) => c.aspsp === "bbva");
  if (!s.data.configured || bbva === undefined)
    return (
      <div className="zona-arranque">
        <h3>Conectar el banco</h3>
        <p className="muted">
          La conexión con el banco no está configurada en este servidor. Sube un extracto o déjalo
          para luego.
        </p>
      </div>
    );
  const conectado = bbva.validUntil !== null && bbva.status === "ACTIVE";
  return (
    <div className="zona-arranque">
      <h3>Conectar el banco</h3>
      {conectado ? (
        <p>
          {bbva.name} conectado. Los movimientos llegarán solos cada mañana.
          {bbva.unlinkedAccounts.length > 0 &&
            " Alguna cuenta del banco no se ha emparejado. Revisa su IBAN en el paso anterior."}
        </p>
      ) : (
        <>
          <p className="muted">
            Se abre la web de {bbva.name} para dar permiso. Cuando termines, vuelve a esta pestaña.
          </p>
          <div>
            <Pildora
              icono="sync"
              escribe
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const r = await api.send(
                    "POST",
                    `/api/bank/${bbva.aspsp}/authorize`,
                    BankAuthorizeResponse,
                    { client: "WEB" },
                  );
                  open(r.url);
                  setAbierto(true);
                })
              }
            >
              Conectar con {bbva.name}
            </Pildora>{" "}
            {abierto && (
              <Pildora icono="refresh" onClick={s.reload}>
                Ya he vuelto
              </Pildora>
            )}
          </div>
        </>
      )}
      {error && <Fallo>{error} Puedes subir un extracto o dejarlo para luego.</Fallo>}
    </div>
  );
}

function Extracto({ cuentas, onImported }: { cuentas: AccountSummary[]; onImported: () => void }) {
  const api = useApi();
  const sinServidor = useSinServidor();
  const [accountId, setAccountId] = useState(cuentas[0]?.id ?? "");
  const [report, setReport] = useState<ImportResponse | null>(null);
  const { busy, error, act } = useAccion();
  const accName = (id: string) => cuentas.find((a) => a.id === id)?.name ?? id;
  return (
    <div className="zona-arranque">
      <h3>Subir un extracto</h3>
      <div className="fila-campos apilada">
        <label>
          Cuenta
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {cuentas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Fichero (CSV, xlsx o Norma 43)
          <input
            type="file"
            disabled={busy || sinServidor}
            title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              const form = new FormData();
              form.set("file", f);
              form.set("accountId", accountId);
              setReport(null);
              void act(async () => {
                setReport(await api.upload("/api/imports", ImportResponse, form));
                onImported();
              });
            }}
          />
        </label>
      </div>
      {busy && <p className="muted">Importando…</p>}
      {error && <Fallo>{error}</Fallo>}
      {report && <ImportReport report={report} accName={accName} dentro />}
    </div>
  );
}
