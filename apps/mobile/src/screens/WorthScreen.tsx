import {
  compareNet,
  type ExplainTarget,
  type Explanation,
  explainFund,
  explainHave,
  explainNet,
  explainOwe,
  explainOwned,
  formatEuros,
  lastDayOfMonth,
  loanTexts,
  localParts,
  myDebt,
  shiftMonth,
  shortDate,
  spoken,
  subTengo,
  TEXTS,
} from "@finanzas/panel";
import type { LoanSummary, NetWorthItem, NetWorthResponse } from "@finanzas/schema";
import {
  type AccountSummary,
  type AccountsResponse,
  INVESTMENT_ACCOUNT_IDS,
} from "@finanzas/schema/api";
import { type ComponentRef, useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  BARRA_ALTO,
  Banda,
  BarraSuperior,
  Cifra,
  Cristal,
  Esqueleto,
  EstadoCentro,
  FilaDato,
  HUECO,
  LineaDatos,
  Pildora,
  RADIO,
  Texto as Text,
  Tocable,
  texto,
  useTema,
  useTituloFuera,
} from "../cristal";
import { CifraTocable, HojaExplica } from "../explica";
import type { Result } from "../http";
import { useAlTocarSuPestana, useRefresco } from "../refresco";

export interface WorthScreenProps {
  /** Pide el patrimonio al servidor (en la app, `GET /api/net-worth`). */
  cargar: () => Promise<Result<NetWorthResponse>>;
  /** Abre la ficha de un préstamo. */
  onFicha: (id: string) => void;
  /** Las cuentas una a una (`GET /api/accounts`); sin él, «Cuentas» es una sola fila con la suma. */
  cargarCuentas?: () => Promise<Result<AccountsResponse>>;
  /** Abre los movimientos de una cuenta (023). */
  onCuenta?: (id: string) => void;
  /** Abrir ya en la zona «Debo» (la ficha Préstamos del gasto de Inicio, 015). */
  zona?: "debo";
  now?: () => Date;
}

const MINUS = "−";

/** «+215.000 €»: lo que tengo lleva «+» (nunca solo color). */
export const plus = (cents: number) => (cents < 0 ? formatEuros(cents) : `+${formatEuros(cents)}`);
/** «−150.000 €»: lo que debo lleva «−». */
export const minus = (cents: number) =>
  cents === 0 ? formatEuros(0) : `${MINUS}${formatEuros(cents)}`;

/** Barra «Devuelto el 15 %»: lo pagado liso y lo que queda rayado, con su texto y su `content-desc`. */
export function BarraPagado({
  pct,
  frase = loanTexts.paid(pct),
  testID = "barra-pagado",
}: {
  pct: number;
  frase?: string;
  testID?: string;
}) {
  const t = useTema();
  const tx = texto(t);
  return (
    <View style={styles.pagado}>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={spoken(frase)}
        accessibilityValue={{ min: 0, max: 100, now: pct }}
        style={[styles.pista, { backgroundColor: t.c.track }]}
        testID={testID}
      >
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundImage: `repeating-linear-gradient(45deg, ${t.c.bar} 0px, ${t.c.bar} 2px, transparent 2px, transparent 6px)`,
            },
          ]}
        />
        <View style={[styles.relleno, { width: `${pct}%`, backgroundColor: t.c.bar }]} />
      </View>
      <Text style={tx.sub}>{frase}</Text>
    </View>
  );
}

/** Lo que dice la línea de datos bajo el neto: la referencia y la hora de los datos. */
export function worthLine(w: NetWorthResponse): string[] {
  const at = localParts(new Date(w.dataAt));
  return [
    compareNet(w, lastDayOfMonth(shiftMonth(at.date.slice(0, 7), -1))),
    `datos de las ${at.time}`,
  ].filter((x): x is string => x !== null);
}

/** La frase de una tarjeta de préstamo: lo que queda, lo pagado y cuándo acaba (para el lector de pantalla). */
export function loanLabel(l: LoanSummary): string {
  const debt = myDebt(l);
  if (debt === null) {
    return `${l.name}. Aún no me has dicho cuánto queda por pagar. No cuenta en Debo.`;
  }
  return [
    l.name,
    `debes ${formatEuros(debt.cents)}`,
    debt.of,
    loanTexts.paid(l.paidPct),
    loanTexts.left(l.installmentsLeft),
    l.endsOn ? loanTexts.ends(l.endsOn) : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function TarjetaPrestamo({ loan, onPress }: { loan: LoanSummary; onPress: () => void }) {
  const t = useTema();
  const tx = texto(t);
  const debt = myDebt(loan);
  return (
    <Tocable
      onPress={onPress}
      accessibilityLabel={spoken(loanLabel(loan))}
      style={[styles.prestamo, { backgroundColor: t.c.chip }]}
    >
      <Text style={tx.fuerte} numberOfLines={1}>
        {loan.name}
      </Text>
      <Text style={tx.sub} numberOfLines={1}>
        {loan.lender}
        {loan.sharePct < 100 ? ` · ${loanTexts.share(loan.sharePct)}` : ""}
      </Text>
      {debt === null ? (
        <Text style={tx.sub}>
          Aún no me has dicho cuánto queda por pagar. Este préstamo no cuenta en Debo.
        </Text>
      ) : (
        <>
          <Text style={tx.pantalla}>{minus(debt.cents)}</Text>
          {debt.of && <Text style={tx.sub}>{debt.of}</Text>}
          <BarraPagado pct={loan.paidPct} />
          <Text style={tx.sub}>
            {loanTexts.left(loan.installmentsLeft)}
            {loan.endsOn ? ` · ${loanTexts.ends(loan.endsOn)}` : ""}
          </Text>
        </>
      )}
    </Tocable>
  );
}

/** Lo que dice el lector de pantalla de la vivienda con su hipoteca: valor, lo que queda y lo que ya es tuyo. */
export function homeLabel(item: NetWorthItem): string {
  if (item.ownedMissing !== null) return loanTexts.homeMissing[item.ownedMissing];
  return [
    `${loanTexts.homeLeft} ${formatEuros(item.linkedPendingCents ?? 0)}`,
    `${loanTexts.homeOwned} ${formatEuros(item.ownedCents ?? 0)}`,
    loanTexts.owned(item.ownedPct ?? 0),
  ].join(", ");
}

/** La hipoteca de la vivienda (P9): solo lectura; vincularla se hace en la web del PC. */
function VidaVivienda({
  item,
  loans,
  onFicha,
  onExplica,
}: {
  item: NetWorthItem;
  loans: readonly LoanSummary[];
  onFicha: (id: string) => void;
  onExplica: (e: Explanation) => void;
}) {
  const tx = texto(useTema());
  const suyo = explainOwned(item);
  if (item.ownedMissing === "LOAN" && loans.length === 0) return null;
  const named = loans.filter((l) => item.loanIds.includes(l.id));
  return (
    <View style={styles.vivienda} testID="vivienda-suya">
      {item.ownedMissing !== null ? (
        <Text style={tx.sub}>{loanTexts.homeMissing[item.ownedMissing]}</Text>
      ) : (
        <>
          <FilaDato
            icono="receipt_long"
            nombre={loanTexts.homeLeft}
            importe={minus(item.linkedPendingCents ?? 0)}
            lineas={2}
          />
          <FilaDato
            icono="check"
            nombre={loanTexts.homeOwned}
            importe={plus(item.ownedCents ?? 0)}
            {...(suyo ? { onPress: () => onExplica(suyo) } : {})}
          />
          <BarraPagado
            pct={item.ownedPct ?? 0}
            frase={loanTexts.owned(item.ownedPct ?? 0)}
            testID="barra-vivienda"
          />
        </>
      )}
      {named.map((l) => (
        <Pildora
          key={l.id}
          label={`${loanTexts.loanLink}: ${l.name}`}
          onPress={() => onFicha(l.id)}
        />
      ))}
    </View>
  );
}

function FilaTengo({
  item,
  loans,
  onFicha,
  onExplica = () => undefined,
}: {
  item: NetWorthItem;
  loans: readonly LoanSummary[];
  onFicha: (id: string) => void;
  onExplica?: (e: Explanation) => void;
}) {
  const sub = subTengo(item);
  const { fund } = item;
  const fila = (
    <FilaDato
      icono={item.kind === "FUND" ? "monitoring" : "account_balance"}
      nombre={item.name}
      sub={sub}
      lineasSub={item.estimatedQuarter || item.fund || (item.sharePct ?? 100) < 100 ? 3 : 1}
      {...(item.valueCents === null ? {} : { importe: plus(item.valueCents) })}
      {...(fund ? { onPress: () => onExplica(explainFund(fund)) } : {})}
    />
  );
  if (item.kind !== "HOME") return fila;
  return (
    <>
      {fila}
      <VidaVivienda item={item} loans={loans} onFicha={onFicha} onExplica={onExplica} />
    </>
  );
}

/** «−95 €» o «+14.724 €»: el signo va escrito, nunca solo el color. */
const signed = (cents: number) => (cents < 0 ? minus(-cents) : plus(cents));

/** El texto pequeño de una cuenta: banco, último movimiento y, si hay, las aportaciones previstas. */
export function accountSub(a: AccountSummary): string {
  return [
    a.institution,
    a.setup?.pending ? TEXTS.pendingAccount : null,
    a.lastMovementDate
      ? `último movimiento ${shortDate(a.lastMovementDate)}`
      : a.imported
        ? null
        : "sin importar",
    a.projection
      ? `hoy ${signed(a.balanceCents)}; esto tras ${
          a.projection.plannedCount === 1
            ? "1 aportación prevista"
            : `${a.projection.plannedCount} aportaciones previstas`
        }`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** «Cuentas» (013): una fila por cuenta (sin el fondo, que va en Inversiones), con lo que suma el patrimonio. */
function ZonaCuentas({
  w,
  cuentas,
  onFicha,
  onCuenta,
}: {
  w: NetWorthResponse;
  cuentas: readonly AccountSummary[] | null;
  onFicha: (id: string) => void;
  onCuenta: ((id: string) => void) | undefined;
}) {
  const item = w.assets.find((a) => a.kind === "ACCOUNTS");
  // Por id, como /api/net-worth: los PIAS sin valor o el fondo sin precio no traen `marketValueCents`.
  const filas = cuentas?.filter((a) => !INVESTMENT_ACCOUNT_IDS.includes(a.id)) ?? null;
  const total = item?.valueCents;
  return (
    <Cristal titulo={total == null ? "Cuentas" : `Cuentas  ${plus(total)}`}>
      {filas === null
        ? item && <FilaTengo item={item} loans={[]} onFicha={onFicha} />
        : filas.map((a) => (
            <FilaDato
              key={a.id}
              icono="account_balance"
              nombre={a.name}
              sub={accountSub(a)}
              lineasSub={2}
              importe={a.setup?.pending ? "" : signed(a.projection?.cents ?? a.balanceCents)}
              {...(onCuenta ? { onPress: () => onCuenta(a.id) } : {})}
            />
          ))}
    </Cristal>
  );
}

/** «Inversiones» (o «Inversiones y vivienda»): el fondo, los PIAS y la vivienda. */
function ZonaInversiones({
  w,
  onFicha,
  onExplica,
}: {
  w: NetWorthResponse;
  onFicha: (id: string) => void;
  onExplica: (e: Explanation) => void;
}) {
  const tx = texto(useTema());
  const inversiones = w.assets.filter((a) => a.kind !== "ACCOUNTS");
  if (inversiones.length === 0) return null;
  const titulo = inversiones.some((a) => a.kind === "HOME")
    ? "Inversiones y vivienda"
    : "Inversiones";
  const total = inversiones.reduce((n, a) => n + (a.valueCents ?? 0), 0);
  return (
    <Cristal titulo={`${titulo}  ${plus(total)}`}>
      {inversiones.map((a) => (
        <FilaTengo
          key={a.id}
          item={a}
          loans={[...w.loans, ...w.paidOff]}
          onFicha={onFicha}
          onExplica={onExplica}
        />
      ))}
      {inversiones.some((a) => a.valueCents === null) && (
        <Text style={tx.pie}>
          Los valores de la vivienda y de los PIAS se ponen en la web del PC.
        </Text>
      )}
    </Cristal>
  );
}

function Cargando() {
  return (
    <View style={styles.cargando} accessibilityLabel="Cargando Patrimonio">
      <Esqueleto alto={28} ancho="50%" />
      <Esqueleto alto={56} ancho="80%" />
      {[3, 4].map((filas) => (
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
 * Patrimonio en el móvil (encargo 006, P6; H13; 013): el neto con su referencia y tres zonas:
 * «Cuentas» (una fila por cuenta), «Inversiones» y «Debo» (una tarjeta por préstamo, abre su ficha). Dar de alta un préstamo o poner un valor se hace
 * en la web del PC. Lo que no tiene dato dice que falta, nunca pone 0 €.
 */
export function WorthScreen({
  cargar,
  onFicha,
  cargarCuentas,
  onCuenta,
  zona,
  now: _now,
}: WorthScreenProps) {
  const t = useTema();
  const tx = texto(t);
  const [estado, setEstado] = useState<
    | { status: "loading" }
    | { status: "error"; cause: string }
    | { status: "ok"; w: NetWorthResponse }
  >({ status: "loading" });
  const vez = useRef(0);
  // Con cifras delante no se vacía: ni al pedirlas otra vez ni si esa vez falla (023).
  const pedir = useCallback((): Promise<void> => {
    const esta = ++vez.current;
    setEstado((antes) => (antes.status === "ok" ? antes : { status: "loading" }));
    return cargar()
      .then((r) =>
        r.ok
          ? { status: "ok" as const, w: r.data }
          : { status: "error" as const, cause: r.error.message },
      )
      .catch((e: unknown) => ({
        status: "error" as const,
        cause: e instanceof Error ? e.message : String(e),
      }))
      .then((s) => {
        if (esta !== vez.current) return;
        setEstado((antes) => (s.status === "error" && antes.status === "ok" ? antes : s));
      });
  }, [cargar]);
  const [cuentas, setCuentas] = useState<readonly AccountSummary[] | null>(null);
  const pedirCuentas = useCallback(async () => {
    const r = await cargarCuentas?.().catch(() => null);
    if (r?.ok) setCuentas(r.data.accounts);
  }, [cargarCuentas]);
  useEffect(() => {
    void pedir();
  }, [pedir]);
  useEffect(() => {
    void pedirCuentas();
  }, [pedirCuentas]);
  const refresco = useRefresco(() => Promise.all([pedir(), pedirCuentas()]));
  const { fuera, alDesplazar } = useTituloFuera();
  /** La hoja «de dónde sale» de la cifra que se ha tocado (022). */
  const [explica, setExplica] = useState<Explanation | null>(null);
  const alIrDeParte = (t: ExplainTarget): (() => void) | null => {
    const con = (hacer: () => void) => () => {
      setExplica(null);
      hacer();
    };
    if (t.kind === "loan") return con(() => onFicha(t.id));
    if (t.kind === "account" && onCuenta) return con(() => onCuenta(t.id));
    return null;
  };
  const w = estado.status === "ok" ? estado.w : null;
  // 015: con `zona="debo"`, se baja hasta «Debo» cada vez que se coloca (las cuentas pueden llegar
  // después y empujarla hacia abajo), hasta que la persona arrastra la lista ella misma.
  const lista = useRef<ComponentRef<typeof ScrollView>>(null);
  const movida = useRef(false);
  useAlTocarSuPestana(() => {
    movida.current = true;
    setExplica(null);
    lista.current?.scrollTo({ y: 0 });
  });
  const alColocarDebo = (y: number) => {
    if (zona !== "debo" || movida.current) return;
    lista.current?.scrollTo({ y: Math.max(0, y - 8), animated: false });
  };
  const sinDeudas = w !== null && w.loans.length === 0 && w.paidOff.length === 0;

  return (
    <View style={styles.flex}>
      <ScrollView
        ref={lista}
        refreshControl={refresco}
        contentContainerStyle={styles.lista}
        testID="patrimonio"
        onScroll={alDesplazar}
        onScrollBeginDrag={() => {
          movida.current = true;
        }}
        scrollEventThrottle={16}
      >
        <Text style={tx.pantalla} accessibilityRole="header">
          Patrimonio
        </Text>
        {estado.status === "loading" && <Cargando />}
        {estado.status === "error" && (
          <Cristal>
            <EstadoCentro icono="cloud_off" titulo={TEXTS.errorTitle} alerta>
              <Text style={[tx.sub, styles.centrado]}>
                {TEXTS.errorText} ({estado.cause})
              </Text>
              <Pildora label={TEXTS.retry} variante="prim" onPress={() => void pedir()} />
            </EstadoCentro>
          </Cristal>
        )}
        {w && (
          <>
            <Cristal halo>
              {/* La cifra de la pantalla, en cristal con su halo (013); sin desenfoque fuera de Inicio. */}
              <CifraTocable
                titulo={<Text style={[tx.boton, { color: tx.sub.color }]}>{TEXTS.worthTitle}</Text>}
                etiqueta={spoken(
                  `${TEXTS.worthTitle} ${formatEuros(w.netCents)}. ${worthLine(w).join(". ")}`,
                )}
                onPress={() => setExplica(explainNet(w, localParts(new Date(w.dataAt)).date))}
                style={styles.hero}
              >
                <Cifra cents={w.netCents} />
                <LineaDatos tramos={worthLine(w)} />
              </CifraTocable>
              {/* La palabra ya dice si suma o resta: sin otro signo (022). */}
              <View style={styles.lados}>
                {(
                  [
                    [TEXTS.have, w.assetsCents, explainHave],
                    [TEXTS.owe, w.debtsCents, explainOwe],
                  ] as const
                ).map(([palabra, cents, de]) => (
                  <CifraTocable
                    key={palabra}
                    titulo={
                      <Text style={tx.fuerte}>
                        {palabra} {formatEuros(cents)}
                      </Text>
                    }
                    etiqueta={spoken(`${palabra} ${formatEuros(cents)}`)}
                    onPress={() => setExplica(de(w))}
                    style={styles.lado}
                  />
                ))}
              </View>
            </Cristal>

            <ZonaCuentas w={w} cuentas={cuentas} onFicha={onFicha} onCuenta={onCuenta} />
            <ZonaInversiones w={w} onFicha={onFicha} onExplica={setExplica} />
            <View testID="zona-debo" onLayout={(e) => alColocarDebo(e.nativeEvent.layout.y)}>
              <Cristal titulo={`${TEXTS.owe}  ${minus(w.debtsCents)}`}>
                {w.missingPending.length > 0 && (
                  <Banda
                    texto={`${w.missingPending.join(", ")} ${w.missingPending.length === 1 ? "no cuenta" : "no cuentan"} en Debo: aún no me has dicho cuánto queda por pagar.`}
                  />
                )}
                {sinDeudas ? (
                  <EstadoCentro icono="inbox">
                    <Text style={[tx.sub, styles.centrado]}>{TEXTS.noDebts}</Text>
                    <Text style={[tx.pie, styles.centrado]}>
                      Los préstamos se dan de alta en la web del PC.
                    </Text>
                  </EstadoCentro>
                ) : (
                  <View style={styles.prestamos}>
                    {w.loans.map((l) => (
                      <TarjetaPrestamo key={l.id} loan={l} onPress={() => onFicha(l.id)} />
                    ))}
                    {w.paidOff.length > 0 && (
                      <Text style={tx.sub}>
                        {w.paidOff.length === 1
                          ? "1 préstamo pagado"
                          : `${w.paidOff.length} préstamos pagados`}
                      </Text>
                    )}
                    {w.paidOff.map((l) => (
                      <FilaDato
                        key={l.id}
                        icono="check"
                        nombre={`${l.name} · pagado`}
                        onPress={() => onFicha(l.id)}
                      />
                    ))}
                    <Text style={tx.pie}>Los préstamos se dan de alta en la web del PC.</Text>
                  </View>
                )}
              </Cristal>
            </View>
          </>
        )}
      </ScrollView>
      <BarraSuperior titulo="Patrimonio" visible={fuera} />
      {explica && <HojaExplica e={explica} onIr={alIrDeParte} onClose={() => setExplica(null)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  lista: {
    paddingHorizontal: HUECO.pantalla,
    paddingBottom: BARRA_ALTO + 16,
    gap: HUECO.entre,
  },
  hero: { gap: 6, paddingVertical: 4 },
  lados: { flexDirection: "row", flexWrap: "wrap", columnGap: 20 },
  lado: { minHeight: 44, justifyContent: "center" },
  cargando: { gap: HUECO.entre },
  centrado: { textAlign: "center", maxWidth: 320 },
  prestamos: { gap: 12 },
  prestamo: { borderRadius: RADIO.tarjeta, padding: 16, gap: 8, minHeight: 48 },
  pagado: { gap: 6 },
  vivienda: { gap: 8, paddingLeft: 44 },
  pista: { height: 8, borderRadius: 4, overflow: "hidden" },
  relleno: { position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: 4 },
});
