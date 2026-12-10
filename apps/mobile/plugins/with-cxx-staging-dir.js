// En Windows la release no compila con `react-native-svg`: la carpeta intermedia de CMake (`.cxx`,
// dentro de `android/app`) deja rutas de C++ de más de 260 caracteres. Este plugin la saca a una ruta
// corta en la carpeta del usuario (`~/.cxx-f`). `android/` se genera con `expo prebuild`, así que se
// añade desde aquí y no a mano (en P3 del encargo 002 se puso a mano).
const { withAppBuildGradle } = require("expo/config-plugins");

const MARK = "// finanzas: cxx staging";
const BLOCK = `    ${MARK}
    externalNativeBuild { cmake { buildStagingDirectory = file("\${System.getProperty('user.home')}/.cxx-f") } }
`;

/** Añade el bloque una sola vez, al principio de `android { … }` del `app/build.gradle`. */
function addCxxStagingDir(contents) {
  if (contents.includes(MARK)) return contents;
  const android = /^android\s*\{[^\n]*\n/m;
  if (!android.test(contents)) {
    throw new Error("with-cxx-staging-dir: no encuentro el bloque android { } de app/build.gradle");
  }
  return contents.replace(android, (line) => `${line}${BLOCK}`);
}

module.exports = function withCxxStagingDir(config) {
  if (process.platform !== "win32") return config;
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== "groovy") {
      throw new Error("with-cxx-staging-dir: app/build.gradle no es Groovy");
    }
    cfg.modResults.contents = addCxxStagingDir(cfg.modResults.contents);
    return cfg;
  });
};
