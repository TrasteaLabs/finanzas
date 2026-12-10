import { BlurView } from "expo-blur";
import { type ReactNode, useEffect, useId, useState } from "react";
import {
  AccessibilityInfo,
  Platform,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { useDesenfoque } from "./Escena";
import { Texto as Text } from "./Texto";
import { RADIO, texto, useTema } from "./theme";

/**
 * Si la barra de pestañas desenfoca lo de detrás. En Android usa `expo-blur` sobre la escena;
 * a `false`, pasa a su versión opaca.
 */
export const DESENFOQUE = true;

/**
 * Relleno en degradado de arriba abajo (los colores del cristal llevan su transparencia). Con
 * `backgroundImage` de React Native: un SVG con tamaños en % no llegaba a cubrir la pieza en un móvil Android.
 */
export function Degradado({ colors }: { colors: readonly [string, string] }) {
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundImage: `linear-gradient(to bottom, ${colors[0]}, ${colors[1]})` },
      ]}
    />
  );
}

/**
 * «Reducir transparencia» del sistema (iOS; en Android siempre es `false`). Con ella puesta, el
 * cristal sale opaco: sin desenfoque, sin degradado y sin halo (013).
 */
export function useTransparenciaReducida(): boolean {
  const [reducida, setReducida] = useState(false);
  useEffect(() => {
    let vivo = true;
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then((r) => {
        if (vivo) setReducida(r);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceTransparencyChanged", setReducida);
    return () => {
      vivo = false;
      sub.remove();
    };
  }, []);
  return reducida;
}

/** El desenfoque de 22 sobre la escena, recortado a la pieza. */
export function Desenfoque({ oscuro }: { oscuro: boolean }) {
  const target = useDesenfoque();
  const t = useTema();
  if (!DESENFOQUE || (Platform.OS === "android" && !target)) return null;
  return (
    <BlurView
      style={StyleSheet.absoluteFill}
      intensity={oscuro ? 30 : 22}
      tint={oscuro || t.mode === "dark" ? "dark" : "light"}
      {...(Platform.OS === "android" && target
        ? { blurTarget: target, blurMethod: "dimezisBlurViewSdk31Plus" as const }
        : {})}
    />
  );
}

/** Un id válido para un degradado de SVG (sin los «:» de `useId`). */
export const useSvgId = (prefix: string): string =>
  `${prefix}${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

/** El halo de la protagonista (013): una luz de color en la esquina de arriba a la derecha. */
function Halo({ color }: { color: string }) {
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundImage: `radial-gradient(120% 110% at 100% 0%, ${color} 0%, transparent 62%)`,
        },
      ]}
    />
  );
}

/**
 * Tarjeta de cristal (diseno.md, 013): relleno blanco translúcido, filo de luz arriba y radio 28.
 * Translúcida sin desenfoque salvo con `desenfoque` (solo el saldo y las fichas de cuentas de
 * Inicio, que están quietos). Con `halo`, la luz de color en la esquina (jade; `"hoy"`, canela)
 * sobre un relleno más fino. Con `opaco`, fondo sin transparencia. Con `titulo`, la cabecera de la
 * tarjeta; con `pie`, la nota de abajo.
 */
export function Cristal({
  titulo,
  pie,
  opaco: opacoPedido = !DESENFOQUE,
  desenfoque = false,
  halo,
  style,
  children,
}: {
  titulo?: string;
  pie?: string;
  opaco?: boolean;
  desenfoque?: boolean;
  halo?: boolean | "hoy";
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const t = useTema();
  const tx = texto(t);
  const opaco = useTransparenciaReducida() || opacoPedido;
  return (
    <View
      style={[
        styles.tarjeta,
        { borderColor: t.c.glassBorder },
        opaco && { backgroundColor: t.c.opaque },
        style,
      ]}
    >
      {!opaco && desenfoque && <Desenfoque oscuro={false} />}
      {!opaco && <Degradado colors={halo ? t.c.haloFill : t.c.glassFill} />}
      {!opaco && halo && <Halo color={halo === "hoy" ? t.c.haloToday : t.c.halo} />}
      <View style={[styles.brillo, { backgroundColor: t.c.glassHighlight }]} />
      {titulo !== undefined && (
        <Text style={tx.titulo} accessibilityRole="header">
          {titulo}
        </Text>
      )}
      {children}
      {pie !== undefined && <Text style={tx.pie}>{pie}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  tarjeta: {
    borderRadius: RADIO.tarjeta,
    borderWidth: StyleSheet.hairlineWidth * 2,
    overflow: "hidden",
    padding: 16,
    gap: 8,
  },
  brillo: { position: "absolute", top: 0, left: 22, right: 22, height: 1, opacity: 0.6 },
});
