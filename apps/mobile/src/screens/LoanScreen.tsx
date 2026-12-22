import { formatCents, formatEuros, loanTexts, myDebt, spoken, TEXTS } from "@finanzas/panel";
import type { LoanDetail, LoanRowState, SimulateRequest, SimulateResult } from "@finanzas/schema";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, TextInput, View } from "react-native";
import {
  BARRA_ALTO,
  Banda,
  BarraSuperior,
  Cifra,
  Cristal,
  campo,
  Esqueleto,
  EstadoCentro,
  FilaDato,
  Hoja,
  HUECO,
  Icono,
  LineaDatos,
  Pildora,
  Texto as Text,
  Tocable,
  texto,
  useTema,
  useTituloFuera,
} from "../cristal";
import type { Result } from "../http";
import { BarraPagado } from "./WorthScreen";

export interface LoanScreenProps {
  /** Pide la ficha (en la app, `GET /api/loans/:id`). */
  cargar: () => Promise<Result<LoanDetail>>;
  /** «¿Y si amortizo?»: solo calcula (en la app, `POST /api/loans/:id/simulate`). */
  simular: (request: SimulateRequest) => Promise<Result<SimulateResult>>;
  /** Vuelve a Patrimonio. */
  onBack: () => void;
  /** «Ver la vivienda»: lleva siempre a Patrimonio, vengas de donde vengas. */
  onOpenWorth: () => void;
  /** Hoy, para «Pagado el…» cuando falta la fecha (los tests lo fijan). */
  now?: () => Date;
}

/** 2026-11-30 → «30/11/2026». */
const fecha = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** 23 500 → «2,35 %». */
export function formatRate(rateE6: number): string {
  const whole = Math.floor(rateE6 / 10_000);
  const dec = String(rateE6 % 10_000)
    .padStart(4, "0")
    .replace(/0+$/, "");
  return `${whole}${dec ? `,${dec}` : ""} %`;
}

/**
 * Un importe a la española en céntimos, sin decimales de coma flotante: «5000», «5.000», «5.000,5».
 * `null` si no se entiende (un punto seguido de 3 cifras es de miles, nunca un decimal).
 */
export function parseCents(text: string): number | null {
  const t = text.trim();
  let whole: string;
  let dec = "";
  if (t.includes(",")) {
    if (!/^(\d{1,3}(\.\d{3})*|\d+),\d{1,2}$/.test(t)) return null;
    const [w = "", d = ""] = t.replaceAll(".", "").split(",");
    whole = w;
    dec = d;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    whole = t.replaceAll(".", "");
  } else if (/^\d+(\.\d{1,2})?$/.test(t)) {
    [whole = "", dec = ""] = t.split(".");
  } else return null;
  return Number(whole) * 100 + Number(dec.padEnd(2, "0"));
}

export interface YearBar {
  year: string;
  principalCents: number;
  interestCents: number;
}

/** Capital e intereses del cuadro sumados por año (la gráfica de la ficha). */
export function yearlyBars(rows: readonly LoanRowState[]): YearBar[] {
  const years = new Map<string, YearBar>();
  for (const r of rows) {
    const year = r.dueOn.slice(0, 4);
    const bar = years.get(year) ?? { year, principalCents: 0, interestCents: 0 };
    bar.principalCents += r.principalCents;
    bar.interestCents += r.interestCents;
    years.set(year, bar);
  }
  return [...years.values()];
}

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** «Quedan 142.518 € hasta enero de 2048; llevas pagados 6.100 € de intereses y te quedan 31.200 €.» */
export function chartSummary(d: LoanDetail): string {
  const end = d.endsOn;
  const until = end ? ` hasta ${MONTHS[Number(end.slice(5, 7)) - 1]} de ${end.slice(0, 4)}` : "";
  const debt = formatEuros(d.pendingCents ?? 0);
  if (d.interestPaidCents + d.interestLeftCents === 0) {
    return `Quedan ${debt}${until}. Este préstamo no tiene intereses.`;
  }
  return `Quedan ${debt}${until}; llevas pagados ${formatEuros(d.interestPaidCents)} de intereses y te quedan ${formatEuros(d.interestLeftCents)}.`;
}

/** Lo que lee el lector de pantalla de una fila del cuadro. */
export function rowLabel(r: LoanRowState, hasInterest: boolean): string {
  return [
    `Cuota ${r.n}`,
    fecha(r.dueOn),
    formatCents(r.paymentCents),
    `capital ${formatCents(r.principalCents)}`,
    hasInterest ? `intereses ${formatCents(r.interestCents)}` : null,
    r.paid ? "pagada" : r.next ? "próxima" : "pendiente",
  ]
    .filter(Boolean)
    .join(", ");
}

const ALTO_GRAFICA = 110;

/** Capital liso, intereses con borde discontinuo; el resumen en texto es el `content-desc` y va debajo. */
function Grafica({ detail }: { detail: LoanDetail }) {
  const t = useTema();
  const tx = texto(t);
  const bars = yearlyBars(detail.rows);
  const max = Math.max(1, ...bars.map((b) => b.principalCents + b.interestCents));
  const resumen = chartSummary(detail);
  return (
    <View style={styles.grafica}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={spoken(resumen)}
        importantForAccessibility="yes"
        testID="grafica-capital-intereses"
        style={styles.columnas}
      >
        {bars.map((b) => (
          <View key={b.year} style={styles.columna} importantForAccessibility="no-hide-descendants">
            <View
              style={{
                height: (b.interestCents / max) * ALTO_GRAFICA,
                borderWidth: 1,
                borderStyle: "dashed",
                borderColor: t.c.bar,
                borderBottomWidth: 0,
              }}
            />
            <View
              style={{ height: (b.principalCents / max) * ALTO_GRAFICA, backgroundColor: t.c.bar }}
            />
          </View>
        ))}
      </View>
      <View style={styles.leyenda}>
        <View style={styles.leyendaTramo}>
          <View style={[styles.lb, { backgroundColor: t.c.bar }]} />
          <Text style={tx.etiqueta}>Capital (baja tu deuda)</Text>
        </View>
        <View style={styles.leyendaTramo}>
          <View
            style={[styles.lb, { borderWidth: 1, borderStyle: "dashed", borderColor: t.c.bar }]}
          />
          <Text style={tx.etiqueta}>Intereses (lo que cuesta)</Text>
        </View>
      </View>
      <Text style={tx.pie}>{resumen}</Text>
    </View>
  );
}

/** «¿Y si amortizo?», plegado: importe, bajar la cuota o acortar el plazo, y lo que cambia. */
function Simulador({
  detail,
  simular,
}: {
  detail: LoanDetail;
  simular: LoanScreenProps["simular"];
}) {
  const t = useTema();
  const tx = texto(t);
  const [abierto, setAbierto] = useState(false);
  const [importe, setImporte] = useState("");
  const [modo, setModo] = useState<SimulateRequest["mode"]>("REDUCE_TERM");
  const [resultado, setResultado] = useState<SimulateResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const next = detail.rows.find((r) => r.next)?.dueOn;
  const cents = parseCents(importe);
  const mal = importe.trim() !== "" && cents === null;

  useEffect(() => {
    setError(null);
    if (cents === null || cents === 0 || next === undefined) {
      setResultado(null);
      return;
    }
    let vivo = true;
    void simular({ amountCents: cents, on: next, mode: modo }).then(
      (r) => {
        if (!vivo) return;
        if (r.ok) setResultado(r.data);
        else {
          setResultado(null);
          setError(r.error.message);
        }
      },
      (e: unknown) => {
        if (!vivo) return;
        setResultado(null);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      vivo = false;
    };
  }, [cents, next, modo, simular]);

  if (!abierto) {
    return (
      <Cristal>
        <Pildora label="¿Y si amortizo?" icono="trending_down" onPress={() => setAbierto(true)} />
      </Cristal>
    );
  }
  const after = resultado?.after ?? null;
  return (
    <Cristal titulo="¿Y si amortizo?">
      <Text style={tx.etiqueta}>Importe a amortizar (€)</Text>
      <TextInput
        {...campo(t)}
        value={importe}
        onChangeText={setImporte}
        keyboardType="decimal-pad"
        placeholder="5000"
        accessibilityLabel="Importe a amortizar en euros"
        autoCorrect={false}
      />
      <Text style={tx.pie}>Se aplica en la próxima cuota{next ? `, el ${fecha(next)}` : ""}.</Text>
      <View style={styles.modos}>
        <Pildora
          label="Bajar la cuota"
          elegida={modo === "REDUCE_PAYMENT"}
          {...(modo === "REDUCE_PAYMENT" ? { icono: "check" as const } : {})}
          onPress={() => setModo("REDUCE_PAYMENT")}
        />
        <Pildora
          label="Acortar el plazo"
          elegida={modo === "REDUCE_TERM"}
          {...(modo === "REDUCE_TERM" ? { icono: "check" as const } : {})}
          onPress={() => setModo("REDUCE_TERM")}
        />
      </View>
      {mal && <Text style={tx.fuerte}>Escribe un importe, por ejemplo 5000 o 5.000,50.</Text>}
      {error && (
        <Text style={tx.fuerte} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {!mal && (cents === null || cents === 0) && <Text style={tx.sub}>{TEXTS.zeroAmount}</Text>}
      {resultado?.paysOff && <Banda texto={TEXTS.paysOff} />}
      {resultado && !resultado.paysOff && after && (
        <View style={styles.comparacion} testID="simulacion">
          <FilaDato
            nombre="Cuota"
            sub="sin amortizar"
            importe={formatCents(resultado.before.paymentCents)}
          />
          <FilaDato nombre="Cuota" sub="amortizando" importe={formatCents(after.paymentCents)} />
          <FilaDato nombre="Acabas" sub="sin amortizar" importe={fecha(resultado.before.endsOn)} />
          <FilaDato nombre="Acabas" sub="amortizando" importe={fecha(after.endsOn)} />
          <View
            accessible
            accessibilityLabel={spoken(
              `${loanTexts.saved(resultado.savedInterestCents)}, menos intereses`,
            )}
            style={styles.ahorro}
            testID="ahorro"
          >
            <Icono name="trending_down" color={t.c.ink} size={18} />
            <Text style={tx.fuerte}>{loanTexts.saved(resultado.savedInterestCents)}</Text>
          </View>
          {resultado.installmentsSaved > 0 && (
            <Text style={tx.sub}>
              {resultado.installmentsSaved} {resultado.installmentsSaved === 1 ? "cuota" : "cuotas"}{" "}
              menos.
            </Text>
          )}
          {resultado.feeCents > 0 && (
            <Text style={tx.sub}>
              Comisión por amortizar:{" "}
              {resultado.feeIsMax
                ? loanTexts.feeMax(resultado.feeCents)
                : formatEuros(resultado.feeCents)}
              .
            </Text>
          )}
        </View>
      )}
      <Text style={tx.pie}>{TEXTS.onlyCalc}</Text>
    </Cristal>
  );
}

/** El detalle de una cuota, en la hoja. */
function HojaCuota({
  row,
  principal,
  hasInterest,
  onClose,
}: {
  row: LoanRowState;
  principal: number;
  hasInterest: boolean;
  onClose: () => void;
}) {
  const pct = Math.min(
    100,
    Math.max(0, Math.round(((principal - row.pendingCents) * 100) / principal)),
  );
  return (
    <Hoja
      titulo={`Cuota ${row.n}`}
      extra={<Importe>{formatCents(row.paymentCents)}</Importe>}
      onClose={onClose}
    >
      <Linea a="Fecha" b={fecha(row.dueOn)} />
      <Linea a="Capital (baja tu deuda)" b={formatCents(row.principalCents)} />
      {hasInterest && <Linea a="Intereses (lo que cuesta)" b={formatCents(row.interestCents)} />}
      <Linea a="Te queda por pagar" b={formatCents(row.pendingCents)} />
      <Linea a="Estado" b={row.paid ? "Pagada" : row.next ? "Próxima" : "Pendiente"} />
      <BarraPagado pct={pct} />
    </Hoja>
  );
}

/* La hoja va con las tintas del oscuro: los textos leen el tema dentro de ella. */
function Importe({ children }: { children: string }) {
  return <Text style={[texto(useTema()).fuerte, styles.cifra]}>{children}</Text>;
}

function Linea({ a, b }: { a: string; b: string }) {
  const tx = texto(useTema());
  return (
    <View style={styles.linea}>
      <Text style={tx.sub}>{a}</Text>
      <Text style={[tx.cuerpo, styles.cifra]}>{b}</Text>
    </View>
  );
}

function FilaCuota({
  row,
  hasInterest,
  onPress,
}: {
  row: LoanRowState;
  hasInterest: boolean;
  onPress: () => void;
}) {
  const t = useTema();
  const tx = texto(t);
  return (
    <Tocable
      onPress={onPress}
      accessibilityLabel={spoken(rowLabel(row, hasInterest))}
      style={styles.fila}
    >
      <View style={styles.filaArriba}>
        <Text style={[row.next ? tx.fuerte : tx.cuerpo, styles.cifra]}>{fecha(row.dueOn)}</Text>
        <View style={styles.estado}>
          {row.paid && <Icono name="check" color={t.c.ink2} size={16} />}
          {row.next && <View style={[styles.punto, { backgroundColor: t.c.jade }]} />}
          <Text style={tx.sub}>{row.paid ? "Pagado" : row.next ? "Próxima" : ""}</Text>
        </View>
        <Text style={[tx.fuerte, styles.cifra]}>{formatCents(row.paymentCents)}</Text>
      </View>
      <Text style={tx.pie}>
        capital {formatCents(row.principalCents)}
        {hasInterest ? ` · intereses ${formatCents(row.interestCents)}` : ""}
      </Text>
    </Tocable>
  );
}

function Cabeza({
  detail,
  today,
  simular,
  onBack,
  onOpenWorth,
}: {
  detail: LoanDetail;
  today: string;
  simular: LoanScreenProps["simular"];
  onBack: () => void;
  onOpenWorth: () => void;
}) {
  const tx = texto(useTema());
  const debt = myDebt(detail);
  const paidOff = debt !== null && (detail.pendingCents === 0 || detail.closedOn !== null);
  const lastPaid = detail.rows.filter((r) => r.paid).at(-1)?.dueOn ?? null;
  const hasInterest = detail.interestPaidCents + detail.interestLeftCents > 0;
  return (
    <View style={styles.cabeza}>
      <Pildora label="Volver" onPress={onBack} style={styles.izquierda} />
      <View>
        <Text style={tx.pantalla} accessibilityRole="header" numberOfLines={2}>
          {detail.name}
        </Text>
        <Text style={tx.sub}>
          {detail.lender}
          {detail.sharePct < 100 ? ` · ${loanTexts.share(detail.sharePct)}` : ""}
        </Text>
      </View>

      {debt === null ? (
        <Cristal>
          <EstadoCentro icono="inbox">
            <Text style={[tx.sub, styles.centrado]}>
              Aún no me has dicho cuánto queda por pagar. Este préstamo no cuenta en Debo hasta que
              lo pongas.
            </Text>
            <Text style={[tx.pie, styles.centrado]}>El saldo se pone en la web del PC.</Text>
          </EstadoCentro>
        </Cristal>
      ) : (
        <Cristal halo>
          {/* La cifra de la pantalla, en cristal con su halo (013); sin desenfoque fuera de Inicio. */}
          <View
            style={styles.hero}
            accessible
            accessibilityLabel={spoken(
              `${paidOff ? "Lo que debías" : "Lo que debes"} ${formatEuros(debt.cents)}${debt.of && !paidOff ? `, ${debt.of}` : ""}`,
            )}
          >
            <Text style={[tx.boton, { color: tx.sub.color }]}>
              {paidOff ? "Lo que debías" : "Lo que debes"}
            </Text>
            <Cifra cents={debt.cents} />
            <LineaDatos
              tramos={
                paidOff
                  ? [`Pagado el ${fecha(detail.closedOn ?? lastPaid ?? today)}`]
                  : [
                      debt.of ?? "",
                      loanTexts.left(detail.installmentsLeft),
                      detail.endsOn ? loanTexts.ends(detail.endsOn) : "",
                    ].filter(Boolean)
              }
            />
            <BarraPagado pct={paidOff ? 100 : detail.paidPct} />
          </View>
        </Cristal>
      )}

      {paidOff && <Banda icono="check" texto="Este préstamo está pagado: ya no aparece en Debo." />}
      {detail.compensation?.monthPending && (
        <Banda
          icono="schedule"
          texto={loanTexts.otherPending(detail.compensation.name, detail.compensation.monthPending)}
        />
      )}

      <Cristal titulo="Cuota y tipo">
        <FilaDato icono="receipt_long" nombre="Cuota" importe={formatCents(detail.paymentCents)} />
        <FilaDato
          icono="info"
          nombre="Tipo"
          {...(hasInterest ? {} : { sub: `Tipo ${formatRate(detail.rateE6)} sin intereses` })}
          importe={formatRate(detail.rateE6)}
        />
        {hasInterest && (
          <>
            <FilaDato
              icono="check"
              nombre="Intereses pagados"
              importe={formatEuros(detail.interestPaidCents)}
            />
            <FilaDato
              icono="schedule"
              nombre="Intereses por pagar"
              importe={formatEuros(detail.interestLeftCents)}
            />
          </>
        )}
        <Text style={tx.pie}>Cambiar el tipo o ajustar el saldo se hace en la web del PC.</Text>
      </Cristal>

      <Cristal titulo="Vivienda">
        <FilaDato
          icono="account_balance"
          nombre={loanTexts.homeSwitch}
          importe={detail.securesHome ? "Sí" : "No"}
          lineas={2}
        />
        <Text style={tx.pie}>Marcarla o quitarla se hace en la web del PC.</Text>
        {detail.securesHome && <Pildora label={loanTexts.homeLink} onPress={onOpenWorth} />}
      </Cristal>

      {hasInterest && debt !== null && !paidOff && (
        <Cristal titulo="Capital frente a intereses">
          <Grafica detail={detail} />
        </Cristal>
      )}
      {debt !== null && !paidOff && <Simulador detail={detail} simular={simular} />}
      <Text style={tx.tituloHoja}>Cuadro de amortización</Text>
    </View>
  );
}

function Cargando() {
  return (
    <View style={styles.cargandoCont} accessibilityLabel="Cargando el préstamo">
      <Esqueleto alto={28} ancho="60%" />
      <Esqueleto alto={56} ancho="80%" />
      {[3, 4, 5].map((filas) => (
        <Cristal key={filas}>
          {Array.from({ length: filas }, (_, j) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: piezas fijas, sin identidad propia
            <Esqueleto key={j} />
          ))}
        </Cristal>
      ))}
    </View>
  );
}

/**
 * La ficha de un préstamo en el móvil (encargo 006, P6; H9 y H10): lo que debes, lo pagado, cuota y
 * tipo, gráfica de capital frente a intereses, el simulador plegado y el cuadro como lista
 * perezosa. La pantalla entera es la lista (el cuadro de una hipoteca tiene cientos de filas).
 * Alta, cambio de tipo y ajuste de saldo se hacen en la web del PC.
 */
export function LoanScreen({
  cargar,
  simular,
  onBack,
  onOpenWorth,
  now = () => new Date(),
}: LoanScreenProps) {
  const t = useTema();
  const tx = texto(t);
  const [estado, setEstado] = useState<
    { status: "loading" } | { status: "error"; cause: string } | { status: "ok"; d: LoanDetail }
  >({ status: "loading" });
  const [fila, setFila] = useState<LoanRowState | null>(null);
  const vez = useRef(0);
  const pedir = useCallback(() => {
    const esta = ++vez.current;
    setEstado({ status: "loading" });
    void cargar()
      .then((r) =>
        r.ok
          ? { status: "ok" as const, d: r.data }
          : { status: "error" as const, cause: r.error.message },
      )
      .catch((e: unknown) => ({
        status: "error" as const,
        cause: e instanceof Error ? e.message : String(e),
      }))
      .then((s) => {
        if (esta === vez.current) setEstado(s);
      });
  }, [cargar]);
  useEffect(pedir, [pedir]);
  const { fuera, alDesplazar } = useTituloFuera();
  const d = estado.status === "ok" ? estado.d : null;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(now());
  const hasInterest = d !== null && d.interestPaidCents + d.interestLeftCents > 0;

  return (
    <View style={styles.flex}>
      <FlatList
        testID="ficha-prestamo"
        data={d?.rows ?? []}
        keyExtractor={(r) => String(r.n)}
        initialNumToRender={12}
        windowSize={7}
        onScroll={alDesplazar}
        scrollEventThrottle={16}
        contentContainerStyle={styles.lista}
        ListHeaderComponent={
          <>
            {estado.status === "loading" && (
              <>
                <Pildora label="Volver" onPress={onBack} style={styles.izquierda} />
                <Cargando />
              </>
            )}
            {estado.status === "error" && (
              <View style={styles.cabeza}>
                <Pildora label="Volver" onPress={onBack} style={styles.izquierda} />
                <Cristal>
                  <EstadoCentro icono="cloud_off" titulo={TEXTS.errorTitle} alerta>
                    <Text style={[tx.sub, styles.centrado]}>
                      {TEXTS.errorText} ({estado.cause})
                    </Text>
                    <Pildora label={TEXTS.retry} variante="prim" onPress={pedir} />
                  </EstadoCentro>
                </Cristal>
              </View>
            )}
            {d && (
              <Cabeza
                detail={d}
                today={today}
                simular={simular}
                onBack={onBack}
                onOpenWorth={onOpenWorth}
              />
            )}
          </>
        }
        renderItem={({ item }) => (
          <FilaCuota row={item} hasInterest={hasInterest} onPress={() => setFila(item)} />
        )}
      />
      <BarraSuperior titulo={d?.name ?? "Préstamo"} visible={fuera} />
      {fila && d && (
        <HojaCuota
          row={fila}
          principal={d.terms.principalCents}
          hasInterest={hasInterest}
          onClose={() => setFila(null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  lista: { paddingHorizontal: HUECO.pantalla, paddingBottom: BARRA_ALTO + 16, gap: 4 },
  cabeza: { gap: HUECO.entre, paddingBottom: 8 },
  cargandoCont: { gap: HUECO.entre },
  hero: { gap: 6, paddingVertical: 4 },
  izquierda: { alignSelf: "flex-start" },
  centrado: { textAlign: "center", maxWidth: 320 },
  grafica: { gap: 8 },
  columnas: { flexDirection: "row", alignItems: "flex-end", gap: 2, height: ALTO_GRAFICA },
  columna: { flex: 1, justifyContent: "flex-end" },
  leyenda: { flexDirection: "row", gap: 14, flexWrap: "wrap", alignItems: "center" },
  leyendaTramo: { flexDirection: "row", gap: 6, alignItems: "center" },
  lb: { width: 16, height: 8, borderRadius: 2 },
  modos: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  comparacion: { gap: 2 },
  ahorro: { flexDirection: "row", gap: 6, alignItems: "center", paddingVertical: 6 },
  fila: { minHeight: 48, paddingVertical: 8, borderRadius: 12, gap: 2 },
  filaArriba: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  estado: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  punto: { width: 8, height: 8, borderRadius: 4 },
  cifra: { fontVariant: ["tabular-nums"] },
  linea: { flexDirection: "row", justifyContent: "space-between", gap: 12, minHeight: 32 },
});
