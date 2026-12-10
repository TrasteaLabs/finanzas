import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Parte de `app.json`. Con `APP_VARIANT=dev` sale «Finanzas dev» (`es.finanzas.mobile.dev`), que se
 * instala al lado de la real para probar con un servidor de ensayo sin tocar sus ajustes (encargo
 * 008, P4); permite HTTP sin cifrar solo hacia localhost y 127.0.0.1 (plugin `with-dev-cleartext`).
 * Sin la variable, la configuración es exactamente la de `app.json`.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  if (process.env.APP_VARIANT !== "dev") return config as ExpoConfig;
  return {
    ...config,
    name: "Finanzas dev",
    slug: config.slug ?? "finanzas",
    scheme: "finanzas-dev",
    android: { ...config.android, package: "es.finanzas.mobile.dev" },
    ios: { ...config.ios, bundleIdentifier: "es.finanzas.mobile.dev" },
    plugins: [...(config.plugins ?? []), "./plugins/with-dev-cleartext.js"],
  };
};
