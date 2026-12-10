import { BlurTargetView } from "expo-blur";
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import Svg, { Defs, Ellipse, RadialGradient, Stop } from "react-native-svg";
import { useTema } from "./theme";

/** «Quitar animaciones» de Android: todo pasa a fundidos cortos. */
export function useSinAnimaciones(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (alive) setReduce(v);
    });
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

type Target = RefObject<ComponentRef<typeof View> | null>;

/** Lo que el cristal desenfoca: la escena (en Android, `expo-blur` necesita saber qué hay detrás). */
export const DesenfoqueContext = createContext<Target | null>(null);
export const useDesenfoque = (): Target | null => useContext(DesenfoqueContext);

/** De 0 (el día 1) a 1 (el último día del mes): mueve la luz canela. */
export function mesDe(now: Date): number {
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return days > 1 ? (now.getDate() - 1) / (days - 1) : 0;
}

/** Una luz redonda: el color en el centro y transparente al 66 % del radio. */
function Luz(props: { id: string; color: string; w: number; h: number; hasta?: number }) {
  return (
    <Svg width={props.w} height={props.h}>
      <Defs>
        <RadialGradient id={props.id} cx="50%" cy="50%" rx="50%" ry="50%">
          <Stop offset="0" stopColor={props.color} />
          <Stop offset={props.hasta ?? 0.66} stopColor={props.color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Ellipse
        cx={props.w / 2}
        cy={props.h / 2}
        rx={props.w / 2}
        ry={props.h / 2}
        fill={`url(#${props.id})`}
      />
    </Svg>
  );
}

/**
 * La luz del mes (diseno.md): base verde bosque, luz jade arriba y luz canela que baja y se
 * calienta con el mes. Quieta: no anima nada (D24). Va detrás de todas las pantallas; los hijos se pintan encima.
 * La luz jade queda por encima de la cabecera: ningún texto pequeño cae en su zona fuerte.
 */
export function Escena({ now = new Date(), children }: { now?: Date; children: ReactNode }) {
  const t = useTema();
  const target = useRef<ComponentRef<typeof View>>(null);
  const mes = mesDe(now);

  return (
    <View style={[styles.fill, { backgroundColor: t.c.base }]}>
      <BlurTargetView ref={target} style={styles.escena} pointerEvents="none">
        <View style={[styles.fill, { backgroundColor: t.c.base }]} />
        <View style={styles.l1}>
          <Luz id="l1" color={t.c.jadeLight} w={620} h={620} />
        </View>
        <View style={[styles.l2, { top: 40 + mes * 120, opacity: 0.55 + mes * 0.45 }]}>
          <Luz id="l2" color={t.c.cinnamonLight} w={460} h={460} />
        </View>
        <View style={styles.l3}>
          <Luz id="l3" color={t.c.deepLight} w={700} h={500} hasta={1} />
        </View>
      </BlurTargetView>
      <DesenfoqueContext.Provider value={target}>{children}</DesenfoqueContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  escena: { ...StyleSheet.absoluteFill, overflow: "hidden" },
  l1: { position: "absolute", left: -260, top: -420 },
  l2: { position: "absolute", right: -260 },
  l3: { position: "absolute", left: -170, bottom: -330 },
});
