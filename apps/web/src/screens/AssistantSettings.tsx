/**
 * Sección «Asistente» de los ajustes (encargo 009, P2; H9, H10): lo que Claude sabe de ti. Se
 * escribe un texto libre (≤ 2.000 caracteres) y, debajo, «Esto es lo que verá Claude»: el texto
 * exacto que la API da a `get_profile` (la parte escrita y la que calcula el servidor, sin cifras).
 */
import { type AssistantProfile, PROFILE_MAX_CHARS } from "@finanzas/schema";
import { useState } from "react";
import { useApi } from "../ApiContext";
import { getAssistantProfile, putAssistantProfile } from "../api";
import { Pildora } from "../cristal";
import { Status } from "../ui";
import { useLoad } from "../useLoad";
import { Campo, Grupo } from "./Settings";

const TOO_LONG = "Como mucho 2.000 caracteres.";

/** «2.001 / 2.000» (con el punto de millar también en 4 cifras). */
const countText = (n: number) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".")} / 2.000`;

function Editor({ initial }: { initial: AssistantProfile }) {
  const api = useApi();
  const [profile, setProfile] = useState<AssistantProfile>(initial);
  const [text, setText] = useState(initial.written ?? "");
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");

  const change = (value: string) => {
    setText(value);
    setError(value.length > PROFILE_MAX_CHARS ? TOO_LONG : null);
    setProblem(null);
    setState("idle");
  };

  async function save() {
    if (text.length > PROFILE_MAX_CHARS) {
      setError(TOO_LONG);
      return;
    }
    setProblem(null);
    setState("saving");
    try {
      setProfile(await putAssistantProfile(api, { written: text }));
      setState("saved");
    } catch (e) {
      setState("idle");
      setProblem(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <Grupo
      titulo="Lo que sabe Claude de ti"
      texto="Cuéntale a Claude lo que le ayuda a entenderte (a qué te dedicas, qué quieres conseguir, cómo cobras). Lo ve cada vez que empieza a hablar de tus finanzas. No escribas contraseñas."
      vaciar
      onReset={() => change("")}
    >
      <Campo label="Lo que quieres que sepa Claude" error={error ?? undefined}>
        {(p) => (
          <textarea
            id={p.id}
            className="entrada"
            rows={6}
            value={text}
            aria-invalid={p.invalid || undefined}
            aria-describedby={p.describedBy}
            style={{
              width: "100%",
              font: "inherit",
              fontSize: "var(--t-bodyLarge)",
              padding: "12px",
              resize: "vertical",
            }}
            onChange={(e) => change(e.target.value)}
          />
        )}
      </Campo>
      <p className="pie" aria-live="polite">
        {countText(text.length)}
      </p>
      <div className="ajustes-guardar">
        <Pildora
          variante="prim"
          escribe
          disabled={state === "saving"}
          aria-label="Guardar lo del asistente"
          onClick={save}
        >
          Guardar
        </Pildora>
        {state === "saved" && <span role="status">Guardado</span>}
        {problem && (
          <>
            <span role="alert" className="campo-error">
              {problem}
            </span>
            <Pildora icono="refresh" escribe onClick={save}>
              Reintentar
            </Pildora>
          </>
        )}
      </div>
      <h4>Esto es lo que verá Claude</h4>
      <p className="pie">
        Es el texto exacto que recibe con la herramienta del perfil. Lo de abajo lo calcula el
        servidor y nunca lleva importes ni números de cuenta.
      </p>
      <section aria-label="Esto es lo que verá Claude">
        <pre
          // biome-ignore lint/a11y/noNoninteractiveTabindex: se puede leer y desplazar con el teclado.
          tabIndex={0}
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0, font: "inherit" }}
        >
          {profile.text}
        </pre>
      </section>
    </Grupo>
  );
}

export function SeccionAsistente() {
  const api = useApi();
  const s = useLoad(() => getAssistantProfile(api), "ajustes-asistente");
  return (
    <div className="ajustes-lista" style={{ marginTop: 16 }}>
      <Status s={s} filas={4}>
        {(d) => <Editor initial={d} />}
      </Status>
    </div>
  );
}
