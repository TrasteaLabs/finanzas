import { MASKED_AMOUNT, spoken } from "@finanzas/panel";
import { StyleSheet, Text, type TextProps } from "react-native";

/**
 * `Text` de Cristal. En React Native `maxFontSizeMultiplier` es una propiedad de `<Text>`, no una
 * clave de estilo: los estilos de `texto(t)` la llevan (el tope de su rol, `maxEscala`) y este
 * componente la pasa como propiedad. Así, con la letra del sistema grande, lo de más de 16 crece
 * menos que el cuerpo y el orden de la escala no se invierte (H14). Una propiedad explícita gana.
 * Se importa como `Text` (`import { Texto as Text }`) para que el lint de Biome siga viendo un `Text`
 * en los textos sueltos.
 */
export function Texto({ style, maxFontSizeMultiplier, ...props }: TextProps) {
  // Modo privado (010): un texto que lleva la máscara se lee «importe oculto», no «punto punto…».
  const etiqueta =
    props.accessibilityLabel !== undefined
      ? { accessibilityLabel: spoken(props.accessibilityLabel) }
      : typeof props.children === "string" && props.children.includes(MASKED_AMOUNT)
        ? { accessibilityLabel: spoken(props.children) }
        : {};
  const tope =
    maxFontSizeMultiplier ??
    (StyleSheet.flatten(style) as { maxFontSizeMultiplier?: number } | undefined)
      ?.maxFontSizeMultiplier;
  return (
    <Text
      {...props}
      {...etiqueta}
      {...(style === undefined ? {} : { style })}
      {...(tope === undefined ? {} : { maxFontSizeMultiplier: tope })}
    />
  );
}
