/**
 * Ajustes (encargo 021): una portada corta con entradas agrupadas por lo que uno quiere hacer, cada
 * una con su estado, y una página por entrada. El orden y los nombres salen de `GRUPOS_AJUSTES`
 * (`@finanzas/panel`), los mismos del móvil.
 *
 * Ajustes de avisos (encargo 008, P3; H14): qué avisa (siete tipos y el resumen), cuándo, y las
 * cifras que fijó la coordinadora como valores por defecto. Se validan aquí con las mismas reglas
 * que el servidor (`AlertSettings`) y, si el servidor aún rechaza algo, su frase sale en el campo.
 */

import {
  ALERT_TEXTS,
  capText,
  dayName,
  type EntradaAjustesId,
  estadoAvisos,
  estadoBancos,
  estadoCuentas,
  estadoPrivacidad,
  explainCap,
  GOAL_TEXTS,
  GRUPOS_AJUSTES,
  parseMoney,
  SELLO,
  versionTexto,
} from "@finanzas/panel";
import { AlertSettings, DEFAULT_ALERT_SETTINGS } from "@finanzas/schema";
import { AccountsResponse, BankStatusResponse } from "@finanzas/schema/api";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useApi } from "../ApiContext";
import {
  ApiRequestError,
  clearPayday,
  getAlertSettings,
  getBills,
  getPlan,
  putAlertSettings,
  setPayday,
} from "../api";
import { Icono, Pildora } from "../cristal";
import { Explica } from "../explica";
import { usePrivacy } from "../privacy";
import { Cabecera, Status } from "../ui";
import { useLoad } from "../useLoad";
import { SeccionAsistente } from "./AssistantSettings";
import { Candidatos } from "./bills/FreeSheet";
import { CuentasAjustes } from "./CuentasAjustes";
import { MesEmpieza } from "./home/Periodo";
import { CuentaComunAjustes } from "./home/Plan";
import { TechoAjuste } from "./home/Techo";

type TypeKey = keyof AlertSettings["enabled"];
const TYPE_ORDER: TypeKey[] = [
  "PACE",
  "BILL_LATE",
  "BILL_UP",
  "PAYDAY_SHORT",
  "SAVINGS_RATE",
  "IDLE_MONEY",
  "MILESTONE",
  "SPEND_CAP",
  "GOALS_OVERUSED",
  "WEEKLY",
];
const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

/** Los campos de texto: se escribe libremente y se valida al guardar. */
interface Form {
  enabled: AlertSettings["enabled"];
  from: string;
  to: string;
  maxPerDay: string;
  idleEuros: string;
  idleDays: string;
  netStepEuros: string;
  loanPcts: string;
  weekday: string;
  weeklyFrom: string;
}

const eurosText = (cents: number) =>
  cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace(".", ",");

function toForm(s: AlertSettings): Form {
  return {
    enabled: s.enabled,
    from: s.window.from,
    to: s.window.to,
    maxPerDay: String(s.maxPerDay),
    idleEuros: eurosText(s.idle.minCents),
    idleDays: String(s.idle.days),
    netStepEuros: eurosText(s.milestones.netStepCents),
    loanPcts: s.milestones.loanPcts.join(", "),
    weekday: String(s.weekly.weekday),
    weeklyFrom: s.weekly.from,
  };
}

/** `parseMoney`, con `NaN` si no es un importe (el esquema lo rechaza). */
function cents(text: string): number {
  return parseMoney(text) ?? Number.NaN;
}

const toNumber = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));

function toSettings(f: Form): unknown {
  return {
    enabled: f.enabled,
    window: { from: f.from, to: f.to },
    maxPerDay: toNumber(f.maxPerDay),
    idle: { minCents: cents(f.idleEuros), days: toNumber(f.idleDays) },
    milestones: {
      netStepCents: cents(f.netStepEuros),
      loanPcts: f.loanPcts
        .split(",")
        .map((p) => p.trim())
        .filter((p) => p !== "")
        .map(Number),
    },
    weekly: { weekday: toNumber(f.weekday), from: f.weeklyFrom },
  };
}

/** Lo que dice cada campo cuando el valor no vale (el esquema solo trae frases propias en tres). */
const PHRASES: Record<string, string> = {
  "window.from": "Pon la hora como 09:00.",
  "window.to": "Pon la hora como 21:00.",
  maxPerDay: "Entre 1 y 5 avisos al día.",
  "idle.minCents": "El importe tiene que ser mayor que 0.",
  "idle.days": "Entre 7 y 365 días.",
  "milestones.netStepCents": "El paso tiene que ser mayor que 0.",
  "milestones.loanPcts": "Entre 1 y 4 porcentajes, de 1 a 100, separados por comas.",
  "weekly.weekday": "Elige un día.",
  "weekly.from": "Pon la hora como 09:00.",
};

function validate(f: Form): { ok: AlertSettings } | { errors: Record<string, string> } {
  const parsed = AlertSettings.safeParse(toSettings(f));
  if (parsed.success) return { ok: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.join(".");
    if (errors[key]) continue;
    errors[key] = issue.code === "custom" ? issue.message : (PHRASES[key] ?? "Revisa este valor.");
  }
  return { errors };
}

/** Interruptor con palabra («Activado» / «Apagado»): nada se entiende solo por color (H16). */
export function InterruptorAviso({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={checked ? "interruptor t on" : "interruptor t"}
      onClick={() => onChange(!checked)}
    >
      <span className="int-n">{label}</span>
      <span className="int-e">{checked ? ALERT_TEXTS.on : ALERT_TEXTS.off}</span>
      <span className="int-p" aria-hidden="true" />
    </button>
  );
}

/** Un campo con su etiqueta, su ayuda y su frase de error. */
export function Campo({
  label,
  error,
  ayuda,
  children,
}: {
  label: string;
  error?: string | undefined;
  ayuda?: string;
  children: (p: { id: string; invalid: boolean; describedBy: string | undefined }) => ReactNode;
}) {
  const id = useId();
  const msg = error ? `${id}-e` : ayuda ? `${id}-a` : undefined;
  return (
    <div className="campo">
      <label htmlFor={id}>{label}</label>
      {children({ id, invalid: Boolean(error), describedBy: msg })}
      {error ? (
        <span id={`${id}-e`} className="campo-error">
          {error}
        </span>
      ) : (
        ayuda && (
          <span id={`${id}-a`} className="campo-ayuda">
            {ayuda}
          </span>
        )
      )}
    </div>
  );
}

export function Grupo({
  titulo,
  texto,
  onReset,
  children,
}: {
  titulo: string;
  texto?: string;
  onReset: () => void;
  children: ReactNode;
}) {
  return (
    <section className="cristal tarjeta ajuste-grupo" aria-label={titulo}>
      <div className="t-cab">
        <h3>{titulo}</h3>
        <Pildora
          variante="sec"
          mini
          aria-label={`Volver al valor por defecto: ${titulo}`}
          onClick={onReset}
        >
          Volver al valor por defecto
        </Pildora>
      </div>
      {texto && <p className="pie">{texto}</p>}
      {children}
    </section>
  );
}

function Editor({ initial }: { initial: AlertSettings }) {
  const api = useApi();
  const [form, setForm] = useState<Form>(() => toForm(initial));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setState("idle");
  };
  const reset = (keys: (keyof Form)[]) => {
    const d = toForm(DEFAULT_ALERT_SETTINGS);
    setForm((f) => ({ ...f, ...Object.fromEntries(keys.map((k) => [k, d[k]])) }));
    setErrors({});
    setProblem(null);
    setState("idle");
  };

  async function save() {
    const v = validate(form);
    if ("errors" in v) {
      setErrors(v.errors);
      setProblem("Revisa los campos marcados.");
      setState("idle");
      return;
    }
    setErrors({});
    setProblem(null);
    setState("saving");
    try {
      await putAlertSettings(api, v.ok);
      setState("saved");
    } catch (e) {
      setState("idle");
      if (e instanceof ApiRequestError && e.fields) {
        setErrors(e.fields);
        setProblem("Revisa los campos marcados.");
      } else {
        setProblem(e instanceof Error ? e.message : String(e));
      }
    }
  }

  const input = (
    p: { id: string; invalid: boolean; describedBy: string | undefined },
    value: string,
    onChange: (v: string) => void,
    extra: Record<string, string | number> = {},
  ) => (
    <input
      id={p.id}
      className="entrada"
      value={value}
      aria-invalid={p.invalid || undefined}
      aria-describedby={p.describedBy}
      onChange={(e) => onChange(e.target.value)}
      {...extra}
    />
  );

  return (
    <div className="ajustes-lista">
      <Grupo
        titulo="Qué te aviso"
        texto="Apaga lo que no quieras ver. Los avisos importantes pueden sonar en el móvil; el resto solo se ve en la app."
        onReset={() => reset(["enabled"])}
      >
        <div className="interruptores">
          {TYPE_ORDER.map((k) => (
            <InterruptorAviso
              key={k}
              label={ALERT_TEXTS.settingNames[k]}
              checked={form.enabled[k]}
              onChange={(on) => set("enabled", { ...form.enabled, [k]: on })}
            />
          ))}
        </div>
      </Grupo>

      <Grupo
        titulo="Cuándo te aviso"
        texto="Las notificaciones del móvil solo salen dentro de esta ventana, y como mucho las que digas al día."
        onReset={() => reset(["from", "to", "maxPerDay"])}
      >
        <div className="campos">
          <Campo label="Desde" error={errors["window.from"]}>
            {(p) => input(p, form.from, (v) => set("from", v), { type: "time" })}
          </Campo>
          <Campo label="Hasta" error={errors["window.to"]}>
            {(p) => input(p, form.to, (v) => set("to", v), { type: "time" })}
          </Campo>
          <Campo label="Máximo al día (1 a 5)" error={errors.maxPerDay}>
            {(p) => input(p, form.maxPerDay, (v) => set("maxPerDay", v), { inputMode: "numeric" })}
          </Campo>
        </div>
      </Grupo>

      <Grupo
        titulo="Dinero parado"
        texto="Te aviso si una cuenta lleva todo ese tiempo con más de este importe sin moverse."
        onReset={() => reset(["idleEuros", "idleDays"])}
      >
        <div className="campos">
          <Campo label="Importe mínimo (€)" error={errors["idle.minCents"]}>
            {(p) => input(p, form.idleEuros, (v) => set("idleEuros", v), { inputMode: "decimal" })}
          </Campo>
          <Campo label="Días sin moverse (7 a 365)" error={errors["idle.days"]}>
            {(p) => input(p, form.idleDays, (v) => set("idleDays", v), { inputMode: "numeric" })}
          </Campo>
        </div>
      </Grupo>

      <Grupo
        titulo="Hitos"
        texto="Te lo cuento la primera vez que tu patrimonio supera cada paso y cuando pagas cada porcentaje de un préstamo."
        onReset={() => reset(["netStepEuros", "loanPcts"])}
      >
        <div className="campos">
          <Campo label="Paso del patrimonio neto (€)" error={errors["milestones.netStepCents"]}>
            {(p) =>
              input(p, form.netStepEuros, (v) => set("netStepEuros", v), { inputMode: "decimal" })
            }
          </Campo>
          <Campo
            label="Porcentajes de préstamo"
            ayuda="Separados por comas, por ejemplo 25, 50, 75, 100."
            error={errors["milestones.loanPcts"]}
          >
            {(p) => input(p, form.loanPcts, (v) => set("loanPcts", v))}
          </Campo>
        </div>
      </Grupo>

      <Grupo
        titulo="Resumen de la semana"
        texto="Un resumen con plantilla, sin IA. La hora tiene que caer dentro de la ventana."
        onReset={() => reset(["weekday", "weeklyFrom"])}
      >
        <div className="campos">
          <Campo label="Día" error={errors["weekly.weekday"]}>
            {(p) => (
              <select
                id={p.id}
                className="entrada"
                value={form.weekday}
                aria-invalid={p.invalid || undefined}
                aria-describedby={p.describedBy}
                onChange={(e) => set("weekday", e.target.value)}
              >
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={String(i + 1)}>
                    {d}
                  </option>
                ))}
              </select>
            )}
          </Campo>
          <Campo label="Hora" error={errors["weekly.from"]}>
            {(p) => input(p, form.weeklyFrom, (v) => set("weeklyFrom", v), { type: "time" })}
          </Campo>
        </div>
      </Grupo>

      <div className="ajustes-guardar">
        <Pildora variante="prim" escribe disabled={state === "saving"} onClick={save}>
          Guardar
        </Pildora>
        {state === "saved" && <span role="status">Guardado</span>}
        {problem && (
          <span role="alert" className="campo-error">
            {problem}
          </span>
        )}
      </div>
    </div>
  );
}

/** «Privacidad»: el modo privado de este navegador (el mismo ojo de Inicio). */
/** «Techo de gasto del mes» (encargo 010, P3; H14). */
function TechoGrupo() {
  const api = useApi();
  const plan = useLoad(() => getPlan(api), "ajustes-techo");
  return (
    <section className="cristal tarjeta ajuste-grupo" aria-label="Techo de gasto del mes">
      <div className="t-cab">
        <h3>Techo de gasto del mes</h3>
      </div>
      <p className="pie">{GOAL_TEXTS.capHelp}</p>
      {plan.data?.cap.on && (
        <p className="techo-linea" data-testid="techo">
          {capText(plan.data.cap).state && (
            <b className="techo-estado">{capText(plan.data.cap).state} · </b>
          )}
          {capText(plan.data.cap).line} <Explica e={explainCap(plan.data.cap)} />
        </p>
      )}
      {plan.data && <TechoAjuste cap={plan.data.cap} onChanged={plan.reload} />}
      {plan.error && (
        <p role="alert" className="error">
          {plan.error}
        </p>
      )}
    </section>
  );
}

function Privacidad() {
  const { hidden, toggle } = usePrivacy();
  return (
    <section className="cristal tarjeta ajuste-grupo" aria-label="Modo privado">
      <div className="t-cab">
        <h3>Modo privado</h3>
      </div>
      <p className="pie">
        Tapa los importes de todas las pantallas; se recuerda en este navegador.
      </p>
      <InterruptorAviso label="Modo privado" checked={hidden} onChange={toggle} />
    </section>
  );
}

/** Adónde lleva cada entrada de la portada. */
export const HREF_AJUSTES: Record<EntradaAjustesId, string> = {
  cuentas: "#/ajustes/cuentas",
  bancos: "#/banco",
  importar: "#/importar",
  categorias: "#/categorias",
  plan: "#/ajustes/plan",
  avisos: "#/ajustes/avisos",
  privacidad: "#/ajustes/privacidad",
  asistente: "#/ajustes/asistente",
};

/** El título del documento ayuda al lector de pantalla a saber dónde está. */
function useTitulo(titulo: string) {
  useEffect(() => {
    const before = document.title;
    document.title = `${titulo} · Finanzas`;
    return () => {
      document.title = before;
    };
  }, [titulo]);
}

/**
 * El estado de cada entrada, pedido aparte: si una petición falla, esa entrada se queda con su
 * texto de siempre y las demás siguen.
 */
function useEstados(): Partial<Record<EntradaAjustesId, string>> {
  const api = useApi();
  const { hidden } = usePrivacy();
  const cuentas = useLoad(() => api.get("/api/accounts", AccountsResponse), "aj-cuentas");
  const bancos = useLoad(() => api.get("/api/bank/status", BankStatusResponse), "aj-bancos");

  const avisos = useLoad(() => getAlertSettings(api), "aj-avisos");
  const estados: Partial<Record<EntradaAjustesId, string>> = {
    privacidad: estadoPrivacidad(hidden),
  };
  if (cuentas.data) estados.cuentas = estadoCuentas(cuentas.data.accounts.length);
  if (bancos.data) {
    estados.bancos = bancos.data.configured
      ? estadoBancos(bancos.data.connections)
      : "Sin configurar en el servidor";
  }

  if (avisos.data) estados.avisos = estadoAvisos(avisos.data);
  return estados;
}

/** `#/ajustes`: la portada, por grupos; cada entrada dice qué hay dentro y cómo está. */
export function Settings() {
  useTitulo("Ajustes");
  const estados = useEstados();
  return (
    <section className="pantalla ajustes">
      <Cabecera titulo="Ajustes" />
      {GRUPOS_AJUSTES.map((g, i) => (
        <div className="ajustes-zona" key={g.titulo}>
          <h3 className="zona-t" id={`aj-grupo-${i}`}>
            {g.titulo}
          </h3>
          <nav
            className="cristal tarjeta ajuste-grupo datos portada-ajustes"
            aria-labelledby={`aj-grupo-${i}`}
          >
            {g.entradas.map((e) => (
              <a key={e.id} className="fila-d dato-enlace t" href={HREF_AJUSTES[e.id]}>
                <span className="ico">
                  <Icono name={e.icono} />
                </span>
                <span>
                  <span className="n">{e.titulo}</span>
                  <span className="s">{e.texto}</span>
                  {estados[e.id] !== undefined && (
                    <span className="s estado" data-testid={`estado-${e.id}`}>
                      {estados[e.id]}
                    </span>
                  )}
                </span>
              </a>
            ))}
          </nav>
        </div>
      ))}
      <footer className="acerca">
        <p>{versionTexto()}</p>
        <p>{SELLO}</p>
      </footer>
    </section>
  );
}

/** Una página de Ajustes: su título, la vuelta a la portada y lo suyo. */
function PaginaAjustes({ titulo, children }: { titulo: string; children: ReactNode }) {
  useTitulo(`${titulo} · Ajustes`);
  return (
    <section className="pantalla ajustes">
      <Cabecera titulo={titulo}>
        <Pildora mini href="#/ajustes">
          Volver a Ajustes
        </Pildora>
      </Cabecera>
      <div className="ajustes-zona">{children}</div>
    </section>
  );
}

/** `#/ajustes/cuentas` (019): dar de alta, cambiar, ordenar y archivar cuentas. */
export function AjustesCuentas() {
  return (
    <PaginaAjustes titulo="Cuentas">
      <CuentasAjustes />
    </PaginaAjustes>
  );
}

/** «Mi nómina» (023): cuándo cobras y elegir cuál de tus ingresos es, siempre a mano. */
function MiNomina({ onChanged }: { onChanged: () => void }) {
  const api = useApi();
  const s = useLoad(() => getBills(api), "ajustes-nomina");
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      setPicking(false);
      s.reload();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="cristal tarjeta ajuste-grupo" aria-label="Mi nómina">
      <div className="t-cab">
        <h3>Mi nómina</h3>
      </div>
      <Status s={s} filas={2}>
        {({ payday }) => (
          <>
            <p className="pie">
              {payday
                ? `Cobras el ${dayName(payday.on)} (estimada). ${
                    payday.chosen ? "La has elegido tú." : "Es la automática."
                  }`
                : "Aún no sé cuándo cobras."}
            </p>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {picking && <Candidatos onPick={(key) => void run(() => setPayday(api, key))} />}
            <div className="filters">
              {!picking && (
                <Pildora mini onClick={() => setPicking(true)}>
                  {payday ? "Cambiar mi nómina" : "Elegir mi nómina"}
                </Pildora>
              )}
              {payday?.chosen && (
                <Pildora mini escribe onClick={() => void run(() => clearPayday(api))}>
                  Volver a la automática
                </Pildora>
              )}
            </div>
          </>
        )}
      </Status>
    </section>
  );
}

/** `#/ajustes/plan`: cuándo empieza el mes, el techo de gasto y la cuenta común. */
export function AjustesPlan() {
  /** Sube al cambiar la nómina: «El mes empieza» se vuelve a leer. */
  const [nomina, setNomina] = useState(0);
  return (
    <PaginaAjustes titulo="El mes y el techo">
      <section className="cristal tarjeta ajuste-grupo" aria-label="El mes empieza">
        <div className="t-cab">
          <h3>El mes empieza</h3>
        </div>
        <p className="pie">
          Con «el día que cobro», Inicio cuenta el mes de nómina a nómina, no del 1 al 30.
        </p>
        <MesEmpieza key={nomina} sinMarcar />
      </section>
      <MiNomina onChanged={() => setNomina((n) => n + 1)} />
      <TechoGrupo />
      <CuentaComunAjustes />
    </PaginaAjustes>
  );
}

/** `#/ajustes/avisos`: qué te aviso, cuándo y con qué cifras. */
export function AjustesAvisos() {
  const api = useApi();
  const s = useLoad(() => getAlertSettings(api), "ajustes-avisos");
  return (
    <PaginaAjustes titulo="Avisos">
      <Status s={s} filas={5}>
        {(d) => <Editor initial={d} />}
      </Status>
    </PaginaAjustes>
  );
}

/** `#/ajustes/privacidad`: el modo privado de este navegador. */
export function AjustesPrivacidad() {
  return (
    <PaginaAjustes titulo="Privacidad">
      <Privacidad />
    </PaginaAjustes>
  );
}

/** `#/ajustes/asistente` (009): lo que sabe Claude de ti. */
export function AjustesAsistente() {
  return (
    <PaginaAjustes titulo="Asistente">
      <SeccionAsistente />
    </PaginaAjustes>
  );
}
