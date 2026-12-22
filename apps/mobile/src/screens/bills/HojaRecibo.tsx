import {
  BILL_TEXTS,
  billAmount,
  changeText,
  chargesSummary,
  formatCents,
  shortDate,
  statusLine,
} from "@finanzas/panel";
import type { BillDetail, BillRow } from "@finanzas/schema";
import { useCallback, useState } from "react";
import {
  Esqueleto,
  GraficaLinea,
  Hoja,
  Pildora,
  Texto as Text,
  texto,
  useTema,
} from "../../cristal";
import type { BillsApi } from "../BillsScreen";
import { ConTinta } from "./ConTinta";
import { causa, useCarga } from "./carga";
import { Linea } from "./Filas";
/** Los cargos de un recibo (gráfica y resumen) y «No es un recibo». */
export function CuerpoRecibo({
  row,
  api,
  onQuitado,
  onClose,
}: {
  row: BillRow;
  api: BillsApi;
  onQuitado: (undo: string | undefined) => void;
  onClose: () => void;
}) {
  const tx = texto(useTema());
  const pedir = useCallback(() => api.getBill(row.id), [api, row.id]);
  const { estado } = useCarga<BillDetail>(pedir);
  const [error, setError] = useState<string | null>(null);
  async function quitar() {
    setError(null);
    const r = await api.deleteBill(row.id, true);
    if (r.ok) {
      onQuitado(r.data.undo);
      onClose();
    } else setError(causa(r));
  }
  const puntos = (estado.status === "ok" ? estado.data.charges : [])
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((c) => ({
      date: c.date,
      cents: c.amountCents,
      label: `${shortDate(c.date)}: ${formatCents(c.amountCents)}`,
    }));
  const resumen = chargesSummary(
    row.name,
    puntos.map((p) => p.cents),
  );
  return (
    <>
      {estado.status === "loading" && <Esqueleto alto={96} />}
      {estado.status === "error" && (
        <Text style={tx.sub}>No he podido leer los cargos ({estado.cause}).</Text>
      )}
      {puntos.length > 0 && (
        <>
          <GraficaLinea puntos={puntos} etiqueta={resumen} alto={130} />
          <Text style={tx.sub}>{resumen}</Text>
        </>
      )}
      {error && (
        <Text style={tx.sub} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <Pildora escribe label="No es un recibo" onPress={() => void quitar()} />
    </>
  );
}

/** La hoja de un recibo: estado, subida, gráfica de cargos y «No es un recibo». */
export function HojaRecibo({
  row,
  api,
  onQuitado,
  onClose,
  onFicha,
}: {
  row: BillRow;
  api: BillsApi;
  onQuitado: (undo: string | undefined) => void;
  onClose: () => void;
  onFicha: (id: string) => void;
}) {
  const cambio = row.change;
  const { amount, expected } = billAmount(row);
  return (
    <Hoja
      titulo={row.name}
      extra={<ConTinta>{(tx) => <Text style={tx.fuerte}>{amount}</Text>}</ConTinta>}
      onClose={onClose}
    >
      <Linea a="Estado" b={statusLine(row)} />
      {expected && <ConTinta>{(tx) => <Text style={tx.sub}>{expected}</Text>}</ConTinta>}
      {cambio && <ConTinta>{(tx) => <Text style={tx.sub}>{changeText(cambio)}</Text>}</ConTinta>}
      {row.kind === "LOAN" ? (
        <>
          <ConTinta>{(tx) => <Text style={tx.sub}>{BILL_TEXTS.loanNote}</Text>}</ConTinta>
          {row.loanId && (
            <Pildora
              label="Abrir préstamo"
              variante="prim"
              onPress={() => {
                onClose();
                onFicha(row.loanId as string);
              }}
            />
          )}
        </>
      ) : (
        <CuerpoRecibo row={row} api={api} onQuitado={onQuitado} onClose={onClose} />
      )}
    </Hoja>
  );
}
