import { CURVAS } from "@finanzas/panel";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  StyleSheet,
} from "react-native";
import { marcarBarraVisible } from "./barraVisible";
import { CristalOscuro } from "./CristalOscuro";
import { DesenfoqueContext } from "./Escena";
import { Texto as Text } from "./Texto";
import { FUNDIDO_MS, tema, texto, useTema } from "./theme";

const [x1, y1, x2, y2] = CURVAS.estandar;
const ESTANDAR = Easing.bezier(x1, y1, x2, y2);

/** Alto de la barra superior de M3. */
export const BARRA_SUPERIOR_ALTO = 56;

/** El título grande se ha ido cuando la lista lleva desplazadas más de estas dp. */
const TITULO_FUERA = 40;

/**
 * Para `ScrollView` con título grande: `onScroll` y si el título ya se ha ido (para `BarraSuperior`).
 * Úsese con `scrollEventThrottle={16}`.
 */
export function useTituloFuera() {
  const [fuera, setFuera] = useState(false);
  const alDesplazar = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const f = e.nativeEvent.contentOffset.y > TITULO_FUERA;
    setFuera((antes) => (antes === f ? antes : f));
  }, []);
  return { fuera, alDesplazar };
}

/**
 * Barra superior de M3 (D23): el título grande va con la pantalla; cuando se ha ido al desplazar,
 * aparece esta con el título pequeño (`titleLarge`) sobre cristal oscuro, con un fundido de 200 ms
 * (`curva.estandar`). No se desplaza ni se desliza: solo se funde. No recibe toques.
 */
export function BarraSuperior({ titulo, visible }: { titulo: string; visible: boolean }) {
  const opacidad = useRef(new Animated.Value(0)).current;
  // Solo está montada mientras se ve o se funde: un cristal con desenfoque a opacidad 0 sigue
  // pintándose en cada fotograma.
  const [montada, setMontada] = useState(visible);
  useEffect(() => {
    if (visible) setMontada(true);
    Animated.timing(opacidad, {
      toValue: visible ? 1 : 0,
      duration: FUNDIDO_MS,
      easing: ESTANDAR,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && !visible) setMontada(false);
    });
  }, [visible, opacidad]);
  // Avisa a lo que va encima (el ojo) de que el fondo es el oscuro de la barra.
  useEffect(() => marcarBarraVisible(visible), [visible]);
  if (!montada) return null;
  return (
    <Animated.View
      style={[styles.sitio, { opacity: opacidad }]}
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
    >
      {/* Sin desenfoque (tiraba fotogramas) y con fondo opaco del oscuro: con solo el tinte, que es del 80 al 92 %, el texto de debajo se transparentaba. */}
      <DesenfoqueContext.Provider value={null}>
        <CristalOscuro style={styles.barra}>
          <Titulo titulo={titulo} />
        </CristalOscuro>
      </DesenfoqueContext.Provider>
    </Animated.View>
  );
}

/** Dentro del cristal oscuro, para que la tinta sea la del oscuro (también con el sistema en claro). */
function Titulo({ titulo }: { titulo: string }) {
  const t = useTema();
  return (
    <Text style={texto(t).tituloHoja} numberOfLines={1} accessibilityRole="header">
      {titulo}
    </Text>
  );
}

const styles = StyleSheet.create({
  sitio: { position: "absolute", top: 0, left: 0, right: 0 },
  barra: {
    height: BARRA_SUPERIOR_ALTO,
    justifyContent: "center",
    paddingHorizontal: 16,
    borderWidth: 0,
    borderBottomWidth: StyleSheet.hairlineWidth * 2,
    backgroundColor: tema("dark").c.opaque,
  },
});
