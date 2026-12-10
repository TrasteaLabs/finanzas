// R8 (variante release) quita el constructor que Room genera para la base de WorkManager y la app
// se cae al arrancar (`NoSuchMethodException: WorkDatabase_Impl.<init>`). WorkManager lo usa
// `expo-background-task` para el envío en segundo plano. `android/` se genera con `expo prebuild`,
// así que la regla se añade desde este plugin y no a mano.
const { withDangerousMod } = require("expo/config-plugins");
const { appendFileSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const MARK = "# finanzas: Room/WorkManager";
const RULES = `
${MARK}
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { <init>(); }
`;

module.exports = function withProguardRules(config) {
  return withDangerousMod(config, [
    "android",
    (cfg) => {
      const file = join(cfg.modRequest.platformProjectRoot, "app", "proguard-rules.pro");
      if (!readFileSync(file, "utf8").includes(MARK)) appendFileSync(file, RULES);
      return cfg;
    },
  ]);
};
