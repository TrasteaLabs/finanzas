import { amountsHidden, setAmountsHidden } from "@finanzas/panel";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { StyleSheet } from "react-native";
import { Icono, Tocable, tintaSobreBarra, useBarraVisible, useTema } from "./cristal";
import { privacyStore } from "./privacyStore";

interface Privacy {
  hidden: boolean;
  toggle: () => void;
}

const PrivacyContext = createContext<Privacy>({ hidden: false, toggle: () => {} });

/**
 * Modo privado (010, P1). Lee lo guardado **antes** de pintar nada (así no hay un destello de cifras)
 * y vuelve a pintar todo el contenido con otra `key` al cambiarlo, así que ninguna pantalla recibe el
 * modo por propiedades. `onChange` avisa de cada cambio (App lo usa para los widgets).
 */
export function PrivacyProvider({
  children,
  onChange,
}: {
  children: ReactNode;
  onChange?: (hidden: boolean) => void;
}) {
  const [leido, setLeido] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let vivo = true;
    void privacyStore.load().then((on) => {
      if (!vivo) return;
      setAmountsHidden(on);
      setHidden(on);
      setLeido(true);
      onChange?.(on);
    });
    return () => {
      vivo = false;
    };
  }, [onChange]);
  const toggle = useCallback(() => {
    const next = !amountsHidden();
    setAmountsHidden(next);
    void privacyStore.save(next);
    setHidden(next);
    onChange?.(next);
  }, [onChange]);
  const value = useMemo(() => ({ hidden, toggle }), [hidden, toggle]);
  if (!leido) return null;
  return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>;
}

export const usePrivacy = (): Privacy => useContext(PrivacyContext);

/** El ojo: relleno con el modo puesto. */
export function BotonOjo() {
  const { hidden, toggle } = usePrivacy();
  const t = useTema();
  const sobreBarra = useBarraVisible();
  return (
    <Tocable
      onPress={toggle}
      style={styles.ojo}
      accessibilityLabel={hidden ? "Mostrar importes" : "Ocultar importes"}
      accessibilityState={{ selected: hidden }}
    >
      <Icono
        name={hidden ? "visibility_off" : "visibility"}
        filled={hidden}
        size={22}
        color={tintaSobreBarra(sobreBarra, t)}
      />
    </Tocable>
  );
}

const styles = StyleSheet.create({
  ojo: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
});
