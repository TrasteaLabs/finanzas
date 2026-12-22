import { AVISO_M3, CURVAS } from "@finanzas/panel";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet } from "react-native";
import { useSinServidor } from "../sinServidor/conexion";
import { CristalOscuro } from "./CristalOscuro";
import { useSinAnimaciones } from "./Escena";
import { Texto as Text } from "./Texto";
import { Tocable } from "./Tocable";
import { BARRA_ALTO, texto, useTema } from "./theme";

/** Lo que dura un aviso flotante (diseno.md). */
export const AVISO_MS = 4200;
/** Con un botón («Deshacer») dura más: hay que leerlo y llegar a tocarlo (023). */
export const AVISO_CON_ACCION_MS = 8000;

const [x1, y1, x2, y2] = CURVAS.estandar;
const ESTANDAR = Easing.bezier(x1, y1, x2, y2);

/**
 * Aviso flotante de M3 (D23): en cristal oscuro, encima de la barra de navegación. Entra con un
 * fundido y una escala de 0,8 a 1 en 150 ms y sale con un fundido de 75 ms (con «Quitar
 * animaciones», fundidos de 150 ms sin escala). Se va solo a los 4,2 s (8 con botón). Con `accion`, un botón
 * («Deshacer»).
 */
export function Aviso({
  texto: frase,
  onClose,
  accion,
  enHoja = false,
}: {
  texto: string;
  onClose: () => void;
  accion?: { label: string; onPress: () => void };
  /** Dentro de una hoja nativa (011, H11): en su sitio del contenido, no flotando sobre la pantalla (la hoja lo tapa). */
  enHoja?: boolean;
}) {
  const quieta = useSinAnimaciones();
  const dura = accion ? AVISO_CON_ACCION_MS : AVISO_MS;
  const v = useRef(new Animated.Value(0)).current;
  const [moviendo, setMoviendo] = useState(true);
  const saliendo = useRef(false);
  const cerrar = useRef(onClose);
  cerrar.current = onClose;

  // Entra al montarse.
  useEffect(() => {
    Animated.timing(v, {
      toValue: 1,
      duration: quieta ? 150 : AVISO_M3.entraMs,
      easing: ESTANDAR,
      useNativeDriver: true,
    }).start(() => setMoviendo(false));
  }, [v, quieta]);

  // Un texto nuevo vuelve a contar los 4,2 s; al acabar, sale con su fundido y avisa.
  // biome-ignore lint/correctness/useExhaustiveDependencies: el texto es lo que reinicia la cuenta.
  useEffect(() => {
    // Un texto nuevo mientras sale: vuelve a verse entero y cuenta otra vez.
    if (saliendo.current) {
      saliendo.current = false;
      v.stopAnimation();
      v.setValue(1);
      setMoviendo(false);
    }
    let vivo = true;
    const t = setTimeout(() => {
      saliendo.current = true;
      setMoviendo(true);
      Animated.timing(v, {
        toValue: 0,
        duration: quieta ? 150 : AVISO_M3.saleMs,
        easing: ESTANDAR,
        useNativeDriver: true,
      }).start(() => {
        if (vivo) cerrar.current();
      });
    }, dura);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [frase, quieta, v, dura]);

  const escala = quieta
    ? 1
    : v.interpolate({ inputRange: [0, 1], outputRange: [AVISO_M3.escalaInicial, 1] });
  return (
    <Animated.View
      renderToHardwareTextureAndroid={moviendo}
      style={[
        enHoja ? styles.enHoja : styles.sitio,
        { opacity: v, transform: [{ scale: escala }] },
      ]}
    >
      <CristalOscuro style={styles.aviso}>
        <Contenido frase={frase} {...(accion ? { accion } : {})} />
      </CristalOscuro>
    </Animated.View>
  );
}

function Contenido({
  frase,
  accion,
}: {
  frase: string;
  accion?: { label: string; onPress: () => void };
}) {
  const t = useTema();
  const tx = texto(t);
  // La acción de un aviso deshace algo en el servidor: sin él, apagada (019).
  const sinServidor = useSinServidor();
  return (
    <>
      <Text
        style={[tx.cuerpo, styles.frase]}
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
      >
        {frase}
      </Text>
      {accion && (
        <Tocable onPress={accion.onPress} style={styles.accion} disabled={sinServidor}>
          <Text style={[tx.boton, { color: t.c.jade }]}>{accion.label}</Text>
        </Tocable>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  sitio: { position: "absolute", left: 16, right: 16, bottom: BARRA_ALTO + 8 },
  enHoja: { marginBottom: 12 },
  aviso: {
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  frase: { flex: 1 },
  accion: { minHeight: 48, justifyContent: "center", paddingHorizontal: 8, borderRadius: 12 },
});
