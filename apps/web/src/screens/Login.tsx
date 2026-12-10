import { useState } from "react";
import { Cristal, Marca, Pildora } from "../cristal";

/** Pide el token una vez; el padre lo guarda y lo comprueba contra la API. */
export function Login({
  onSubmit,
  error,
}: {
  onSubmit: (token: string) => void;
  error?: string | null;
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
            if (token.trim()) onSubmit(token.trim());
          }}
        >
          <label>
            Token de acceso
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} />
          </label>
          <Pildora type="submit" variante="prim">
            Entrar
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
