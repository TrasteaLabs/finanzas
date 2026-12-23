import { useState } from "react";
import { Cristal, Marca, Pildora } from "../cristal";

/** Pide el token una vez; el padre lo guarda y lo comprueba contra la API. */
export function Login({
  onSubmit,
  error,
  checking = false,
}: {
  onSubmit: (token: string) => void;
  error?: string | null;
  /** Se está comprobando el token: no se manda otra vez. */
  checking?: boolean;
}) {
  const [token, setToken] = useState("");
  return (
    <main className="login">
      <Cristal>
        <div className="marca">
          <Marca />
          <h1>Finanzas</h1>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!checking && token.trim()) onSubmit(token.trim());
          }}
        >
          <label>
            Token de acceso
            <input
              type="password"
              value={token}
              aria-describedby="login-ayuda"
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <p className="pie" id="login-ayuda">
            Es la línea <code>FINANZAS_TOKEN</code> del fichero <code>.env</code> del servidor.
          </p>
          <Pildora type="submit" variante="prim" disabled={checking}>
            {checking ? "Comprobando…" : "Entrar"}
          </Pildora>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </form>
      </Cristal>
    </main>
  );
}
