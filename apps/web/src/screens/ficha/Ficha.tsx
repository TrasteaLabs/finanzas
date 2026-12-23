import { type Explanation, formatEuros, textoEstimacionVivienda } from "@finanzas/panel";
import type { ValuationInfo } from "@finanzas/schema";
import { type ReactNode, useCallback, useState } from "react";
import { Aviso, Cifra, Cristal, LineaDatos, Pildora } from "../../cristal";
import { Explica } from "../../explica";
import { formatDate } from "../../format";

/** Lo que una ficha tiene abierto: poner al día su valor o cambiar cómo funciona. */
export type HojaFicha = "actualizar" | "configurar";

/**
 * La cabeza de una ficha de Patrimonio (024), igual para el fondo, el plan de ahorro, la vivienda y
 * un préstamo: lo que vale (o lo que debes) y su cambio, y los dos botones que abren sus hojas.
 */
export function CabezaFicha({
  id,
  titulo,
  cents,
  explica = null,
  cambio = null,
  explicaCambio = null,
  datos,
  onActualizar,
  onConfigurar,
  children,
}: {
  id: string;
  titulo: string;
  cents: number;
  explica?: Explanation | null;
  cambio?: string | null;
  explicaCambio?: Explanation | null;
  datos: readonly ReactNode[];
  onActualizar: () => void;
  onConfigurar?: () => void;
  children?: ReactNode;
}) {
  return (
    <Cristal as="section" halo className="hero tarjeta" aria-labelledby={id}>
      <div className="izq">
        <div className="ex-zona">
          <div className="ex-tit">
            <h3 className="que" id={id}>
              {titulo}
            </h3>
            <Explica e={explica} cubre />
          </div>
          <Cifra cents={cents} />
        </div>
        {cambio !== null && (
          <span className="pat-lado">
            <b>{cambio}</b>
            <Explica e={explicaCambio} cubre />
          </span>
        )}
        <LineaDatos tramos={datos} />
        {children}
        <div className="ficha-acciones">
          <Pildora mini icono="sync" onClick={onActualizar}>
            Actualizar
          </Pildora>
          {onConfigurar && (
            <Pildora mini icono="settings" onClick={onConfigurar}>
              Configurar
            </Pildora>
          )}
        </div>
      </div>
    </Cristal>
  );
}

/** Cuántos valores se ven de entrada. */
const VISIBLES = 12;

/** Los valores que ha tenido, del más nuevo al más viejo. Sin ninguno, no sale. */
export function HistorialValores({ history }: { history: ValuationInfo["history"] }) {
  const [todos, setTodos] = useState(false);
  if (history.length === 0) return null;
  const filas = todos ? history : history.slice(0, VISIBLES);
  return (
    <Cristal as="section" aria-labelledby="ficha-historial">
      <h3 id="ficha-historial">Historial</h3>
      <ul className="lista-historial">
        {filas.map((h, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: dos valores pueden tener la misma fecha.
          <li key={i}>
            <div>
              <span className="n">{formatDate(h.asOf)}</span>
              <span className="s">
                {h.source === "ESTIMATED" && h.quarter
                  ? textoEstimacionVivienda(h.quarter)
                  : "lo escribiste tú"}
              </span>
            </div>
            <span className="v">{formatEuros(h.valueCents)}</span>
          </li>
        ))}
      </ul>
      {history.length > filas.length && (
        <p>
          <Pildora mini onClick={() => setTodos(true)}>
            Ver los {history.length}
          </Pildora>
        </p>
      )}
    </Cristal>
  );
}

/**
 * Lo que comparten las fichas: qué hoja está abierta y lo que se guarda en ella. Al guardar bien, la
 * hoja se cierra y el aviso sale en la página; si falla, el motivo se queda dentro de la hoja.
 */
export function useFicha(reload: () => void) {
  const [hoja, setHoja] = useState<HojaFicha | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const closeMessage = useCallback(() => setMessage(null), []);
  const abrir = (h: HojaFicha) => {
    setError(null);
    setMessage(null);
    setHoja(h);
  };
  const cerrar = () => {
    setError(null);
    setHoja(null);
  };
  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const text = await action();
      setHoja(null);
      setMessage(text);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return { hoja, abrir, cerrar, busy, setBusy, error, setError, message, closeMessage, run };
}

/** El motivo de un fallo, dentro de la hoja. */
export function ErrorFicha({ error }: { error: string | null }) {
  return error === null ? null : (
    <p role="alert" className="error">
      {error}
    </p>
  );
}

export function AvisoFicha({ message, onClose }: { message: string | null; onClose: () => void }) {
  return message === null ? null : <Aviso className="ok" texto={message} onClose={onClose} />;
}
