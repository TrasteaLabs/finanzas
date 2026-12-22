import { BILL_TEXTS, dayName, formatCents, freeLines, freeSummary } from "@finanzas/panel";
import type { BillsMonth } from "@finanzas/schema";
import { Hoja, Texto as Text } from "../../cristal";
import { ConTinta } from "./ConTinta";
import { Linea } from "./Filas";

/** El desglose de «Libre hasta la nómina». */
export function HojaLibre({ m, onClose }: { m: BillsMonth; onClose: () => void }) {
  return (
    <Hoja titulo={BILL_TEXTS.free} onClose={onClose}>
      <ConTinta>
        {(tx) => (
          <>
            {m.free && m.payday ? (
              <>
                <Text style={tx.fuerte}>{freeSummary(m.free)}</Text>
                {freeLines(m.free).map((l) => (
                  <Linea key={l.key} a={l.label} b={formatCents(l.cents)} />
                ))}
                <Text style={tx.pie}>
                  Mira solo la cuenta donde cobras, sin contar el gasto del día a día (súper,
                  gasolina, ocio). La nómina es estimada
                  {m.payday.late ? " y se retrasa" : ""}: el {dayName(m.payday.on)}.
                </Text>
              </>
            ) : (
              <Text style={tx.sub}>{m.payday ? BILL_TEXTS.noBalance : BILL_TEXTS.noPayday}</Text>
            )}
            <Text style={tx.pie}>Elegir otra nómina se hace desde la web.</Text>
          </>
        )}
      </ConTinta>
    </Hoja>
  );
}
