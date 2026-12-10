// Solo para la variante `APP_VARIANT=dev` (encargo 008, remate de P4): deja HTTP sin cifrar hacia
// localhost y 127.0.0.1 (el servidor de ensayo por `adb reverse`) y nada más. Las builds release
// bloquean el tráfico en claro. La app real no usa este plugin: su manifiesto no cambia.
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const NETWORK_SECURITY_CONFIG = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">localhost</domain>
    <domain includeSubdomains="false">127.0.0.1</domain>
  </domain-config>
</network-security-config>
`;

function withDevCleartext(config) {
  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app) app.$["android:networkSecurityConfig"] = "@xml/network_security_config";
    return cfg;
  });
  return withDangerousMod(config, [
    "android",
    (cfg) => {
      const dir = join(cfg.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "network_security_config.xml"), NETWORK_SECURITY_CONFIG);
      return cfg;
    },
  ]);
}

module.exports = withDevCleartext;
module.exports.NETWORK_SECURITY_CONFIG = NETWORK_SECURITY_CONFIG;
