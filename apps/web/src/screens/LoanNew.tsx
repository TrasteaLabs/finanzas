import { formatCents } from "@finanzas/panel";
import type { FeeTier, LoanDetail, LoanInput, LoanPreview } from "@finanzas/schema";
import { AccountsResponse } from "@finanzas/schema/api";
import { useState } from "react";
import { useApi } from "../ApiContext";
import { createLoan, previewLoan } from "../api";
import { Aviso, Banda, Cristal, Pildora } from "../cristal";
import { Cabecera, Status } from "../ui";
import { useLoad } from "../useLoad";
import { parseEuros } from "./Investment";

/** «2,35» o «2.35» → 23 500 (millonésimas, hasta 4 decimales del porcentaje). `null` si no es un tipo. */
export function parsePercentE6(text: string): number | null {
  const m = /^(\d{1,3})(?:[.,](\d{1,4}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 10_000 + Number((m[2] ?? "").padEnd(4, "0"));
}

/**
 * Un importe escrito a la española en céntimos, sin pasar por decimales: «12000», «12.000», «12.000,50»
 * o «12000,5»; también «12000.50» (punto decimal con 1 o 2 cifras). `null` si no se entiende: un
 * punto seguido de 3 cifras es de miles, nunca un decimal.
 */
export function parseMoney(text: string): number | null {
  const t = text.trim();
  if (t.includes(","))
    return /^\d{1,3}(\.\d{3})*,\d{1,2}$|^\d+,\d{1,2}$/.test(t)
      ? parseEuros(t.replaceAll(".", ""))
      : null;
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return parseEuros(t.replaceAll(".", ""));
  return parseEuros(t);
}

/** Hoy en Madrid (YYYY-MM-DD): de noche, el día anterior en UTC no vale. */
const madridDate = (d: Date): string =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(d);

const intOrNull = (text: string): number | null =>
  /^\d{1,4}$/.test(text.trim()) ? Number(text.trim()) : null;

interface TierForm {
  pct: string;
  basis: FeeTier["basis"];
  from: string;
  to: string;
}

interface Form {
  name: string;
  lender: string;
  principal: string;
  signedOn: string;
  firstDueOn: string;
  termMonths: string;
  rate: string;
  dueRule: "EOM" | "DAY";
  dueDay: string;
  previousBusinessDay: boolean;
  dayCount: "30_360" | "ACT_365";
  adjustment: "NONE" | "WITH_FIRST" | "SEPARATE";
  payAccountId: string;
  conceptPattern: string;
  sharePct: string;
  compensationPattern: string;
  compensationName: string;
  tiers: TierForm[];
  isMax: boolean;
  pending: string;
  pendingOn: string;
}

const emptyForm = (today: string): Form => ({
  name: "",
  lender: "",
  principal: "",
  signedOn: "",
  firstDueOn: "",
  termMonths: "",
  rate: "",
  dueRule: "EOM",
  dueDay: "",
  previousBusinessDay: true,
  dayCount: "30_360",
  adjustment: "NONE",
  payAccountId: "",
  conceptPattern: "",
  sharePct: "100",
  compensationPattern: "",
  compensationName: "",
  tiers: [],
  isMax: true,
  pending: "",
  pendingOn: today,
});

/** El formulario como lo pide la API, o la frase de lo que falta o está mal escrito. */
/** `securesHome` no se pide al dar de alta: se marca en la ficha (P9) y el servidor lo deja en falso. */
function toInput(f: Form): { input: Omit<LoanInput, "securesHome"> } | { error: string } {
  const name = f.name.trim();
  if (!name) return { error: "Escribe el nombre del préstamo." };
  if (!f.lender.trim()) return { error: "Escribe quién es el prestamista." };
  const principal = parseMoney(f.principal);
  if (principal === null || principal <= 0) {
    return { error: "Escribe el capital inicial, por ejemplo 12000 o 12.000,50." };
  }
  if (!f.signedOn) return { error: "Elige la fecha de firma." };
  if (!f.firstDueOn) return { error: "Elige la fecha de la primera cuota." };
  const term = intOrNull(f.termMonths);
  if (term === null || term < 1 || term > 480) {
    return { error: "El plazo son entre 1 y 480 meses." };
  }
  const rate = parsePercentE6(f.rate);
  if (rate === null)
    return { error: "Escribe el tipo fijo, por ejemplo 2,35 (0 si no tiene intereses)." };
  const dueDay = f.dueRule === "DAY" ? intOrNull(f.dueDay) : null;
  if (f.dueRule === "DAY" && (dueDay === null || dueDay < 1 || dueDay > 31)) {
    return { error: "El día de cobro es un número del 1 al 31." };
  }
  if (!f.payAccountId) return { error: "Elige la cuenta desde la que pagas." };
  if (!f.conceptPattern.trim()) {
    return { error: "Escribe el texto del concepto que identifica sus cargos." };
  }
  const share = intOrNull(f.sharePct);
  if (share === null || share < 1 || share > 100)
    return { error: "Mi parte es un número del 1 al 100." };
  if (share < 100 && (!f.compensationPattern.trim() || !f.compensationName.trim())) {
    return {
      error: "Si pagas solo una parte, escribe el concepto de la devolución y quién te la hace.",
    };
  }
  const tiers: FeeTier[] = [];
  for (const [i, t] of f.tiers.entries()) {
    const pct = parsePercentE6(t.pct);
    const from = t.from.trim() === "" ? 0 : intOrNull(t.from);
    const to = t.to.trim() === "" ? null : intOrNull(t.to);
    if (pct === null || from === null || (t.to.trim() !== "" && to === null)) {
      return { error: `Revisa el tramo ${i + 1} de la comisión.` };
    }
    if (to !== null && to <= from) {
      return { error: `El tramo ${i + 1} tiene que acabar después de empezar.` };
    }
    tiers.push({ pctE6: pct, basis: t.basis, fromMonths: from, toMonths: to, isMax: f.isMax });
  }
  const pending = parseMoney(f.pending);
  if (pending === null) return { error: "Escribe el saldo pendiente, por ejemplo 148320,45." };
  if (!f.pendingOn) return { error: "Elige la fecha del saldo pendiente." };
  return {
    input: {
      name,
      lender: f.lender.trim(),
      payAccountId: f.payAccountId,
      conceptPattern: f.conceptPattern.trim(),
      sharePct: share,
      compensationPattern: share < 100 ? f.compensationPattern.trim() : null,
      compensationName: share < 100 ? f.compensationName.trim() : null,
      terms: {
        principalCents: principal,
        signedOn: f.signedOn,
        firstDueOn: f.firstDueOn,
        termMonths: term,
        rateE6: rate,
        dueRule: f.dueRule,
        dueDay,
        businessDay: f.previousBusinessDay ? "PREVIOUS" : "NONE",
        dayCount: f.dayCount,
        adjustment: f.adjustment,
      },
      feeTiers: tiers,
      statedPending: { on: f.pendingOn, cents: pending },
    },
  };
}

/**
 * Dar de alta un préstamo (encargo 006, P2; H1; solo en la web). Tres pasos en una página: el
 * préstamo, la comisión por amortizar antes y cuánto se debe hoy. Antes de guardar se compara el
 * saldo con el que calcula la app y el usuario elige con cuál se queda.
 */
export function LoanNew({ today = new Date() }: { today?: Date } = {}) {
  const api = useApi();
  const accounts = useLoad(() => api.get("/api/accounts", AccountsResponse), "accounts");
  const [form, setForm] = useState<Form>(() => emptyForm(madridDate(today)));
  const [preview, setPreview] = useState<LoanPreview | null>(null);
  const [useApp, setUseApp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<LoanDetail | null>(null);
  const [busy, setBusy] = useState(false);

  /** Cualquier cambio invalida la comparación: hay que comparar otra vez. */
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setPreview(null);
    setUseApp(false);
    setSaved(null);
  };
  const setTier = (i: number, patch: Partial<TierForm>) =>
    set(
      "tiers",
      form.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)),
    );

  async function compare() {
    const parsed = toInput(form);
    if ("error" in parsed) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setPreview(await previewLoan(api, parsed.input));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const parsed = toInput(form);
    if ("error" in parsed || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const cents = useApp ? preview.computedPendingCents : preview.statedPendingCents;
      const detail = await createLoan(api, {
        ...parsed.input,
        statedPending: { on: parsed.input.statedPending.on, cents },
      });
      setSaved(detail);
      setForm(emptyForm(madridDate(today)));
      setPreview(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const text = (
    key: keyof Form,
    label: string,
    props: { inputMode?: "decimal" | "numeric" } = {},
  ) => (
    <label>
      {label}
      <input
        value={String(form[key])}
        onChange={(e) => set(key, e.target.value as never)}
        {...props}
      />
    </label>
  );

  return (
    <section className="pantalla">
      <Cabecera titulo="Nuevo préstamo" />
      {saved ? (
        <Aviso
          className="ok"
          texto={`Préstamo guardado: ${saved.name}. Cuota de ${formatCents(saved.paymentCents)}${saved.endsOn ? ` hasta el ${saved.endsOn}` : ""}.`}
          onClose={() => setSaved(null)}
        />
      ) : null}
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <Status s={accounts} filas={3}>
        {({ accounts: all }) => (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void compare();
            }}
          >
            <Cristal as="section" aria-labelledby="pn-1">
              <h3 id="pn-1">1 · El préstamo</h3>
              <div className="filters">
                {text("name", "Nombre")}
                {text("lender", "Prestamista")}
                {text("principal", "Capital inicial (€)", { inputMode: "decimal" })}
                <label>
                  Fecha de firma
                  <input
                    type="date"
                    value={form.signedOn}
                    onChange={(e) => set("signedOn", e.target.value)}
                  />
                </label>
                <label>
                  Fecha de la primera cuota
                  <input
                    type="date"
                    value={form.firstDueOn}
                    onChange={(e) => set("firstDueOn", e.target.value)}
                  />
                </label>
                {text("termMonths", "Plazo (meses)", { inputMode: "numeric" })}
                {text("rate", "Tipo fijo (%)", { inputMode: "decimal" })}
                <label>
                  Cobro
                  <select
                    value={form.dueRule}
                    onChange={(e) => set("dueRule", e.target.value as Form["dueRule"])}
                  >
                    <option value="EOM">A fin de mes</option>
                    <option value="DAY">Un día fijo</option>
                  </select>
                </label>
                {form.dueRule === "DAY"
                  ? text("dueDay", "Día de cobro", { inputMode: "numeric" })
                  : null}
                <label>
                  <span>
                    <input
                      type="checkbox"
                      checked={form.previousBusinessDay}
                      onChange={(e) => set("previousBusinessDay", e.target.checked)}
                    />{" "}
                    Si cae en fin de semana, el día hábil anterior
                  </span>
                </label>
                <label>
                  Base de los intereses
                  <select
                    value={form.dayCount}
                    onChange={(e) => set("dayCount", e.target.value as Form["dayCount"])}
                  >
                    <option value="30_360">Días comerciales sobre 360</option>
                    <option value="ACT_365">Días naturales sobre 365</option>
                  </select>
                </label>
                <label>
                  Periodo de ajuste
                  <select
                    value={form.adjustment}
                    onChange={(e) => set("adjustment", e.target.value as Form["adjustment"])}
                  >
                    <option value="NONE">Ninguno</option>
                    <option value="WITH_FIRST">Dentro de la primera cuota</option>
                    <option value="SEPARATE">Se cobra aparte</option>
                  </select>
                </label>
                <label>
                  Cuenta desde la que pago
                  <select
                    value={form.payAccountId}
                    onChange={(e) => set("payAccountId", e.target.value)}
                  >
                    <option value="">Elige una cuenta</option>
                    {all
                      .filter((a) => a.type === "ASSET")
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                </label>
                {text("conceptPattern", "Texto del concepto que lo identifica")}
                {text("sharePct", "Mi parte (%)", { inputMode: "numeric" })}
                {Number(form.sharePct) < 100 ? (
                  <>
                    {text("compensationPattern", "Concepto de la devolución")}
                    {text("compensationName", "Quién me devuelve su parte")}
                  </>
                ) : null}
              </div>
            </Cristal>

            <Cristal as="section" aria-labelledby="pn-2">
              <h3 id="pn-2">2 · Comisión por amortizar antes</h3>
              <p className="muted small">Los tramos que pone tu contrato. Sin tramos, 0 €.</p>
              {form.tiers.map((t, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: la lista solo crece o se quita por su posición.
                <div className="filters" key={i}>
                  <label>
                    {`Tramo ${i + 1} · porcentaje (%)`}
                    <input
                      value={t.pct}
                      inputMode="decimal"
                      onChange={(e) => setTier(i, { pct: e.target.value })}
                    />
                  </label>
                  <label>
                    {`Tramo ${i + 1} · se mide por`}
                    <select
                      value={t.basis}
                      onChange={(e) => setTier(i, { basis: e.target.value as TierForm["basis"] })}
                    >
                      <option value="YEARS_SINCE_SIGNING">Tiempo desde la firma</option>
                      <option value="TIME_REMAINING">Tiempo que queda</option>
                    </select>
                  </label>
                  <label>
                    {`Tramo ${i + 1} · desde (meses)`}
                    <input
                      value={t.from}
                      inputMode="numeric"
                      onChange={(e) => setTier(i, { from: e.target.value })}
                    />
                  </label>
                  <label>
                    {`Tramo ${i + 1} · hasta (meses)`}
                    <input
                      value={t.to}
                      inputMode="numeric"
                      onChange={(e) => setTier(i, { to: e.target.value })}
                    />
                  </label>
                  <Pildora
                    type="button"
                    icono="close"
                    aria-label={`Quitar el tramo ${i + 1}`}
                    onClick={() =>
                      set(
                        "tiers",
                        form.tiers.filter((_, j) => j !== i),
                      )
                    }
                  >
                    Quitar
                  </Pildora>
                </div>
              ))}
              <div className="filters">
                {form.tiers.length < 4 ? (
                  <Pildora
                    type="button"
                    onClick={() =>
                      set("tiers", [
                        ...form.tiers,
                        { pct: "", basis: "YEARS_SINCE_SIGNING", from: "", to: "" },
                      ])
                    }
                  >
                    Añadir un tramo
                  </Pildora>
                ) : null}
                <label>
                  <span>
                    <input
                      type="checkbox"
                      checked={form.isMax}
                      onChange={(e) => set("isMax", e.target.checked)}
                    />{" "}
                    Es un máximo
                  </span>
                </label>
              </div>
            </Cristal>

            <Cristal as="section" aria-labelledby="pn-3">
              <h3 id="pn-3">3 · Cuánto debes hoy</h3>
              <div className="filters">
                {text("pending", "Saldo pendiente (€)", { inputMode: "decimal" })}
                <label>
                  A fecha de
                  <input
                    type="date"
                    value={form.pendingOn}
                    onChange={(e) => set("pendingOn", e.target.value)}
                  />
                </label>
              </div>
              <p className="muted small">
                Míralo en la app de tu banco o en el cuadro que te dieron.
              </p>
              {preview ? (
                <>
                  <Banda icono="info">
                    {preview.diffCents === 0
                      ? `Tu saldo coincide con el cuadro: ${formatCents(preview.computedPendingCents)}.`
                      : `La app calculaba ${formatCents(preview.computedPendingCents)}; tú dices ${formatCents(preview.statedPendingCents)}. Diferencia: ${formatCents(Math.abs(preview.diffCents))}.`}
                  </Banda>
                  {preview.diffCents === 0 ? null : (
                    <fieldset className="filters">
                      <legend className="muted small">Con qué saldo me quedo</legend>
                      <Pildora
                        type="button"
                        aria-pressed={!useApp}
                        onClick={() => setUseApp(false)}
                      >
                        Usar el tuyo
                      </Pildora>
                      <Pildora type="button" aria-pressed={useApp} onClick={() => setUseApp(true)}>
                        Usar el de la app
                      </Pildora>
                    </fieldset>
                  )}
                </>
              ) : null}
            </Cristal>

            <div className="filters">
              <Pildora type="submit" disabled={busy}>
                Comparar con el cuadro
              </Pildora>
              <Pildora
                type="button"
                icono="check"
                escribe
                disabled={busy || !preview}
                onClick={() => void save()}
              >
                Guardar el préstamo
              </Pildora>
            </div>
          </form>
        )}
      </Status>
    </section>
  );
}
