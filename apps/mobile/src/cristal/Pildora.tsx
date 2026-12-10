import { type StyleProp, StyleSheet, type ViewStyle } from "react-native";
import { Icono, type IconoName } from "./Icono";
import { Texto as Text } from "./Texto";
import { Tocable } from "./Tocable";
import { RADIO, texto, useTema } from "./theme";

/**
 * Botón con verbo (diseno.md): principal (blanco sobre oscuro, tinta sobre claro) o secundario.
 * Con `elegida`, una píldora de selección (meses, «Hoy», categorías) que se pinta como principal.
 */
export function Pildora({
  label,
  onPress,
  variante = "sec",
  elegida,
  mini = false,
  icono,
  disabled = false,
  style,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  variante?: "prim" | "sec";
  elegida?: boolean;
  mini?: boolean;
  icono?: IconoName;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Lo que lee el lector si la etiqueta es un símbolo («‹» → «Mes anterior»). */
  accessibilityLabel?: string;
}) {
  const t = useTema();
  const prim = variante === "prim" || elegida === true;
  const color = prim ? t.c.primaryInk : t.c.ink;
  return (
    <Tocable
      onPress={onPress}
      disabled={disabled}
      fondo
      {...(mini ? { alto: PILDORA_ALTO.mini, ancho: PILDORA_ALTO.mini } : {})}
      {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      {...(elegida === undefined ? {} : { accessibilityState: { selected: elegida } })}
      style={[
        styles.pildora,
        mini && styles.mini,
        { backgroundColor: prim ? t.c.primary : t.c.chip },
        style,
      ]}
    >
      {icono && <Icono name={icono} color={color} size={18} />}
      <Text style={[texto(t).boton, { color }]}>{label}</Text>
    </Tocable>
  );
}

/** Alto visual (dp): la normal ya mide 48; la mini conserva 36 y gana margen táctil hasta 48. */
export const PILDORA_ALTO = { normal: 48, mini: 36 } as const;

const styles = StyleSheet.create({
  pildora: {
    minHeight: PILDORA_ALTO.normal,
    borderRadius: RADIO.pildora,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  mini: {
    minHeight: PILDORA_ALTO.mini,
    minWidth: PILDORA_ALTO.mini,
    paddingHorizontal: 12,
  },
});
