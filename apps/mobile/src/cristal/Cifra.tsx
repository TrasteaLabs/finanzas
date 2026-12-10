import {
  amountsHidden,
  bajarRol,
  MASKED_AMOUNT,
  MINUS,
  NNBSP,
  type RolTipo,
  SPOKEN_MASK,
  TIPO,
} from "@finanzas/panel";
import { useEffect, useRef, useState } from "react";
import {
  type StyleProp,
  StyleSheet,
  type TextLayoutEvent,
  type TextStyle,
  View,
} from "react-native";
import { useSinAnimaciones } from "./Escena";
import { Texto as Text } from "./Texto";
import { estiloRol, useTema } from "./theme";

/** 128.450,72 → entera con signo («−312») y decimales («,40»). */
export function partes(cents: number): { whole: string; dec: string } {
  const abs = Math.abs(Math.trunc(cents));
  const whole = Math.trunc(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const dec = (abs % 100).toString().padStart(2, "0");
  return { whole: `${cents < 0 ? MINUS : ""}${whole}`, dec: `,${dec}` };
}

const PASOS = 40;

/**
 * Cifra protagonista (diseno.md): euros grandes, céntimos y «€» al 50 %, cifras tabulares. Con
 * `desde`, cuenta desde ese valor en 40 pasos como mucho (nada si se quitan las animaciones).
 * Si no cabe, baja de rol (`displayLarge` → `displayMedium` → `displaySmall`, D23), nunca a un tamaño
 * propio: lo mide un texto oculto con el valor final (si se parte en dos líneas, no cabe). Nunca se
 * corta.
 */
export function Cifra({
  cents,
  desde,
  style,
}: {
  cents: number;
  desde?: number;
  style?: StyleProp<TextStyle>;
}) {
  const t = useTema();
  const quieta = useSinAnimaciones();
  const [shown, setShown] = useState(desde ?? cents);
  const frame = useRef(0);
  useEffect(() => {
    if (desde === undefined || desde === cents || quieta) {
      setShown(cents);
      return;
    }
    let i = 0;
    const tick = () => {
      i += 1;
      const k = 1 - (1 - i / PASOS) ** 3;
      setShown(i >= PASOS ? cents : Math.round(desde + (cents - desde) * k));
      if (i < PASOS) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [cents, desde, quieta]);
  const p = partes(shown);
  const full = partes(cents);
  const clave = `${full.whole}${full.dec}`;
  // El rol vale para el valor final; con otro valor se vuelve a empezar por el más grande.
  const [medido, setMedido] = useState<{ clave: string; rol: RolTipo }>({
    clave,
    rol: "displayLarge",
  });
  const rol: RolTipo = medido.clave === clave ? medido.rol : "displayLarge";
  const alMedir = (e: TextLayoutEvent) => {
    if (e.nativeEvent.lines.length <= 1) return;
    setMedido((m) => {
      const actual = m.clave === clave ? m.rol : "displayLarge";
      return { clave, rol: bajarRol(actual) ?? actual };
    });
  };
  const base = estiloRol(rol, t.c.ink);
  const pequeña = { fontSize: TIPO[rol].size / 2 };
  const etiqueta = `${full.whole}${full.dec}${NNBSP}€`;
  // Modo privado: la máscara entera, con el mismo tamaño de letra y sin partirse (H5).
  if (amountsHidden())
    return (
      <View>
        <Text
          style={[base, { fontVariant: ["tabular-nums"] }, style]}
          numberOfLines={1}
          accessibilityLabel={SPOKEN_MASK}
        >
          {MASKED_AMOUNT}
        </Text>
      </View>
    );
  return (
    <View>
      <Text
        style={[base, { fontVariant: ["tabular-nums"] }, style]}
        numberOfLines={1}
        accessibilityLabel={etiqueta}
      >
        {p.whole}
        <Text style={pequeña}>{p.dec}</Text>
        <Text style={pequeña}>{`${NNBSP}€`}</Text>
      </Text>
      <Text
        style={[base, styles.medida, { fontVariant: ["tabular-nums"] }]}
        onTextLayout={alMedir}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        pointerEvents="none"
      >
        {full.whole}
        <Text style={pequeña}>{`${full.dec}${NNBSP}€`}</Text>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  medida: { position: "absolute", left: 0, right: 0, opacity: 0 },
});
