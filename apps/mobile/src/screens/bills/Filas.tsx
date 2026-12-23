import { billAmount, billLabel, dayName, monthName, spoken, statusLine } from "@finanzas/panel";
import type { BillRow, BillsMonth } from "@finanzas/schema";
import { createContext, useContext } from "react";
import { View } from "react-native";
import {
  FilaDato,
  type IconoName,
  Logo,
  RADIO,
  Texto as Text,
  Tocable,
  texto,
  useTema,
} from "../../cristal";
import { styles } from "./estilos";
export const ICONO: Record<BillRow["status"], IconoName> = {
  PAID: "check",
  PENDING: "schedule",
  LATE: "warning",
  STOPPED: "info",
  NOT_THIS_MONTH: "info",
};

/**
 * El color de la categoría (de primer nivel) de un recibo, para el círculo con la inicial de su logo
 * (015). Lo pone `BillsScreen` con las categorías del servidor; sin él, el círculo va en chip.
 */
export const ColorCategoria = createContext<(categoryId: string | null) => string | undefined>(
  () => undefined,
);

export function FilaRecibo({ row, onPress }: { row: BillRow; onPress: () => void }) {
  const label = billLabel(row);
  const colorDe = useContext(ColorCategoria);
  const { amount, expected } = billAmount(row);
  return (
    <Tocable
      onPress={onPress}
      accessibilityLabel={spoken(label)}
      style={{ borderRadius: RADIO.fila }}
    >
      <FilaDato
        icono={ICONO[row.status]}
        logo={<Logo name={row.name} color={colorDe(row.categoryId)} />}
        nombre={row.name}
        sub={`${statusLine(row)}${row.change ? ` · ${row.change.direction === "UP" ? "sube" : "baja"}` : ""}${expected ? ` · ${expected}` : ""}`}
        lineasSub={2}
        importe={amount}
      />
    </Tocable>
  );
}

export function Grupo({
  titulo,
  sub,
  nota,
  rows,
  onOpen,
}: {
  titulo: string;
  sub?: string;
  nota?: string;
  rows: readonly BillRow[];
  onOpen: (r: BillRow) => void;
}) {
  const tx = texto(useTema());
  if (rows.length === 0) return null;
  return (
    <View style={styles.grupo}>
      <View style={styles.rotulo}>
        <Text style={tx.fuerte} accessibilityRole="header">
          {titulo}
        </Text>
        {sub && <Text style={tx.sub}>{sub}</Text>}
      </View>
      {nota && <Text style={tx.pie}>{nota}</Text>}
      {rows.map((r) => (
        <FilaRecibo key={r.id} row={r} onPress={() => onOpen(r)} />
      ))}
    </View>
  );
}

/** La agenda del mes, en su hoja: un renglón por día con recibos, el de hoy marcado y el de cobrar. */
export function Agenda({
  m,
  rows,
  onOpen,
}: {
  m: BillsMonth;
  rows: readonly BillRow[];
  onOpen: (r: BillRow) => void;
}) {
  const tx = texto(useTema());
  const days = new Map<string, BillRow[]>();
  for (const r of rows) {
    if (r.dueOn === null) continue;
    days.set(r.dueOn, [...(days.get(r.dueOn) ?? []), r]);
  }
  const keys = [
    ...new Set([
      ...days.keys(),
      ...(m.payday ? [m.payday.on] : []),
      ...(m.today.startsWith(m.month) ? [m.today] : []),
    ]),
  ].sort();
  const diasDelMes = [...days.keys()].filter((d) => d.startsWith(m.month)).length;
  const resumen = `${diasDelMes === 0 ? "Sin cargos" : `Cargos en ${diasDelMes} ${diasDelMes === 1 ? "día" : "días"}`} en ${monthName(m.month)}.`;
  return (
    <View>
      <Text style={tx.pie} accessibilityLabel={spoken(resumen)}>
        {resumen}
      </Text>
      {keys.map((d) => (
        <View key={d} style={styles.dia} testID={`dia-${d}`}>
          <Text
            style={d === m.today ? tx.fuerte : tx.sub}
            accessibilityLabel={spoken(
              `${dayName(d)}${d === m.today ? ", hoy" : ""}${d === m.payday?.on ? ", cobras (estimada)" : ""}`,
            )}
          >
            {dayName(d)}
            {d === m.today ? " · hoy" : ""}
            {d === m.payday?.on ? " · cobras (estimada)" : ""}
          </Text>
          {(days.get(d) ?? []).map((r) => (
            <FilaRecibo key={r.id} row={r} onPress={() => onOpen(r)} />
          ))}
        </View>
      ))}
    </View>
  );
}

export function Linea({ a, b }: { a: string; b: string }) {
  const tx = texto(useTema());
  return (
    <View style={styles.linea}>
      <Text style={tx.sub}>{a}</Text>
      <Text style={tx.fuerte}>{b}</Text>
    </View>
  );
}
