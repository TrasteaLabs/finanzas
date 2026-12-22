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
  showsFree,
  spoken,
} from "@finanzas/panel";
import type { BillRow, BillsMonth } from "@finanzas/schema";
import { useState } from "react";
import { View } from "react-native";
import {
  Banda,
  Cifra,
  Cristal,
  EstadoCentro,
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
import { Agenda, Grupo } from "./Filas";
import { HojaLibre } from "./HojaLibre";
import { HojaPropuestas } from "./HojaPropuestas";
import { HojaRecibo } from "./HojaRecibo";

const MIN_MONTHS = 3;

type Abierta =
  | { kind: "bill"; row: BillRow }
  | { kind: "free" }
  | { kind: "left" }
  | { kind: "proposals" }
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
  const [vista, setVista] = useState<"lista" | "agenda">("lista");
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
        <View style={styles.mes}>
          <Pildora
            label="Lista"
            mini
            elegida={vista === "lista"}
            onPress={() => setVista("lista")}
          />
          <Pildora
            label="Agenda"
            mini
            elegida={vista === "agenda"}
            onPress={() => setVista("agenda")}
          />
        </View>
      </View>
      {poco ? (
        <Cristal>
          <EstadoCentro icono="info">
            <Text style={[tx.sub, styles.centrado]}>{BILL_TEXTS.tooLittle}</Text>
          </EstadoCentro>
        </Cristal>
      ) : (
        <>
          <View style={styles.pestanas} testID="pestanas-recibos">
            <View style={styles.pildoras}>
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
            <Text style={tx.sub}>{elegida.monthly}</Text>
          </View>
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
              <LineaDatos tramos={[billsRange(m.month), elegida.what]} />
            </CifraTocable>
          </Cristal>
          {showsFree(m) && (
            <Tocable
              onPress={() => setAbierta({ kind: "free" })}
              accessibilityLabel={spoken(`${BILL_TEXTS.free}. ${libre}`)}
              style={[styles.libre, { backgroundColor: t.c.chip }]}
            >
              <Text style={tx.sub}>{BILL_TEXTS.free}</Text>
              <Text style={tx.pantalla}>
                {m.free
                  ? m.free.freeCents < 0
                    ? `Te faltan ${formatCents(-m.free.freeCents)}`
                    : formatCents(m.free.freeCents)
                  : "—"}
              </Text>
              <Text style={tx.sub}>
                {m.payday
                  ? `hasta el ${dayName(m.payday.on)} (estimada)${m.payday.late ? " · se retrasa" : ""}`
                  : BILL_TEXTS.noPayday}
              </Text>
              {m.free?.accountName && (
                <Text style={tx.sub}>Mira solo {m.free.accountName}, donde cobras.</Text>
              )}
            </Tocable>
          )}
          {m.proposalsCount > 0 && (
            <Banda
              texto={
                m.proposalsCount === 1
                  ? "1 posible recibo nuevo"
                  : `${m.proposalsCount} posibles recibos nuevos`
              }
            >
              <Pildora
                label="Revisar"
                mini
                variante="prim"
                onPress={() => setAbierta({ kind: "proposals" })}
              />
            </Banda>
          )}
          {vista === "agenda" ? (
            <Agenda m={m} rows={[...todas, ...m.upcoming].filter(deja)} onOpen={abrir} />
          ) : (
            <>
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
                <Cristal>
                  <EstadoCentro icono="inbox">
                    <Text style={[tx.sub, styles.centrado]}>
                      {noBillsMonthText(m.loans.length)}
                    </Text>
                  </EstadoCentro>
                </Cristal>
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
              <Grupo
                titulo={`${BILL_TEXTS.stopped} y que no tocan este mes`}
                rows={parados}
                onOpen={abrir}
              />
            </>
          )}
        </>
      )}
      {abierta?.kind === "bill" && (
        <HojaRecibo
          row={abierta.row}
          api={api}
          onQuitado={(undo) => onQuitado(abierta.row.name, undo)}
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
      {abierta?.kind === "free" && <HojaLibre m={m} onClose={() => setAbierta(null)} />}
      {abierta?.kind === "proposals" && (
        <HojaPropuestas api={api} onChanged={recargar} onClose={() => setAbierta(null)} />
      )}
    </>
  );
}
