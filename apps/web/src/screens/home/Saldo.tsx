import type { Explanation, ReadyView } from "@finanzas/panel";
import { formatCents } from "@finanzas/panel";
import { type ReactNode, useEffect, useState } from "react";
import { Cifra, Cristal, GraficaLinea, LineaDatos } from "../../cristal";
import { Explica } from "../../explica";

const SEEN_KEY = "finanzas.saldoVisto";

/** El último saldo que se vio (para que la cifra viaje desde él); `undefined` si no hay. */
function lastSeen(): number | undefined {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    const n = raw === null ? Number.NaN : Number(raw);
    return Number.isSafeInteger(n) ? n : undefined;
  } catch {
    return undefined;
  }
}

/**
 * El protagonista (013): el saldo total en la tarjeta de cristal con el halo jade, con su línea de
 * datos y, a su lado (debajo en una ventana estrecha), la línea de 12 meses, más baja que antes.
 */
export function Saldo({
  view,
  explica,
  children,
}: {
  view: ReadyView;
  explica: Explanation;
  /** Las cuentas que lo suman, en la misma tarjeta (024). */
  children?: ReactNode;
}) {
  const [from] = useState(lastSeen);
  // Región viva que cambia una sola vez: vacía mientras la cifra viaja y, al llegar, la frase con
  // el valor final y la referencia (012). Los pasos intermedios no se anuncian.
  const [anuncio, setAnuncio] = useState("");
  useEffect(() => {
    try {
      localStorage.setItem(SEEN_KEY, String(view.balanceCents));
    } catch {
      // Sin almacenamiento, la cifra no viaja: no pasa nada.
    }
  }, [view.balanceCents]);
  return (
    <Cristal as="section" halo className="hero" aria-labelledby="saldo-t">
      <div className="izq">
        <div className="ex-zona">
          <div className="ex-tit">
            <h2 className="que" id="saldo-t">
              Saldo total
            </h2>
            <Explica e={explica} cubre />
          </div>
          <Cifra
            cents={view.balanceCents}
            {...(from === undefined ? {} : { desde: from })}
            alAcabar={() => setAnuncio(view.balanceSpoken)}
          />
        </div>
        <p className="sr-only" aria-live="polite" data-testid="anuncio-saldo">
          {anuncio}
        </p>
        <LineaDatos tramos={view.balanceLine} />
      </div>
      {view.history.length > 0 && (
        <GraficaLinea
          puntos={view.history}
          etiqueta={view.historyLabel}
          formato={formatCents}
          alto={150}
        />
      )}
      {children}
    </Cristal>
  );
}
