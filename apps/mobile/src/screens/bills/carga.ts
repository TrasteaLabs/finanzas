import { useCallback, useEffect, useRef, useState } from "react";
import type { Result } from "../../http";

export const causa = (r: { ok: false; error: { message: string } }) => r.error.message;

/** La hora local «HH:MM», para decir de cuándo son los datos que se enseñan sin conexión. */
function horaAhora(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * Una pieza que se pide al servidor, con su estado y el modo de repetirla. Si el servidor no
 * contesta (011, H10) y ya había datos buenos de esta misma petición, se siguen enseñando con la
 * hora de cuando se leyeron (`offlineAt`); solo en memoria, nada en disco.
 */
export function useCarga<T>(pedir: () => Promise<Result<T>>) {
  const [estado, setEstado] = useState<
    | { status: "loading" }
    | { status: "error"; cause: string; offline: boolean }
    | { status: "ok"; data: T; offlineAt?: string }
  >({ status: "loading" });
  const vez = useRef(0);
  const ultimo = useRef<{ pedir: unknown; data: T; at: string } | null>(null);
  const cargar = useCallback((): Promise<void> => {
    const esta = ++vez.current;
    setEstado((previo) => (previo.status === "ok" ? previo : { status: "loading" }));
    const fallo = (cause: string, offline: boolean) => {
      const u = ultimo.current;
      return offline && u !== null && u.pedir === pedir
        ? { status: "ok" as const, data: u.data, offlineAt: u.at }
        : { status: "error" as const, cause, offline };
    };
    return pedir()
      .then((r) => {
        if (!r.ok) return fallo(causa(r), r.error.kind === "OFFLINE");
        ultimo.current = { pedir, data: r.data, at: horaAhora() };
        return { status: "ok" as const, data: r.data };
      })
      .catch((e: unknown) =>
        fallo(e instanceof Error ? e.message : String(e), e instanceof TypeError),
      )
      .then((s) => {
        if (esta === vez.current) setEstado(s);
      });
  }, [pedir]);
  useEffect(() => {
    void cargar();
  }, [cargar]);
  return { estado, recargar: cargar };
}
