import {
  BILL_TEXTS,
  type BillTab,
  billsRange,
  billTabs,
  dayName,
  explainBills,
  formatCents,
  freeSummary,
  inBillTab,
  monthTitle,
  noBillsMonthText,
  proposalsText,
  showsFree,
  spoken,
} from "@finanzas/panel";
import type { BillRow, BillsMonth } from "@finanzas/schema";
import { useState } from "react";
import { View } from "react-native";
import {
  Cifra,
  Cristal,
  EstadoCentro,
  Hoja,
  LineaDatos,
  Pildora,
  Texto as Text,
  Tocable,
  texto,
  useTema,
} from "../../cristal";
import { CifraTocable, HojaExplica } from "../../explica";
import type { BillsApi } from "../BillsScreen";
import { BarraPagado } from "../WorthScreen";
import { styles } from "./estilos";
import { Agenda, FilaRecibo, Grupo } from "./Filas";
import { HojaLibre } from "./HojaLibre";
import { HojaPropuestas } from "./HojaPropuestas";
import { HojaRecibo } from "./HojaRecibo";

const MIN_MONTHS = 3;

type Abierta =
  | { kind: "bill"; row: BillRow }
  | { kind: "free" }
  | { kind: "left" }
  | { kind: "proposals" }
  | { kind: "agenda" }
  | null;

export function Listo({
  m,
  api,
  onMes,
  recargar,
  onQuitado,
  onFicha,
  ver = "ALL",
  topOf = (id: string) => id,
}: {
  m: BillsMonth;
  api: BillsApi;
  onMes: (delta: number) => void;
  recargar: () => void;
  /** Se ha dicho «No es un recibo»: con qué se deshace (023). */
  onQuitado: (nombre: string, undo: string | undefined) => void;
  onFicha: (id: string) => void;
  /** La pestaña de arranque: Todo, Suscripciones, Casa o Préstamos (015, `billtabs` de la web). */
  ver?: BillTab;
  /** La categoría de primer nivel de una categoría (para Casa y Préstamos). */
  topOf?: (id: string) => string | null;
}) {
  const t = useTema();
  const tx = texto(t);
  const [verParados, setVerParados] = useState(false);
  const [abierta, setAbierta] = useState<Abierta>(null);
  const abrir = (row: BillRow) => setAbierta({ kind: "bill", row });
  const [pestana, setPestana] = useState<BillTab>(ver);
  const todas = [...m.bills, ...m.loans, ...m.own];
  const pestanas = billTabs(todas, topOf);
  const elegida =
    pestanas.find((p) => p.tab === pestana) ?? (pestanas[0] as (typeof pestanas)[number]);
  const deja = (r: BillRow) => inBillTab(r, pestana, topOf);
  const recibos = m.bills.filter(deja);
  const tarde = recibos.filter((r) => r.status === "LATE");
  const pendientes = recibos.filter((r) => r.status === "PENDING");
  const pagados = recibos.filter((r) => r.status === "PAID");
  const parados = recibos.filter((r) => r.status === "STOPPED" || r.status === "NOT_THIS_MONTH");
  const poco = m.historyMonths < MIN_MONTHS && todas.length === 0;
  const suma = (rs: readonly BillRow[]) =>
    rs.reduce(
      (a, r) => a + (r.status === "PAID" ? (r.paidCents ?? r.expectedCents) : r.expectedCents),
      0,
    );
  const libre =
    m.free && m.payday
      ? freeSummary(m.free)
      : m.payday
        ? BILL_TEXTS.noBalance
        : BILL_TEXTS.noPayday;
  return (
    <>
      <View style={styles.controles}>
        <View style={styles.mes}>
          <Pildora label="‹" mini accessibilityLabel="Mes anterior" onPress={() => onMes(-1)} />
          <Text style={tx.fuerte} accessibilityLiveRegion="polite">
            {monthTitle(m.month)} {m.month.slice(0, 4)}
          </Text>
          <Pildora label="›" mini accessibilityLabel="Mes siguiente" onPress={() => onMes(1)} />
        </View>
        {!poco && <Pildora label="Agenda" mini onPress={() => setAbierta({ kind: "agenda" })} />}
      </View>
      {poco ? (
        <Cristal>
          <EstadoCentro icono="info">
            <Text style={[tx.sub, styles.centrado]}>{BILL_TEXTS.tooLittle}</Text>
          </EstadoCentro>
        </Cristal>
      ) : (
        <>
          <Cristal halo>
            {/* La cifra de la pantalla, en cristal con su halo (013); sin desenfoque fuera de Inicio. */}
            <CifraTocable
              titulo={<Text style={[tx.boton, { color: tx.sub.color }]}>{elegida.leftTitle}</Text>}
              etiqueta={spoken(
                `${elegida.leftTitle} ${formatCents(elegida.leftCents)}, ${billsRange(m.month)}. ${elegida.what}. ${elegida.paidLabel}`,
              )}
              onPress={() => setAbierta({ kind: "left" })}
              style={styles.hero}
            >
              <Cifra cents={elegida.leftCents} />
              <BarraPagado pct={elegida.pct} frase={elegida.paidLabel} />
              <LineaDatos tramos={[billsRange(m.month), elegida.what, elegida.monthly]} />
            </CifraTocable>
            {showsFree(m) && (
              <Tocable
                onPress={() => setAbierta({ kind: "free" })}
                accessibilityLabel={spoken(`${BILL_TEXTS.free}. ${libre}`)}
                style={[styles.libre, { borderTopColor: t.c.line }]}
              >
                <View style={styles.rotulo}>
                  <Text style={tx.cuerpo}>{BILL_TEXTS.free}</Text>
                  <Text style={tx.fuerte}>
                    {m.free
                      ? m.free.freeCents < 0
                        ? `Te faltan ${formatCents(-m.free.freeCents)}`
                        : formatCents(m.free.freeCents)
                      : "—"}
                  </Text>
                </View>
                <Text style={tx.pie}>
                  {m.payday
                    ? `hasta el ${dayName(m.payday.on)} (estimada)${m.payday.late ? " · se retrasa" : ""}`
                    : BILL_TEXTS.noPayday}
                </Text>
              </Tocable>
            )}
          </Cristal>
          <View style={styles.pildoras} testID="pestanas-recibos">
            {pestanas.map((p) => (
              <Pildora
                key={p.tab}
                label={`${p.label} ${p.count}`}
                mini
                elegida={pestana === p.tab}
                accessibilityLabel={`${p.label}: ${p.count}, ${p.monthly}`}
                onPress={() => setPestana(p.tab)}
              />
            ))}
          </View>
          <Cristal>
            <View style={styles.grupos}>
              <Grupo
                titulo={BILL_TEXTS.status.LATE}
                sub={`Queda ${formatCents(suma(tarde))}`}
                rows={tarde}
                onOpen={abrir}
              />
              <Grupo
                titulo={BILL_TEXTS.status.PENDING}
                sub={`Queda ${formatCents(suma(pendientes))}`}
                rows={pendientes}
                onOpen={abrir}
              />
              <Grupo
                titulo={BILL_TEXTS.status.PAID}
                sub={formatCents(suma(pagados))}
                rows={pagados}
                onOpen={abrir}
              />
              {recibos.length === 0 && pestana === "ALL" && (
                <Text style={tx.sub}>{noBillsMonthText(m.loans.length)}</Text>
              )}
              <Grupo
                titulo={BILL_TEXTS.loans}
                nota={BILL_TEXTS.loanNote}
                rows={m.loans.filter(deja)}
                onOpen={abrir}
              />
              <Grupo
                titulo={BILL_TEXTS.own}
                nota={BILL_TEXTS.ownNote}
                rows={m.own.filter(deja)}
                onOpen={abrir}
              />
              {parados.length > 0 && (
                <View style={styles.grupo}>
                  <Pildora
                    label={
                      verParados ? "Ocultar los parados" : `Ver los parados (${parados.length})`
                    }
                    mini
                    accessibilityLabel={`${verParados ? "Ocultar" : "Ver"} los parados y los que no tocan este mes: ${parados.length}`}
                    onPress={() => setVerParados(!verParados)}
                    style={styles.izquierda}
                  />
                  {verParados &&
                    parados.map((r) => <FilaRecibo key={r.id} row={r} onPress={() => abrir(r)} />)}
                </View>
              )}
            </View>
          </Cristal>
          <View style={styles.mas}>
            {m.proposalsCount > 0 && (
              <View style={styles.rotulo}>
                <Text style={tx.sub}>{proposalsText(m.proposalsCount)}</Text>
                <Pildora label="Revisar" mini onPress={() => setAbierta({ kind: "proposals" })} />
              </View>
            )}
            <Text style={tx.pie}>{BILL_TEXTS.addHint}</Text>
          </View>
        </>
      )}
      {abierta?.kind === "bill" && (
        <HojaRecibo
          row={abierta.row}
          api={api}
          onQuitado={(undo) => onQuitado(abierta.row.name, undo)}
          onCambiado={recargar}
          onClose={() => setAbierta(null)}
          onFicha={onFicha}
        />
      )}
      {abierta?.kind === "left" && (
        <HojaExplica
          e={explainBills(elegida, todas.filter(deja), billsRange(m.month))}
          onIr={(t) => (t.kind === "loan" ? () => onFicha(t.id) : null)}
          onClose={() => setAbierta(null)}
        />
      )}
      {abierta?.kind === "agenda" && (
        <Hoja titulo="Agenda" onClose={() => setAbierta(null)}>
          <Agenda m={m} rows={[...todas, ...m.upcoming].filter(deja)} onOpen={abrir} />
        </Hoja>
      )}
      {abierta?.kind === "free" && <HojaLibre m={m} onClose={() => setAbierta(null)} />}
      {abierta?.kind === "proposals" && (
        <HojaPropuestas api={api} onChanged={recargar} onClose={() => setAbierta(null)} />
      )}
    </>
  );
}
