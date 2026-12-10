import { SELLO, versionTexto } from "@finanzas/panel";
import { type ReactNode, useEffect, useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet, TextInput, View } from "react-native";
import {
  BARRA_ALTO,
  BarraSuperior,
  Cristal,
  campo,
  FilaDato,
  HUECO,
  Pildora,
  Texto as Text,
  texto,
  useTema,
  useTituloFuera,
} from "../cristal";
import { notificationPermission, requestNotificationPermission, settingsStore } from "../device";
import { CuentaComunAjustes, type PlanApi } from "../home/CuentaComun";
import { type MesApi, MesEmpieza } from "../home/Periodo";
import { TechoAjuste, type TechoApi } from "../home/Techo";
import { usePrivacy } from "../privacy";
import { maskToken, normalizeBaseUrl, testConnection } from "../sync/connection";
import { permissionState } from "./alerts/AlertsCards";
import { BankSection } from "./BankSection";

type Props = {
  onChanged: () => void;
  periodo?: MesApi;
  techo?: TechoApi;
  plan?: PlanApi;
  /** Abre una pantalla de la web del PC (Importar, Categorías, Movimientos, el asistente). */
  abrirWeb?: (path: string) => void;
};

/** Una zona de Ajustes (013): su título y sus tarjetas. */
function Zona({ titulo, children }: { titulo: string; children: ReactNode }) {
  const tx = texto(useTema());
  return (
    <View style={styles.zona}>
      <Text style={[tx.titulo, styles.zonaT]} accessibilityRole="header">
        {titulo}
      </Text>
      {children}
    </View>
  );
}

/** Lo que salió del raíl y vive en la web del PC: se abre desde «Datos» (013). */
export const DATOS_WEB = [
  { path: "#/importar", nombre: "Importar", sub: "Subir un extracto (CSV o Norma 43)." },
  {
    path: "#/categorias",
    nombre: "Categorías y reglas",
    sub: "Cómo se clasifica cada movimiento.",
  },
  { path: "#/movimientos", nombre: "Movimientos", sub: "Todos, con filtros." },
] as const;

/**
 * Ajustes del móvil (013), por zonas como en la web: «Plan» (el mes, el techo y la cuenta común),
 * «Avisos», «Privacidad», «Datos» (el banco, lo que vive en la web y el servidor) y «Asistente».
 */
export function SettingsScreen({ onChanged, periodo, techo, plan, abrirWeb }: Props) {
  const privacidad = usePrivacy();
  const t = useTema();
  const tx = texto(t);
  const input = campo(t);
  const [serverUrl, setServerUrl] = useState("");
  const [token, setToken] = useState("");
  const [savedToken, setSavedToken] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [permiso, setPermiso] = useState<{ granted: boolean; canAskAgain: boolean } | null>(null);
  const { fuera, alDesplazar } = useTituloFuera();

  useEffect(() => {
    void settingsStore.load().then((s) => {
      setServerUrl(s.serverUrl);
      setSavedToken(s.token);
    });
    void notificationPermission()
      .then(setPermiso)
      .catch(() => undefined);
  }, []);

  const save = async () => {
    const baseUrl = normalizeBaseUrl(serverUrl);
    if (!baseUrl) {
      Alert.alert("Dirección no válida", "Escribe algo como https://mi-pc.tu-red.ts.net");
      return false;
    }
    const nextToken = token.trim() || savedToken;
    await settingsStore.save({ serverUrl: baseUrl, token: nextToken });
    setServerUrl(baseUrl);
    setSavedToken(nextToken);
    setToken("");
    onChanged();
    return true;
  };

  const test = async () => {
    setTesting(true);
    setResult(null);
    const outcome = await testConnection({
      baseUrl: serverUrl,
      token: token.trim() || savedToken,
      fetch,
    });
    setTesting(false);
    setResult(outcome.ok ? "Conectado. Todo en orden." : outcome.message);
  };

  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        onScroll={alDesplazar}
        scrollEventThrottle={16}
      >
        <Text style={tx.pantalla} accessibilityRole="header">
          Ajustes
        </Text>
        {(periodo || techo || plan) && (
          <Zona titulo="Plan">
            {periodo && (
              <Cristal titulo="El mes empieza">
                <MesEmpieza api={periodo} onChanged={onChanged} />
              </Cristal>
            )}

            {techo && (
              <Cristal titulo="Techo de gasto del mes">
                <TechoAjuste api={techo} onChanged={onChanged} />
              </Cristal>
            )}

            {plan && <CuentaComunAjustes api={plan} />}
          </Zona>
        )}

        <Zona titulo="Avisos">
          <Cristal titulo="Notificaciones">
            <Text style={tx.sub}>
              La app avisa con una notificación cuando hay algo que mirar (un recibo que no llega,
              un cargo que sube, el resumen del lunes) y cuando la conexión con el banco está a
              punto de caducar.
            </Text>
            {permiso !== null && (
              <Text
                style={tx.fuerte}
                accessibilityLabel={`Notificaciones: ${permissionState(permiso) === "granted" ? "activadas" : "apagadas"}`}
              >
                Notificaciones: {permissionState(permiso) === "granted" ? "activadas" : "apagadas"}
              </Text>
            )}
            {permissionState(permiso) === "ask" && (
              <View style={styles.buttons}>
                <Pildora
                  onPress={() =>
                    void requestNotificationPermission()
                      .then(() => notificationPermission())
                      .then(setPermiso)
                  }
                  label="Activar notificaciones"
                />
              </View>
            )}
            {permissionState(permiso) === "settings" && (
              <View style={styles.buttons}>
                <Pildora
                  onPress={() => void Linking.openSettings().catch(() => undefined)}
                  label="Abrir ajustes de Android"
                />
              </View>
            )}
            <Text style={tx.pie}>Los avisos se cambian en Ajustes de la web.</Text>
          </Cristal>
        </Zona>

        <Zona titulo="Privacidad">
          <Cristal titulo="Modo privado">
            <Text style={tx.sub}>
              Con el modo privado, los importes salen tapados en la app y en los widgets.
            </Text>
            <View style={styles.buttons}>
              <Pildora
                label={privacidad.hidden ? "Mostrar importes" : "Ocultar importes"}
                elegida={privacidad.hidden}
                onPress={privacidad.toggle}
              />
            </View>
          </Cristal>
        </Zona>

        <Zona titulo="Datos">
          <BankSection onChanged={onChanged} />
          {abrirWeb && (
            <Cristal titulo="En la web del PC">
              {DATOS_WEB.map((d) => (
                <FilaDato
                  key={d.path}
                  nombre={d.nombre}
                  sub={d.sub}
                  onPress={() => abrirWeb(d.path)}
                />
              ))}
            </Cristal>
          )}
          <Cristal titulo="Servidor">
            <Text style={tx.etiqueta}>Dirección (la de Tailscale)</Text>
            <TextInput
              {...input}
              value={serverUrl}
              onChangeText={setServerUrl}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://mi-pc.tu-red.ts.net"
            />
            <Text style={tx.etiqueta}>
              Token {savedToken ? `(guardado: ${maskToken(savedToken)})` : "(sin guardar)"}
            </Text>
            <TextInput
              {...input}
              value={token}
              onChangeText={setToken}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              placeholder={savedToken ? "Déjalo vacío para conservar el actual" : "Pega el token"}
            />
            <View style={styles.buttons}>
              <Pildora variante="prim" onPress={() => void save()} label="Guardar" />
              <Pildora
                onPress={() => void test()}
                disabled={testing}
                label={testing ? "Probando…" : "Probar conexión"}
              />
            </View>
            {result !== null && <Text style={tx.fuerte}>{result}</Text>}
          </Cristal>
        </Zona>

        <Zona titulo="Asistente">
          <Cristal titulo="Lo que sabe Claude de ti">
            <Text style={tx.sub}>
              Lo que le cuentas a Claude para que te entienda se escribe en Ajustes de la web.
            </Text>
            {abrirWeb && (
              <View style={styles.buttons}>
                <Pildora label="Abrir en la web" onPress={() => abrirWeb("#/ajustes")} />
              </View>
            )}
          </Cristal>
        </Zona>

        {/* Acerca de (016): la versión y el sello, al pie de Ajustes. */}
        <View style={styles.acerca} accessible accessibilityLabel={`${versionTexto()}. ${SELLO}`}>
          <Text style={tx.pie}>{versionTexto()}</Text>
          <Text style={tx.pie}>{SELLO}</Text>
        </View>
      </ScrollView>
      <BarraSuperior titulo="Ajustes" visible={fuera} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: {
    paddingHorizontal: HUECO.pantalla,
    paddingBottom: BARRA_ALTO + 16,
    gap: HUECO.entre,
  },
  buttons: { flexDirection: "row", gap: 8, flexWrap: "wrap", marginVertical: 4 },
  zona: { gap: HUECO.entre },
  zonaT: { marginTop: 8 },
  acerca: { marginTop: 16 },
});
