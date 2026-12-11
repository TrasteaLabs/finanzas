import { formatCents, maskText } from "@finanzas/panel";
import type {
  EntrySummary,
  ReviewMatch,
  ReviewNotification,
  TransferProposal,
  UncategorizedGroup,
} from "@finanzas/schema/api";
import * as Haptics from "expo-haptics";
import { type ComponentRef, type RefObject, useRef, useState } from "react";
import { FlatList, Platform, ScrollView, StyleSheet, TextInput, View } from "react-native";
import {
  BARRA_ALTO,
  Banda,
  BarraSuperior,
  Cristal,
  campo,
  Esqueleto,
  EstadoCentro,
  FilaDato,
  Hoja,
  HUECO,
  Pildora,
  Texto as Text,
  Tocable,
  texto,
  useTema,
  useTituloFuera,
} from "../cristal";
import { monthOptions, type ReviewController, searchCategories } from "../review/controller";
import { type FilaRevision, filasDeRevision } from "../review/filas";
import { useReview } from "../review/useReview";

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

/** Hoja para elegir categoría: buscador y lista (sin acentos ni mayúsculas). */
function CategorySheet(props: {
  title: string;
  categories: Parameters<typeof searchCategories>[0];
  onPick: (categoryId: string) => void;
  onClose: () => void;
}) {
  // `autoFocus` no abre el teclado dentro de la hoja: se enfoca cuando ha acabado de subir.
  const search = useRef<ComponentRef<typeof TextInput>>(null);
  return (
    <Hoja
      titulo={`Categoría para ${props.title}`}
      onClose={props.onClose}
      desplazable={false}
      onAbierta={() => search.current?.focus()}
    >
      <CategoryPicker {...props} search={search} />
    </Hoja>
  );
}

function CategoryPicker(props: {
  categories: Parameters<typeof searchCategories>[0];
  onPick: (categoryId: string) => void;
  onClose: () => void;
  search: RefObject<ComponentRef<typeof TextInput> | null>;
}) {
  const t = useTema();
  const tx = texto(t);
  const [query, setQuery] = useState("");
  const found = searchCategories(props.categories, query);
  return (
    <>
      <TextInput
        {...campo(t)}
        value={query}
        onChangeText={setQuery}
        placeholder="Buscar categoría"
        autoCorrect={false}
        autoComplete="off"
        ref={props.search}
      />
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.lista} nestedScrollEnabled>
        {found.length === 0 && <Text style={tx.sub}>Ninguna categoría coincide.</Text>}
        {found.map((category) => (
          <Tocable
            key={category.id}
            style={styles.categoryRow}
            onPress={() => props.onPick(category.id)}
          >
            <View style={[styles.dot, { backgroundColor: category.color }]} />
            <Text style={tx.cuerpo}>{category.name}</Text>
          </Tocable>
        ))}
      </ScrollView>
      <Btn label="Cancelar" lee onPress={props.onClose} disabled={false} />
    </>
  );
}

function MonthBar(props: {
  months: Parameters<typeof monthOptions>[0];
  selected: string;
  disabled: boolean;
  onSelect: (month: string) => void;
}) {
  const total = props.months.reduce((n, m) => n + m.count, 0);
  const options = monthOptions(props.months, props.selected);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.monthBar}
      contentContainerStyle={styles.monthBarContent}
    >
      {[
        { month: "", label: `Todos (${total})` },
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

export function ReviewScreen() {
  const { controller, state } = useReview();
  const [picking, setPicking] = useState<UncategorizedGroup | null>(null);
  const t = useTema();
  const tx = texto(t);
  const { fuera, alDesplazar } = useTituloFuera();

  if (!controller || state.phase === "LOADING") {
    return (
      <View style={styles.content} accessibilityLabel="Cargando la cola">
        <Titulo />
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
        ? "Sin conexión no se puede revisar nada: la cola vive en el servidor."
        : null;
    return (
      <EstadoCentro
        icono={state.phase === "OFFLINE" ? "cloud_off" : "error"}
        titulo={state.error ?? "No se pudo cargar la cola."}
        {...(help ? { frase: help } : {})}
        alerta
      >
        <Btn label="Reintentar" lee onPress={() => void controller.load()} disabled={state.busy} />
      </EstadoCentro>
    );
  }

  const { review } = state;
  // Los avisos del fondo (encargo 003) se resuelven en el PC: aquí solo se cuenta cuántos hay.
  const fundCount = review.fund?.length ?? 0;
  // Lo mismo con los avisos de préstamos (encargo 006): se resuelven en el PC.
  const loanCount = review.loans?.length ?? 0;
  const empty =
    review.uncategorized.length === 0 &&
    review.pending.length === 0 &&
    review.transfers.length === 0 &&
    review.matches.length === 0 &&
    review.notifications.length === 0;

  const cabecera = (
    <View style={styles.cabecera}>
      <View style={styles.cabeza}>
        <Titulo />
      </View>
      <MonthBar
        months={review.months}
        selected={state.month}
        disabled={state.busy}
        onSelect={(month) => void controller.setMonth(month)}
      />
      {state.message && (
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
                    ? `No queda nada por revisar en ${monthLabel(state.month)}.`
                    : "Lo tienes todo al día. Cuando entre algo que no sepa clasificar, lo verás aquí."
                }
              />
            </View>
          ) : undefined
        }
        contentContainerStyle={styles.contenidoLista}
        onScroll={alDesplazar}
        scrollEventThrottle={16}
        initialNumToRender={6}
        windowSize={5}
        removeClippedSubviews={Platform.OS === "android"}
      />
      <BarraSuperior titulo="Revisión" visible={fuera} />

      {picking && (
        <CategorySheet
          title={picking.merchant || picking.entries[0]?.description || "este grupo"}
          categories={state.categories}
          onClose={() => setPicking(null)}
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
    case "notificacion":
      return (
        <NotificationCard notification={fila.notification} busy={busy} controller={controller} />
      );
    case "grupo": {
      const group = fila.grupo;
      return (
        <Cristal>
          <Text style={tx.titulo}>{group.merchant || group.entries[0]?.description}</Text>
          <Text style={tx.sub}>
            {group.count} {group.count === 1 ? "movimiento" : "movimientos"} ·{" "}
            {formatCents(group.totalCents)}
          </Text>
          {group.entries.slice(0, 3).map((entry) => (
            <EntryLine key={entry.id} entry={entry} />
          ))}
          {group.entries.length > 3 && (
            <Text style={tx.sub}>y {group.entries.length - 3} más…</Text>
          )}
          <View style={styles.actions}>
            <Btn
              label="Elegir categoría"
              primary
              disabled={busy}
              onPress={() => props.onElegir(group)}
            />
            <Btn
              label="Dejar sin categoría"
              disabled={busy}
              onPress={() => void controller.leaveUncategorized(group)}
            />
          </View>
        </Cristal>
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

function Titulo() {
  const tx = texto(useTema());
  return (
    <Text style={tx.pantalla} accessibilityRole="header">
      Revisión
    </Text>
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
  cabeza: { paddingTop: 4 },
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
  lista: { flexShrink: 1 },
  categoryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  dot: { width: 14, height: 14, borderRadius: 7 },
});
