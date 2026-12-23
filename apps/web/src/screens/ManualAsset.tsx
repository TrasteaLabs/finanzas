import {
  formatPercent,
  loanTexts,
  parseMoney,
  textoEstimacionVivienda,
  trimestreEnPalabras,
  valueChange,
} from "@finanzas/panel";
import {
  HOME_REGIONS,
  type HomeEstimate,
  type HomeRegion,
  type ValuationInfo,
} from "@finanzas/schema";
import { EntriesResponse } from "@finanzas/schema/api";
import { useState } from "react";
import { useApi } from "../ApiContext";
import {
  getAppSettings,
  getHomeEstimate,
  getNetWorth,
  getTransferRules,
  getValuations,
  putAppSettings,
  putHomeEstimate,
  putTransferRule,
  putValuation,
} from "../api";
import { Banda, Cristal, Hoja, Pildora } from "../cristal";
import { formatDate } from "../format";
import { Cabecera, Empty, Money, Status } from "../ui";
import { useLoad } from "../useLoad";
import { AvisoFicha, CabezaFicha, ErrorFicha, HistorialValores, useFicha } from "./ficha/Ficha";

/** La cuenta de los PIAS y la regla que la sube sola con cada aportación. */
const PIAS_TARGET = "account:bbva-pias";
const PIAS_RULE = "tr_pias";

/** Hoy en Madrid (YYYY-MM-DD): de noche, el día anterior en UTC no vale. */
const madridDate = (d: Date): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(d);

const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** «Valor que ves» y «a fecha de»: el formulario de un valor a mano. Cambiarlo no es ingreso ni gasto. */
function ValueForm({
  idPrefix,
  label,
  initialCents,
  today,
  onSave,
  busy,
}: {
  idPrefix: string;
  label: string;
  initialCents: number | null;
  today: string;
  onSave: (valueCents: number, asOf: string) => void;
  busy: boolean;
}) {
  const [value, setValue] = useState(() =>
    initialCents === null ? "" : (initialCents / 100).toFixed(2).replace(".", ","),
  );
  const [asOf, setAsOf] = useState(today);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const cents = parseMoney(value);
        if (cents === null) {
          setError("Escribe el valor, por ejemplo 215000 o 6.340,50.");
          return;
        }
        if (!asOf || asOf > today) {
          setError("Elige la fecha del valor (hoy o antes).");
          return;
        }
        setError(null);
        onSave(cents, asOf);
      }}
    >
      <div className="filters">
        <label>
          {label}
          <input
            id={`${idPrefix}-valor`}
            value={value}
            inputMode="decimal"
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <label>
          A fecha de
          <input
            id={`${idPrefix}-fecha`}
            type="date"
            value={asOf}
            max={today}
            onChange={(e) => setAsOf(e.target.value)}
          />
        </label>
        <Pildora type="submit" variante="prim" icono="check" escribe disabled={busy}>
          Guardar el valor
        </Pildora>
      </div>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <p className="muted small">Cambiar el valor no cuenta como ingreso ni gasto del mes.</p>
    </form>
  );
}

/** De cuándo es el valor y de dónde sale. */
function origen(info: ValuationInfo): string {
  if (info.source === "ESTIMATED" && info.quarter) return textoEstimacionVivienda(info.quarter);
  return info.asOf
    ? `valor del ${formatDate(info.asOf)} · lo escribiste tú`
    : "saldo de lo aportado: aún no has puesto el valor que ves en BBVA";
}

/** Si el valor ya es viejo, su aviso. */
function ValorViejo({ info, today, texto }: { info: ValuationInfo; today: string; texto: string }) {
  if (!info.stale) return null;
  const days = info.asOf ? daysBetween(info.asOf, today) : 0;
  return (
    <Banda icono="schedule" amarilla>
      {texto.replace("{dias}", String(days))}
    </Banda>
  );
}

/**
 * Los PIAS (encargo 006, P4; H11 y H12; solo en la web; 024): su valor y su cambio arriba, las
 * últimas aportaciones y el historial. «Actualizar» pone el valor que ves en BBVA y «Configurar»
 * lleva la regla que los sube sola con cada «Cuotas sucesivas».
 */
export function Pias({ today = new Date() }: { today?: Date } = {}) {
  const api = useApi();
  const day = madridDate(today);
  const info = useLoad(() => getValuations(api, PIAS_TARGET), "pias-info");
  const rules = useLoad(() => getTransferRules(api), "pias-rules");
  const entries = useLoad(
    () => api.get("/api/entries", EntriesResponse, { accountId: "bbva-pias", limit: "6" }),
    "pias-entries",
  );
  const reload = () => {
    info.reload();
    rules.reload();
    entries.reload();
  };
  const ficha = useFicha(reload);
  const { busy, error, run } = ficha;
  const [pattern, setPattern] = useState<string | null>(null);
  const rule = rules.data?.rules.find((r) => r.id === PIAS_RULE);
  const text = pattern ?? rule?.pattern ?? "";
  const cerrar = () => {
    setPattern(null);
    ficha.cerrar();
  };

  return (
    <section className="pantalla">
      <Cabecera titulo="PIAS">
        <Pildora mini href="#/patrimonio">
          Volver a Patrimonio
        </Pildora>
      </Cabecera>
      <AvisoFicha message={ficha.message} onClose={ficha.closeMessage} />
      <Status s={info} filas={2}>
        {(v) => (
          <>
            <CabezaFicha
              id="pias-valor"
              titulo="Lo que valen hoy"
              cents={v.valueCents ?? 0}
              cambio={valueChange(v)}
              datos={[origen(v)]}
              onActualizar={() => ficha.abrir("actualizar")}
              {...(rule ? { onConfigurar: () => ficha.abrir("configurar") } : {})}
            >
              <ValorViejo
                info={v}
                today={day}
                texto="Este valor tiene {dias} días. Mira la app de BBVA y ponlo al día."
              />
              {rule && !rule.active && (
                <p className="muted small">
                  La regla de aportación está apagada: las aportaciones nuevas no se suman solas.
                </p>
              )}
            </CabezaFicha>
            {ficha.hoja === "actualizar" && (
              <Hoja titulo="Actualizar" onClose={cerrar}>
                <ValueForm
                  idPrefix="pias"
                  label="Valor que ves en BBVA (€)"
                  initialCents={v.asOf ? v.valueCents : null}
                  today={day}
                  busy={busy}
                  onSave={(valueCents, asOf) =>
                    void run(async () => {
                      await putValuation(api, { target: PIAS_TARGET, valueCents, asOf });
                      return "Valor guardado.";
                    })
                  }
                />
                <ErrorFicha error={error} />
              </Hoja>
            )}
          </>
        )}
      </Status>
      <Status s={entries} filas={3}>
        {({ entries: list }) => (
          <Cristal as="section" aria-labelledby="pias-aport">
            <h3 id="pias-aport">Últimas aportaciones</h3>
            {list.length === 0 ? (
              <Empty>Aún no hay aportaciones a los PIAS.</Empty>
            ) : (
              <ul className="datos">
                {list.map((e) => (
                  <li key={e.id}>
                    <strong>{formatDate(e.effectiveDate)}</strong> · <Money cents={e.amountCents} />{" "}
                    ·{" "}
                    {e.status === "POSTED" && e.inferred
                      ? "Esperando el extracto de los PIAS"
                      : "Emparejada con el extracto"}
                  </li>
                ))}
              </ul>
            )}
          </Cristal>
        )}
      </Status>
      {info.data && <HistorialValores history={info.data.history} />}
      {/* Si la regla no se puede leer, se dice: sin ella no hay «Configurar». */}
      {rules.error !== null && <Status s={rules}>{() => null}</Status>}
      {ficha.hoja === "configurar" && rule && (
        <Hoja titulo="Configurar" onClose={cerrar}>
          <section aria-labelledby="pias-regla" className="hoja-zona">
            <h3 id="pias-regla">Regla de aportación</h3>
            <p className="muted small">
              Cuando llegue de BBVA un cargo con el concepto «{rule.pattern}», lo sumo a los PIAS
              como un traspaso entre tus cuentas: no es gasto ni ingreso. Es la misma regla que usa
              MyInvestor.
            </p>
            <label className="interruptor">
              <input
                type="checkbox"
                role="switch"
                checked={rule.active}
                aria-checked={rule.active}
                disabled={busy}
                onChange={(e) => {
                  // Se lee antes de esperar: el campo vuelve a su valor hasta que llega la respuesta.
                  const next = e.target.checked;
                  void run(async () => {
                    await putTransferRule(api, rule.id, { active: next });
                    return next ? "Regla activada." : "Regla desactivada.";
                  });
                }}
              />
              <span>Regla activa</span>
            </label>
            <p className="muted small">
              Con la regla apagada, las aportaciones nuevas dejan de sumarse solas a los PIAS: suben
              cuando llegue su extracto. Lo ya sumado no se deshace.
            </p>
            <div className="filters">
              <label>
                Concepto del cargo
                <input value={text} onChange={(e) => setPattern(e.target.value)} />
              </label>
              <Pildora
                type="button"
                variante="prim"
                escribe
                disabled={busy || text.trim() === "" || text.trim() === rule.pattern}
                onClick={() =>
                  void run(async () => {
                    await putTransferRule(api, rule.id, { pattern: text });
                    setPattern(null);
                    return "Regla guardada.";
                  })
                }
              >
                Guardar la regla
              </Pildora>
            </div>
          </section>
          <ErrorFicha error={error} />
        </Hoja>
      )}
    </section>
  );
}

const regionName = (id: HomeRegion | null) =>
  HOME_REGIONS.find((r) => r.id === id)?.name ?? "sin comunidad";

/** Lo que se dice tras encender, según lo que contestó el INE. */
function encendida(e: HomeEstimate): string {
  if (e.lastCheck && !e.lastCheck.ok) {
    return `Encendida. El INE no ha contestado (${e.lastCheck.error ?? "sin motivo"}): lo intento mañana.`;
  }
  if (e.waitingBaseQuarter) {
    return "Encendida. El INE aún no ha publicado el trimestre de tu valor de partida: hasta entonces vale lo que has puesto.";
  }
  if (e.quarter) return `Encendida. Valor estimado con el ${trimestreEnPalabras(e.quarter)}.`;
  return "Encendida. Cuando el INE publique un trimestre nuevo, muevo el valor.";
}

/** Lo que hay que saber de «Actualizar sola» sin abrir su hoja: que espera al INE o que no pudo. */
function EstadoSola({ estimate: e }: { estimate: HomeEstimate }) {
  if (e.lastCheck && !e.lastCheck.ok) {
    return (
      <Banda icono="schedule" amarilla>
        {`El ${formatDate(e.lastCheck.date)} no se pudo actualizar (${e.lastCheck.error ?? "sin motivo"}). Queda el último valor y lo vuelvo a intentar mañana.`}
      </Banda>
    );
  }
  if (!e.waitingBaseQuarter) return null;
  return (
    <p className="muted small" role="status">
      El INE aún no ha publicado el trimestre de tu valor de partida: hasta entonces vale lo que
      pusiste.
    </p>
  );
}

/**
 * «Actualizar sola» (encargo 021): con un valor de partida, su fecha y la comunidad autónoma, el
 * servidor mueve el valor cada trimestre con el índice de precios de vivienda del INE.
 */
function ActualizarSola({
  estimate: e,
  today,
  busy,
  run,
}: {
  estimate: HomeEstimate;
  today: string;
  busy: boolean;
  run: (action: () => Promise<string>) => Promise<void>;
}) {
  const api = useApi();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [asOf, setAsOf] = useState(today);
  const [region, setRegion] = useState<HomeRegion | "">("");
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    setValue(e.base ? (e.base.valueCents / 100).toFixed(2).replace(".", ",") : "");
    setAsOf(e.base?.asOf ?? today);
    setRegion(e.region ?? "");
    setError(null);
    setEditing(true);
  };

  const submit = () => {
    const cents = parseMoney(value);
    if (cents === null || cents <= 0) {
      setError("Escribe el valor de partida, por ejemplo 215000.");
      return;
    }
    if (!asOf || asOf > today) {
      setError("Elige la fecha del valor de partida (hoy o antes).");
      return;
    }
    if (region === "") {
      setError("Elige la comunidad autónoma.");
      return;
    }
    setError(null);
    const same = e.base?.valueCents === cents && e.base.asOf === asOf;
    void run(async () => {
      const done = await putHomeEstimate(api, {
        enabled: true,
        region,
        ...(same ? {} : { base: { valueCents: cents, asOf } }),
      });
      setEditing(false);
      return encendida(done);
    });
  };

  return (
    <section aria-labelledby="viv-sola" className="hoja-zona">
      <h3 id="viv-sola">Actualizar sola</h3>
      <p className="muted small">
        Con un valor de partida (la compra o una tasación), su fecha y tu comunidad autónoma, muevo
        el valor cada trimestre con el índice de precios de vivienda del INE. Es una estimación: no
        mira tu casa, sino cómo cambian los precios en tu comunidad.
      </p>
      {editing ? (
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            submit();
          }}
        >
          <div className="filters">
            <label>
              Valor de partida (€)
              <input
                id="viv-sola-valor"
                value={value}
                inputMode="decimal"
                onChange={(ev) => setValue(ev.target.value)}
              />
            </label>
            <label>
              Con fecha de
              <input
                id="viv-sola-fecha"
                type="date"
                value={asOf}
                max={today}
                onChange={(ev) => setAsOf(ev.target.value)}
              />
            </label>
            <label>
              Comunidad autónoma
              <select
                id="viv-sola-comunidad"
                value={region}
                onChange={(ev) => setRegion(ev.target.value as HomeRegion | "")}
              >
                <option value="">Elige una</option>
                {HOME_REGIONS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {error ? (
            <p role="alert" className="error">
              {error}
            </p>
          ) : null}
          <div className="acciones">
            <Pildora type="submit" variante="prim" icono="check" escribe disabled={busy}>
              {e.enabled ? "Guardar" : "Encender"}
            </Pildora>
            <Pildora type="button" onClick={() => setEditing(false)} disabled={busy}>
              Cancelar
            </Pildora>
          </div>
        </form>
      ) : e.enabled ? (
        <>
          <p>
            Encendida. Parte de {e.base ? <Money cents={e.base.valueCents} /> : "—"}
            {e.base ? ` del ${formatDate(e.base.asOf)}` : ""} · {regionName(e.region)}.
          </p>
          <p className="muted small">
            {e.quarter
              ? `Último trimestre usado: ${trimestreEnPalabras(e.quarter)}.`
              : "Aún no hay un trimestre publicado posterior a tu valor de partida."}
          </p>
          <div className="acciones">
            <Pildora type="button" onClick={open} disabled={busy}>
              Cambiar los datos
            </Pildora>
            <Pildora
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await putHomeEstimate(api, { enabled: false });
                  return "Apagada: el valor se queda como está.";
                })
              }
            >
              Apagar
            </Pildora>
          </div>
        </>
      ) : (
        <div className="acciones">
          <Pildora type="button" variante="prim" icono="sync" onClick={open} disabled={busy}>
            Actualizar sola
          </Pildora>
        </div>
      )}
    </section>
  );
}

/** De dónde sale la parte que se está contando. */
function porque(pct: number, set: boolean, conPrestamo: boolean): string {
  const cuenta = pct === 100 ? "Cuento la casa entera" : `Cuento el ${formatPercent(pct)}`;
  if (set) return `${cuenta}, como me has dicho.`;
  return conPrestamo
    ? `${cuenta}, tu misma parte del préstamo al que va unida.`
    : `${cuenta}: no va unida a ningún préstamo.`;
}

/**
 * «Tu parte» (encargo 022): si la casa es a medias, en lo que tienes solo cuenta lo tuyo. Sin
 * decirla, vale la del préstamo al que va unida.
 */
function TuParte({
  pct,
  set,
  conPrestamo,
  busy,
  run,
}: {
  pct: number;
  set: boolean;
  conPrestamo: boolean;
  busy: boolean;
  run: (action: () => Promise<string>) => Promise<void>;
}) {
  const api = useApi();
  const [value, setValue] = useState(String(pct));
  const [error, setError] = useState<string | null>(null);
  const save = (homeSharePct: number | null) =>
    void run(async () => {
      await putAppSettings(api, { homeSharePct });
      return "Tu parte está guardada.";
    });
  return (
    <section aria-labelledby="viv-parte" className="hoja-zona">
      <h3 id="viv-parte">Tu parte</h3>
      <p className="muted small">
        Si la casa es a medias, en lo que tienes solo cuenta tu parte, igual que con la hipoteca. El
        valor de arriba es siempre el de la casa entera.
      </p>
      <p role="status">{porque(pct, set, conPrestamo)}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const n = /^\d{1,3}$/.test(value.trim()) ? Number(value) : 0;
          if (n < 1 || n > 100) {
            setError("Escribe un número entero de 1 a 100, por ejemplo 50.");
            return;
          }
          setError(null);
          save(n);
        }}
      >
        <div className="filters">
          <label>
            ¿Qué parte de la casa es tuya? (%)
            <input
              id="viv-parte-pct"
              value={value}
              inputMode="numeric"
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <Pildora type="submit" variante="prim" icono="check" escribe disabled={busy}>
            Guardar mi parte
          </Pildora>
          {set && (
            <Pildora type="button" escribe disabled={busy} onClick={() => save(null)}>
              {conPrestamo ? "Usar la del préstamo" : "Quitar mi parte"}
            </Pildora>
          )}
        </div>
        {error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : null}
      </form>
    </section>
  );
}

/**
 * La vivienda (encargo 006, P4; H12; solo en la web; 024): lo que vale y su cambio arriba y el
 * historial debajo. «Actualizar» pone el valor a mano; en «Configurar» van tu parte y que se
 * actualice sola con el índice del INE (encargo 021). Sin valor no pone 0 €: lo pide.
 */
export function Vivienda({ today = new Date() }: { today?: Date } = {}) {
  const api = useApi();
  const day = madridDate(today);
  const info = useLoad(() => getValuations(api, "home"), "vivienda");
  const estimate = useLoad(() => getHomeEstimate(api), "vivienda-sola");
  const parte = useLoad(async () => {
    const [settings, worth] = await Promise.all([getAppSettings(api), getNetWorth(api)]);
    const item = worth.assets.find((a) => a.kind === "HOME");
    // Un servidor de antes no sabe de partes: no se pregunta.
    if (item?.sharePct === undefined || item.valueCents === null) return null;
    return {
      pct: item.sharePct,
      set: settings.homeSharePct !== null,
      conPrestamo: item.loanIds.length > 0,
    };
  }, "vivienda-parte");
  const reload = () => {
    info.reload();
    estimate.reload();
    parte.reload();
  };
  const ficha = useFicha(reload);
  const { busy, error, run } = ficha;
  const save = (valueCents: number, asOf: string) =>
    void run(async () => {
      await putValuation(api, { target: "home", valueCents, asOf });
      return "Valor guardado.";
    });

  return (
    <section className="pantalla">
      <Cabecera titulo="Vivienda">
        <Pildora mini href="#/patrimonio">
          Volver a Patrimonio
        </Pildora>
      </Cabecera>
      <AvisoFicha message={ficha.message} onClose={ficha.closeMessage} />
      <Status s={info} filas={2}>
        {(v) => (
          <>
            {v.valueCents === null ? (
              <Empty
                acciones={
                  <>
                    <Pildora
                      variante="prim"
                      icono="check"
                      onClick={() => ficha.abrir("actualizar")}
                    >
                      Poner el valor
                    </Pildora>
                    <Pildora icono="settings" onClick={() => ficha.abrir("configurar")}>
                      Configurar
                    </Pildora>
                  </>
                }
              >
                Aún no me has dicho cuánto vale la casa. No pongo 0 € por mi cuenta: escribe el
                valor que le das y lo sumo a lo que tienes.
              </Empty>
            ) : (
              <CabezaFicha
                id="viv-valor"
                titulo="Lo que vale la casa"
                cents={v.valueCents}
                cambio={valueChange(v)}
                datos={[
                  origen(v),
                  parte.data && parte.data.pct < 100 ? loanTexts.share(parte.data.pct) : null,
                ]}
                onActualizar={() => ficha.abrir("actualizar")}
                onConfigurar={() => ficha.abrir("configurar")}
              >
                <ValorViejo
                  info={v}
                  today={day}
                  texto="Este valor tiene más de 12 meses ({dias} días). Revísalo cuando puedas."
                />
                {estimate.data?.enabled && <EstadoSola estimate={estimate.data} />}
              </CabezaFicha>
            )}
            <HistorialValores history={v.history} />
            {ficha.hoja === "actualizar" && (
              <Hoja
                titulo={v.valueCents === null ? "Poner el valor" : "Actualizar"}
                onClose={ficha.cerrar}
              >
                <ValueForm
                  idPrefix="vivienda"
                  label="Valor de la casa (€)"
                  initialCents={v.valueCents}
                  today={day}
                  busy={busy}
                  onSave={save}
                />
                {estimate.data?.enabled && (
                  <p className="muted small">
                    Un valor que pongas a mano pasa a ser el nuevo punto de partida.
                  </p>
                )}
                <ErrorFicha error={error} />
              </Hoja>
            )}
          </>
        )}
      </Status>
      {ficha.hoja === "configurar" && (
        <Hoja titulo="Configurar" onClose={ficha.cerrar}>
          <Status s={parte} filas={2}>
            {(p) => (p === null ? null : <TuParte {...p} busy={busy} run={run} />)}
          </Status>
          <Status s={estimate} filas={2}>
            {(e) => <ActualizarSola estimate={e} today={day} busy={busy} run={run} />}
          </Status>
          <ErrorFicha error={error} />
        </Hoja>
      )}
    </section>
  );
}
