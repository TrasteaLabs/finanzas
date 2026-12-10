import {
  Host,
  ModalBottomSheet,
  type ModalBottomSheetRef,
  RNHostView,
} from "@expo/ui/jetpack-compose";
import { type ReactNode, useEffect, useRef } from "react";
import { Modal, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { OSCURO_OPACO } from "./CristalOscuro";
import { Icono } from "./Icono";
import { Texto as Text } from "./Texto";
import { Tocable } from "./Tocable";
import { TemaContext, tema, texto, useTema } from "./theme";

const OSCURO = tema("dark");

/** Lo que tarda en subir la hoja de M3 (ms): pasado esto, se avisa de que está abierta. */
const ABRE_MS = 450;

/** El velo de la hoja: negro al 35 %. */
const VELO = "rgba(0,0,0,.35)";

export interface HojaProps {
  titulo: string;
  onClose: () => void;
  children: ReactNode;
  /** Algo a la derecha del título (el total del grupo). */
  extra?: ReactNode;
  /** Con lista propia (la de categorías) no se envuelve en un `ScrollView`. */
  desplazable?: boolean;
  /** Cuando ha acabado de subir (para enfocar un buscador, por ejemplo). */
  onAbierta?: () => void;
  /**
   * Fijo debajo de la lista, fuera del desplazamiento y siempre a la vista (011, H11: el «Deshacer»,
   * que flotando sobre la pantalla queda tapado por la hoja nativa). Sin él, la hoja es la de siempre.
   */
  pie?: ReactNode;
  /** Lo que enseña (la hoja nativa cambia de contenido sin más; se conserva por compatibilidad). */
  contenido?: string;
}

/**
 * Hoja modal de Material 3 (`@expo/ui`, D24): nativa, se baja con el dedo, con «atrás» y con el
 * velo, de serie; la ✕ la cierra con `hide()`. Lo de dentro va con las tintas del oscuro sobre el
 * verde opaco de `CristalOscuro`. En iOS, la hoja `pageSheet` del sistema.
 */
export function Hoja(props: HojaProps) {
  const { onAbierta } = props;
  // Solo al abrir: la hoja se monta al abrirse.
  // biome-ignore lint/correctness/useExhaustiveDependencies: una sola vez
  useEffect(() => {
    if (!onAbierta) return;
    const id = setTimeout(onAbierta, ABRE_MS);
    return () => clearTimeout(id);
  }, []);
  return Platform.OS === "android" ? <HojaAndroid {...props} /> : <HojaIos {...props} />;
}

function HojaAndroid(props: HojaProps) {
  const ref = useRef<ModalBottomSheetRef>(null);
  // `onClose` una sola vez: la cruz oculta la hoja y la hoja puede avisar también de que se fue.
  const cerrada = useRef(false);
  const cerrar = () => {
    if (cerrada.current) return;
    cerrada.current = true;
    props.onClose();
  };
  const ocultar = () => {
    void (ref.current?.hide() ?? Promise.resolve()).catch(() => undefined).then(cerrar);
  };
  return (
    <Host>
      <ModalBottomSheet
        ref={ref}
        onDismissRequest={cerrar}
        skipPartiallyExpanded
        containerColor={OSCURO_OPACO}
        scrimColor={VELO}
      >
        <RNHostView matchContents>
          <Cuerpo {...props} onCerrar={ocultar} />
        </RNHostView>
      </ModalBottomSheet>
    </Host>
  );
}

function HojaIos(props: HojaProps) {
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <View style={[styles.ios, { backgroundColor: OSCURO_OPACO }]}>
        <Cuerpo {...props} onCerrar={props.onClose} />
      </View>
    </Modal>
  );
}

function Cuerpo({
  titulo,
  extra,
  children,
  desplazable = true,
  pie,
  onCerrar,
}: HojaProps & { onCerrar: () => void }) {
  const { height, width } = useWindowDimensions();
  return (
    <TemaContext.Provider value={OSCURO}>
      <View style={[styles.cuerpo, { width, maxHeight: height * 0.88 }]}>
        <Cabecera titulo={titulo} extra={extra} onClose={onCerrar} />
        {desplazable ? (
          <ScrollView
            contentContainerStyle={styles.dentro}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            testID="hoja-desplazable"
          >
            {children}
          </ScrollView>
        ) : (
          <View style={[styles.dentro, styles.flexible]}>{children}</View>
        )}
        {pie !== undefined && pie !== null && pie !== false && (
          <View testID="hoja-pie" style={styles.pie}>
            {pie}
          </View>
        )}
      </View>
    </TemaContext.Provider>
  );
}

function Cabecera({
  titulo,
  extra,
  onClose,
}: {
  titulo: string;
  extra?: ReactNode;
  onClose: () => void;
}) {
  const t = useTema();
  return (
    <View style={styles.titulo}>
      <Text style={[texto(t).tituloHoja, styles.flex]} numberOfLines={2} accessibilityRole="header">
        {titulo}
      </Text>
      {extra}
      <Tocable
        onPress={onClose}
        fondo
        accessibilityLabel="Cerrar"
        alto={40}
        ancho={40}
        style={[styles.redondo, { backgroundColor: t.c.chip }]}
      >
        <Icono name="close" color={t.c.ink} />
      </Tocable>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexible: { flexShrink: 1 },
  ios: { flex: 1 },
  cuerpo: { paddingHorizontal: 16, flexShrink: 1 },
  titulo: { flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 10 },
  redondo: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  dentro: { paddingBottom: 32, gap: 12 },
  pie: { paddingBottom: 12 },
});
