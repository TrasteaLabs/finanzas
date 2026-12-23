import {
  BILL_PERIOD_OPTIONS,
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
import { TextInput, View } from "react-native";
import {
  campo,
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
import { styles } from "./estilos";
import { Linea } from "./Filas";

/** «Cambiar» (024): el nombre y cada cuánto se cobra. Manda solo lo que cambia. */
function Cambiar({
  row,
  onGuardar,
  onCancelar,
}: {
  row: BillRow;
  onGuardar: (cambio: { name?: string; period?: BillRow["period"] }) => void;
  onCancelar: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  const [nombre, setNombre] = useState(row.name);
  const [periodo, setPeriodo] = useState(row.period);
  const [falta, setFalta] = useState(false);
  const guardar = () => {
    const limpio = nombre.trim();
    if (limpio === "") return setFalta(true);
    const cambio = {
      ...(limpio === row.name ? {} : { name: limpio }),
      ...(periodo === row.period ? {} : { period: periodo }),
    };
    if (Object.keys(cambio).length === 0) onCancelar();
    else onGuardar(cambio);
  };
  return (
    <View style={styles.propuesta}>
      <Text style={tx.etiqueta}>Nombre</Text>
      <TextInput
        {...campo(t)}
        value={nombre}
        onChangeText={(x) => {
          setNombre(x);
          setFalta(false);
        }}
        maxLength={80}
        accessibilityLabel="Nombre del recibo"
      />
      {falta && (
        <Text style={tx.sub} accessibilityRole="alert">
          Escribe un nombre.
        </Text>
      )}
      <Text style={tx.etiqueta}>Cada cuánto</Text>
      <View style={styles.pildoras}>
        {BILL_PERIOD_OPTIONS.map(([valor, label]) => (
          <Pildora
            key={valor}
            label={label}
            mini
            elegida={periodo === valor}
            onPress={() => setPeriodo(valor)}
          />
        ))}
      </View>
      <View style={styles.botones}>
        <Pildora label="Guardar" variante="prim" escribe onPress={guardar} />
        <Pildora label="Cancelar" onPress={onCancelar} />
      </View>
    </View>
  );
}

/** Los cargos de un recibo (gráfica y resumen) y lo que se le puede cambiar. */
export function CuerpoRecibo({
  row,
  api,
  onQuitado,
  onCambiado,
  onClose,
}: {
  row: BillRow;
  api: BillsApi;
  onQuitado: (undo: string | undefined) => void;
  onCambiado: () => void;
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
  const [cambiando, setCambiando] = useState(false);
  const parado = row.status === "STOPPED";
  async function cambiar(cambio: Parameters<BillsApi["patchBill"]>[1]) {
    setError(null);
    const r = await api.patchBill(row.id, cambio);
    if (r.ok) {
      if (cambio.paused === false && r.data.status === "STOPPED") {
        setError(BILL_TEXTS.stillStopped);
        return;
      }
      onCambiado();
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
  /** Con todos los cargos iguales la gráfica es una raya: basta la frase. */
  const varia = new Set(puntos.map((p) => p.cents)).size > 1;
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
          {varia && <GraficaLinea puntos={puntos} etiqueta={resumen} alto={130} />}
          <Text style={tx.sub}>{resumen}</Text>
        </>
      )}
      {error && (
        <Text style={tx.sub} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {cambiando ? (
        <Cambiar
          row={row}
          onGuardar={(c) => void cambiar(c)}
          onCancelar={() => setCambiando(false)}
        />
      ) : (
        <View style={styles.pildoras}>
          <Pildora label="Cambiar" onPress={() => setCambiando(true)} />
          <Pildora
            escribe
            label={parado ? "Reactivar" : "Parar recibo"}
            onPress={() => void cambiar({ paused: !parado })}
          />
          <Pildora escribe label="No es un recibo" onPress={() => void quitar()} />
        </View>
      )}
    </>
  );
}

/** La hoja de un recibo: estado, subida, gráfica de cargos, «Cambiar», «Parar» y «No es un recibo». */
export function HojaRecibo({
  row,
  api,
  onQuitado,
  onCambiado,
  onClose,
  onFicha,
}: {
  row: BillRow;
  api: BillsApi;
  onQuitado: (undo: string | undefined) => void;
  onCambiado: () => void;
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
        <CuerpoRecibo
          row={row}
          api={api}
          onQuitado={onQuitado}
          onCambiado={onCambiado}
          onClose={onClose}
        />
      )}
    </Hoja>
  );
}
