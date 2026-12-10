import { initialOf, marcaDe } from "@finanzas/panel";
import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { Texto as Text } from "./Texto";
import { estiloRol, useTema } from "./theme";

/** Diámetro del círculo del logo (dp), como `.logo` de la web. */
export const LOGO = 32;

/**
 * El logo de un recibo o comercio (encargo 015, como `Logo` de la web): si el nombre es el de una
 * marca conocida, su logo empaquetado con su color sobre fondo blanco; si no, un círculo con la
 * inicial y, si llega `color`, ese color al ~22 % con borde propio. Nada se pide a internet.
 * Es decorativo: el nombre ya se lee en la fila.
 */
export function Logo({ name, color }: { name: string; color?: string | undefined }) {
  const t = useTema();
  const marca = marcaDe(name);
  if (marca) {
    return (
      <View
        style={[styles.circulo, styles.marca]}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
      >
        <Svg width={18} height={18} viewBox="0 0 24 24">
          <Path d={marca.path} fill={`#${marca.hex}`} />
        </Svg>
      </View>
    );
  }
  return (
    <View
      style={[
        styles.circulo,
        color
          ? { backgroundColor: `${color}38`, borderWidth: 1.5, borderColor: color }
          : { backgroundColor: t.c.chip },
      ]}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={estiloRol("labelLarge", t.c.ink, 700)}>{initialOf(name)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circulo: {
    width: LOGO,
    height: LOGO,
    borderRadius: LOGO / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  marca: {
    backgroundColor: "#ffffff",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(0,0,0,0.12)",
  },
});
