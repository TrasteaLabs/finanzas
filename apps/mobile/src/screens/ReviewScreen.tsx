import {
  DECIDE_TITLE,
  decideCount,
  ENTRY_TEXTS,
  formatCents,
  maskText,
  REVIEW_TEXTS,
  SHARE_LABEL,
  shortDate,
} from "@finanzas/panel";
import type {
  EntrySummary,
  ReimbursementCandidatesResponse,
  ReviewMatch,
  ReviewNotification,
  TransferProposal,
  UncategorizedGroup,
} from "@finanzas/schema/api";
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { FlatList, Platform, ScrollView, StyleSheet, View } from "react-native";
import {
  Aviso,
  BARRA_ALTO,
  Banda,
  BarraSuperior,
  Cristal,
  Esqueleto,
  EstadoCentro,
  FilaDato,
  Hoja,
  HUECO,
  Pildora,
  Texto as Text,
  texto,
  useTema,
  useTituloFuera,
} from "../cristal";
import { useRefresco } from "../refresco";
import { monthOptions, type ReviewController } from "../review/controller";
import { type FilaRevision, filasDeRevision } from "../review/filas";
import { useReview } from "../review/useReview";
import { SelectorCategoria } from "./SelectorCategoria";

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

/** «2026-10» → «octubre de 2026». */
function monthLabel(month: string): string {
  const [year, number] = month.split("-");
  return `${MONTHS[Number(number) - 1] ?? month} de ${year}`;
}

/** «2026-10-03» → «3/10/2026». */
function dateLabel(date: string): string {
  const [year, month, day] = date.split("-");
  return `${Number(day)}/${Number(month)}/${year}`;
}

/** Casi todo lo de la cola escribe (019): sin servidor se apaga, salvo lo que se marca `lee`. */
function Btn(props: {
  label: string;
  onPress: () => void;
  disabled: boolean;
  primary?: boolean;
  lee?: boolean;
}) {
  return (
    <Pildora
      variante={props.primary ? "prim" : "sec"}
      disabled={props.disabled}
      escribe={!props.lee}
      onPress={props.onPress}
      label={props.label}
    />
  );
}

function EntryLine({ entry }: { entry: EntrySummary }) {
  return (
    <FilaDato
      nombre={entry.description}
      sub={dateLabel(entry.effectiveDate)}
      movimiento={entry.amountCents}
      lineas={2}
    />
  );
}

/** El signo de un grupo de la cola: de gasto si alguno sale (como `signOf` de la web). */
const signoDe = (group: UncategorizedGroup) =>
  group.entries.some((e) => e.amountCents < 0) ? -1 : 1;

/**
 * La decisión de un grupo, en su hoja (024): qué movimientos son, las otras dos respuestas y el
 * selector de siempre (020), con las que valen para el grupo.
 */
function CategorySheet(props: {
  title: string;
  group: UncategorizedGroup;
  categories: Parameters<typeof SelectorCategoria>[0]["categorias"];
  busy: boolean;
  onPick: (categoryId: string) => void;
  onLeave: () => void;
  onRefund: () => void;
  onClose: () => void;
}) {
  return (
    <Hoja titulo={props.title} onClose={props.onClose} desplazable={false}>
      <DelGrupo group={props.group} />
      <View style={styles.actions}>
        <Pildora
          mini
          escribe
          label="Dejar sin categoría"
          disabled={props.busy}
          onPress={props.onLeave}
        />
        {props.group.entries.some((e) => e.amountCents > 0) && (
          <Pildora
            mini
            label={ENTRY_TEXTS.findRefund}
            disabled={props.busy}
            onPress={props.onRefund}
          />
        )}
      </View>
      <SelectorCategoria
        categorias={props.categories}
        amountCents={signoDe(props.group)}
        elegida={null}
        onPick={props.onPick}
      />
    </Hoja>
  );
}

/** Dentro de la hoja: `useTema()` aquí da las tintas de la hoja. */
function DelGrupo({ group }: { group: UncategorizedGroup }) {
  const tx = texto(useTema());
  const muestra = group.entries
    .slice(0, 3)
    .map((e) => `${shortDate(e.effectiveDate)}, ${formatCents(e.amountCents)}`);
  const resto = group.entries.length - muestra.length;
  return (
    <Text style={tx.sub}>{`${muestra.join(" · ")}${resto > 0 ? ` y ${resto} más` : ""}`}</Text>
  );
}

/**
 * «Es la devolución de un gasto» desde la cola (020, como la web): se elige el ingreso si el grupo
 * tiene varios y se ata a su gasto. Hecho, toma la categoría del gasto y sale de la cola.
 */
function DevolucionSheet(props: {
  group: UncategorizedGroup;
  controller: ReviewController;
  onClose: () => void;
}) {
  return (
    <Hoja titulo={ENTRY_TEXTS.findRefund} onClose={props.onClose}>
      <Devolucion {...props} />
    </Hoja>
  );
}

/** Dentro de la hoja: `useTema()` aquí da las tintas de la hoja. */
function Devolucion({
  group,
  controller,
  onClose,
}: {
  group: UncategorizedGroup;
  controller: ReviewController;
  onClose: () => void;
}) {
  const tx = texto(useTema());
  const ingresos = group.entries.filter((e) => e.amountCents > 0);
  const [elegido, setElegido] = useState<EntrySummary | null>(
    ingresos.length === 1 ? (ingresos[0] ?? null) : null,
  );
  const [candidatos, setCandidatos] = useState<ReimbursementCandidatesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!elegido) return;
    let viva = true;
    setCandidatos(null);
    setError(null);
    void controller.refundCandidates(elegido.id).then((r) => {
      if (!viva) return;
      if (r.ok) setCandidatos(r.data);
      else setError(r.error.message);
    });
    return () => {
      viva = false;
    };
  }, [controller, elegido]);
  if (!elegido) {
    return (
      <View style={styles.hoja}>
        <Text style={tx.sub}>¿Cuál de estos ingresos?</Text>
        {ingresos.map((e) => (
          <FilaDato
            key={e.id}
            nombre={maskText(e.description)}
            sub={dateLabel(e.effectiveDate)}
            movimiento={e.amountCents}
            lineas={2}
            onPress={() => setElegido(e)}
          />
        ))}
      </View>
    );
  }
  return (
    <View style={styles.hoja}>
      <EntryLine entry={elegido} />
      <Text style={tx.pie}>{ENTRY_TEXTS.findRefundNote}</Text>
      {error && (
        <Text style={tx.sub} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {!candidatos && !error && <Esqueleto alto={48} />}
      {candidatos?.candidates.length === 0 && (
        <Text style={tx.sub}>{ENTRY_TEXTS.noCandidates}</Text>
      )}
      {candidatos?.candidates.map((c) => (
        <View key={c.entry.id} style={styles.candidato}>
          <View style={styles.flex}>
            <Text style={tx.cuerpo}>{maskText(c.entry.description)}</Text>
            <Text style={tx.pie}>
              {`${shortDate(c.entry.effectiveDate)} · ${formatCents(c.entry.amountCents)}${c.share ? ` · es ${SHARE_LABEL[c.share]}` : ""}`}
            </Text>
          </View>
          <Pildora
            mini
            escribe
            label={ENTRY_TEXTS.link}
            accessibilityLabel={`Atar a ${maskText(c.entry.description)}, ${formatCents(c.entry.amountCents)}`}
            onPress={() => {
              onClose();
              void controller.linkRefund(elegido.id, c.entry.id, maskText(c.entry.description));
            }}
          />
        </View>
      ))}
      <Btn label="Cancelar" lee onPress={onClose} disabled={false} />
    </View>
  );
}

function MonthBar(props: {
  months: Parameters<typeof monthOptions>[0];
  total: number;
  selected: string;
  disabled: boolean;
  onSelect: (month: string) => void;
}) {
  const options = monthOptions(props.months, props.selected);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.monthBar}
      contentContainerStyle={styles.monthBarContent}
    >
      {[
        { month: "", label: `Todos (${props.total})` },
        ...options.map((m) => ({
          month: m.month,
          label: `${monthLabel(m.month)} (${m.count})`,
        })),
      ].map((option) => (
        <Pildora
          key={option.month || "todos"}
          mini
          disabled={props.disabled}
          elegida={props.selected === option.month}
          onPress={() => props.onSelect(option.month)}
          label={option.label}
        />
      ))}
    </ScrollView>
  );
}

/**
 * «Por decidir» (023): lo que era la pestaña Revisión. Se abre desde Movimientos; `onPendientes`
 * dice cuántas cosas quedan tras cada acción, para que el número del menú baje en el acto.
 */
export function ReviewScreen({
  onBack,
  onPendientes,
}: {
  onBack?: () => void;
  onPendientes?: (n: number) => void;
} = {}) {
  const { controller, state } = useReview();
  const quedan = state.review ? decideCount(state.review) : null;
  useEffect(() => {
    if (quedan !== null) onPendientes?.(quedan);
  }, [quedan, onPendientes]);
  const refresco = useRefresco(() => controller?.reload() ?? Promise.resolve());
  const [picking, setPicking] = useState<UncategorizedGroup | null>(null);
  const [devolviendo, setDevolviendo] = useState<UncategorizedGroup | null>(null);
  const t = useTema();
  const tx = texto(t);
  const { fuera, alDesplazar } = useTituloFuera();

  if (!controller || state.phase === "LOADING") {
    return (
      <View style={styles.content} accessibilityLabel="Cargando la cola">
        <Titulo onBack={onBack} />
        {[0, 1, 2].map((i) => (
          <Cristal key={i}>
            <Esqueleto alto={18} ancho="55%" />
            <Esqueleto alto={14} />
            <Esqueleto alto={14} ancho="80%" />
          </Cristal>
        ))}
      </View>
    );
  }

  if (state.phase !== "READY" || !state.review) {
    const help =
      state.phase === "OFFLINE"
        ? "Sin conexión no se puede decidir nada: lo pendiente vive en el servidor."
        : null;
    return (
      <EstadoCentro
        icono={state.phase === "OFFLINE" ? "cloud_off" : "error"}
        titulo={state.error ?? "No se pudo cargar la cola."}
        {...(help ? { frase: help } : {})}
        alerta
      >
        <Btn label="Reintentar" lee onPress={() => void controller.load()} disabled={state.busy} />
        {onBack && <Btn label={VOLVER} lee onPress={onBack} disabled={false} />}
      </EstadoCentro>
    );
  }

  const { review } = state;
  // Los avisos del fondo (encargo 003) se resuelven en el PC: aquí solo se cuenta cuántos hay.
  const fundCount = review.fund?.length ?? 0;
  // Lo mismo con los avisos de préstamos (encargo 006): se resuelven en el PC.
  const loanCount = review.loans?.length ?? 0;
  // Y con lo que propone el asistente (023): se acepta o se descarta en el PC.
  const assistantCount = review.assistant ?? 0;
  const enElPc = fundCount + loanCount + assistantCount > 0;
  const empty =
    !enElPc &&
    review.uncategorized.length === 0 &&
    review.pending.length === 0 &&
    review.transfers.length === 0 &&
    review.matches.length === 0 &&
    review.notifications.length === 0;

  const cabecera = (
    <View style={styles.cabecera}>
      <View style={styles.cabeza}>
        <Titulo onBack={onBack} />
      </View>
      <MonthBar
        months={review.months}
        total={decideCount(review)}
        selected={state.month}
        disabled={state.busy}
        onSelect={(month) => void controller.setMonth(month)}
      />
      {state.message && state.undo === null && (
        <Text style={[tx.fuerte, { color: t.c.jade }]} accessibilityLiveRegion="polite">
          {state.message}
        </Text>
      )}
      {state.error && <Banda tipo="aviso" icono="error" texto={state.error} />}
      {loanCount > 0 && (
        <Banda
          texto={
            loanCount === 1
              ? "1 aviso de préstamos: resuélvelo en el PC"
              : `${loanCount} avisos de préstamos: resuélvelos en el PC`
          }
        />
      )}
      {fundCount > 0 && (
        <Banda
          texto={
            fundCount === 1
              ? "1 aviso del fondo: resuélvelo en el PC"
              : `${fundCount} avisos del fondo: resuélvelos en el PC`
          }
        />
      )}
      {assistantCount > 0 && (
        <Banda
          texto={
            assistantCount === 1
              ? "1 propuesta del asistente: resuélvela en el PC"
              : `${assistantCount} propuestas del asistente: resuélvelas en el PC`
          }
        />
      )}
    </View>
  );

  return (
    <View style={styles.flex}>
      <FlatList
        data={filasDeRevision(review)}
        keyExtractor={(fila) => fila.clave}
        renderItem={({ item, index }) => (
          <View
            style={
              index === 0 || item.tipo === "seccion" ? styles.entreSecciones : styles.entreFilas
            }
          >
            <Fila fila={item} busy={state.busy} controller={controller} onElegir={setPicking} />
          </View>
        )}
        ListHeaderComponent={cabecera}
        ListEmptyComponent={
          empty ? (
            <View style={styles.entreSecciones}>
              <EstadoCentro
                icono="fact_check"
                frase={
                  state.month
                    ? `No queda nada por decidir en ${monthLabel(state.month)}.`
                    : "Lo tienes todo al día. Cuando haya algo que decidir, lo verás aquí."
                }
              />
            </View>
          ) : undefined
        }
        refreshControl={refresco}
        contentContainerStyle={styles.contenidoLista}
        onScroll={alDesplazar}
        scrollEventThrottle={16}
        initialNumToRender={6}
        windowSize={5}
        removeClippedSubviews={Platform.OS === "android"}
      />
      <BarraSuperior titulo={DECIDE_TITLE} visible={fuera} />
      {/* Lo que se puede deshacer flota sobre la lista: arriba no se vería al elegir abajo (023). */}
      {state.message && state.undo !== null && (
        <Aviso
          texto={state.message}
          onClose={controller.closeMessage}
          accion={{ label: REVIEW_TEXTS.undo, onPress: () => void controller.undo() }}
        />
      )}

      {picking && (
        <CategorySheet
          title={maskText(picking.merchant || picking.entries[0]?.description || "Sin nombre")}
          group={picking}
          categories={state.categories}
          busy={state.busy}
          onClose={() => setPicking(null)}
          onLeave={() => {
            setPicking(null);
            void controller.leaveUncategorized(picking);
          }}
          onRefund={() => {
            setPicking(null);
            setDevolviendo(picking);
          }}
          onPick={(categoryId) => {
            const group = picking;
            setPicking(null);
            // «Apuntar» = toque háptico de éxito (diseno.md, «Movimiento»).
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
              () => undefined,
            );
            void controller.correct(group, categoryId);
          }}
        />
      )}
      {devolviendo && (
        <DevolucionSheet
          group={devolviendo}
          controller={controller}
          onClose={() => setDevolviendo(null)}
        />
      )}
    </View>
  );
}

/** Una fila de la lista: la cabecera de una sección o la tarjeta de una pieza de la cola. */
function Fila(props: {
  fila: FilaRevision;
  busy: boolean;
  controller: ReviewController;
  onElegir: (group: UncategorizedGroup) => void;
}) {
  const { fila, busy, controller } = props;
  const tx = texto(useTema());
  switch (fila.tipo) {
    case "seccion":
      return (
        <Text style={tx.titulo} accessibilityRole="header">
          {fila.titulo}
        </Text>
      );
    case "match":
      return <MatchCard match={fila.match} busy={busy} controller={controller} />;
    case "transferencia":
      return <TransferCard transfer={fila.transfer} busy={busy} controller={controller} />;
    case "exactas":
      return (
        <Cristal>
          <View style={styles.actions}>
            <Btn
              label={REVIEW_TEXTS.confirmExact(fila.n)}
              primary
              disabled={busy}
              onPress={() => void controller.confirmExactTransfers()}
            />
          </View>
          <Text style={tx.pie}>{REVIEW_TEXTS.exactNote}</Text>
        </Cristal>
      );
    case "notificacion":
      return (
        <NotificationCard notification={fila.notification} busy={busy} controller={controller} />
      );
    case "grupo": {
      const group = fila.grupo;
      const n = `${group.count} ${group.count === 1 ? "movimiento" : "movimientos"}`;
      const ultimo = group.entries[0]?.effectiveDate;
      return (
        <FilaDato
          nombre={maskText(group.merchant || group.entries[0]?.description || "Sin nombre")}
          sub={ultimo ? `${n} · ${shortDate(ultimo)}` : n}
          importe={formatCents(group.totalCents)}
          lineas={2}
          // Con otra decisión guardándose, lo que se eligiera aquí se perdería.
          {...(busy ? {} : { onPress: () => props.onElegir(group) })}
        />
      );
    }
    case "pendiente": {
      const entry = fila.entry;
      return (
        <Cristal>
          <EntryLine entry={entry} />
          {entry.explanation && <Text style={tx.sub}>{maskText(entry.explanation)}</Text>}
          <View style={styles.actions}>
            {entry.origin !== "NOTIFICATION" && (
              <Btn
                label="Confirmar"
                primary
                disabled={busy}
                onPress={() => void controller.confirmEntry(entry.id)}
              />
            )}
            <Btn
              label="Descartar"
              disabled={busy}
              onPress={() => void controller.ignoreEntry(entry.id)}
            />
          </View>
        </Cristal>
      );
    }
  }
}

const VOLVER = "Volver a Movimientos";

function Titulo({ onBack }: { onBack?: (() => void) | undefined }) {
  const tx = texto(useTema());
  return (
    <>
      {onBack && <Pildora label={VOLVER} onPress={onBack} style={styles.volver} />}
      <Text style={tx.pantalla} accessibilityRole="header">
        {DECIDE_TITLE}
      </Text>
    </>
  );
}

function MatchCard(props: { match: ReviewMatch; busy: boolean; controller: ReviewController }) {
  const { match, busy, controller } = props;
  const tx = texto(useTema());
  return (
    <Cristal>
      <Text style={tx.sub}>Del móvil</Text>
      <EntryLine entry={match.draft} />
      <Text style={tx.sub}>Del banco</Text>
      <EntryLine entry={match.bank} />
      <Text style={tx.sub}>{maskText(match.explanation)}</Text>
      <View style={styles.actions}>
        <Btn
          label="Es el mismo"
          primary
          disabled={busy}
          onPress={() => void controller.confirmMatch(match.id)}
        />
        <Btn
          label="No es el mismo"
          disabled={busy}
          onPress={() => void controller.rejectMatch(match.id)}
        />
      </View>
    </Cristal>
  );
}

function TransferCard(props: {
  transfer: TransferProposal;
  busy: boolean;
  controller: ReviewController;
}) {
  const { transfer, busy, controller } = props;
  const tx = texto(useTema());
  return (
    <Cristal>
      <Text style={tx.titulo}>{formatCents(transfer.amountCents)}</Text>
      <Text style={tx.sub}>Sale</Text>
      <EntryLine entry={transfer.outgoing} />
      <Text style={tx.sub}>Entra</Text>
      <EntryLine entry={transfer.incoming} />
      <View style={styles.actions}>
        <Btn
          label="Es una transferencia"
          primary
          disabled={busy}
          onPress={() => void controller.confirmTransfer(transfer.id)}
        />
        <Btn
          label="No lo es"
          disabled={busy}
          onPress={() => void controller.rejectTransfer(transfer.id)}
        />
      </View>
    </Cristal>
  );
}

const REASONS: Record<ReviewNotification["reason"], string> = {
  UNKNOWN_FORMAT: "Formato que aún no conozco",
  NO_ACCOUNT: "No sé de qué cuenta es",
};

function NotificationCard(props: {
  notification: ReviewNotification;
  busy: boolean;
  controller: ReviewController;
}) {
  const { notification, busy, controller } = props;
  const t = useTema();
  const tx = texto(t);
  return (
    <Cristal>
      <Text style={tx.titulo}>{REASONS[notification.reason]}</Text>
      <Text style={tx.sub}>
        {notification.packageName} · {dateLabel(notification.postedAt.slice(0, 10))}
        {notification.card ? ` · tarjeta ••${notification.card.last4}` : ""}
      </Text>
      <Text style={[tx.cuerpo, styles.raw, { backgroundColor: t.c.chip }]}>
        {maskText(notification.rawText)}
      </Text>
      <Text style={tx.sub}>{maskText(notification.explanation)}</Text>
      <View style={styles.actions}>
        <Btn
          label="Ignorar"
          disabled={busy}
          onPress={() => void controller.ignoreNotification(notification.eventId)}
        />
      </View>
    </Cristal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cabeza: { paddingTop: 4, gap: 6 },
  volver: { alignSelf: "flex-start" },
  content: {
    paddingHorizontal: HUECO.pantalla,
    paddingTop: 8,
    gap: 16,
    paddingBottom: BARRA_ALTO + 16,
  },
  // La lista no lleva `gap`: en una `FlatList` la cabecera y cada fila son hijos directos del
  // contenedor, así que el hueco va en cada fila (`entreSecciones`, `entreFilas`).
  contenidoLista: {
    paddingHorizontal: HUECO.pantalla,
    paddingTop: 8,
    paddingBottom: BARRA_ALTO + 16,
  },
  cabecera: { gap: 16 },
  entreSecciones: { marginTop: 16 },
  entreFilas: { marginTop: 10 },
  raw: { fontFamily: "monospace", padding: 8, borderRadius: 6 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
  // Dentro de la lista, que ya deja el hueco de los lados: la barra de meses llega de borde a borde.
  // El ScrollView recorta el hitSlop de las píldoras mini (36 → 48): 6 dp de aire por arriba y abajo.
  monthBar: { flexGrow: 0, marginHorizontal: -HUECO.pantalla, marginVertical: -6 },
  monthBarContent: { paddingHorizontal: HUECO.pantalla, paddingVertical: 6, gap: 12 },
  hoja: { gap: 12, paddingBottom: 16 },
  candidato: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
});
