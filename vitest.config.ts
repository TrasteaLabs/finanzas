import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          setupFiles: ["./vitest.setup.ts"],
          // Los tests de SQLite (migraciones, bank-sync) pasan de 5 s cuando el PC compila Android o
          // corre un emulador a la vez; con 20 s no fallan por tiempo y uno colgado sigue cayendo.
          testTimeout: 20_000,
          include: [
            "packages/*/src/**/*.test.ts",
            "apps/*/src/**/*.test.ts",
            "apps/web/src/**/*.test.tsx",
            "scripts/**/*.test.ts",
          ],
        },
      },
      {
        // Pantallas del móvil (encargo 002, P4, plan A): React Native pintado con react-native-web.
        resolve: { alias: [{ find: /^react-native$/, replacement: "react-native-web" }] },
        test: {
          name: "mobile-screens",
          setupFiles: ["./vitest.setup.ts"],
          // Como en `unit`: con el PC cargado, pintar una pantalla entera pasa de 5 s.
          testTimeout: 20_000,
          include: ["apps/mobile/src/**/*.test.tsx"],
          environment: "jsdom",
          server: { deps: { inline: [/react-native-web/, /react-native-svg/] } },
        },
      },
    ],
    coverage: {
      provider: "v8",
      // Cada pase escribe en su propia carpeta temporal: dos `pnpm check` a la vez no se pisan.
      reportsDirectory: join(tmpdir(), `finanzas-coverage-${process.pid}`),
      include: [
        "packages/ledger-engine/src/**",
        "packages/categorizer/src/**",
        "packages/panel/src/**",
      ],
      thresholds: { branches: 100, lines: 100, functions: 100, statements: 100 },
    },
  },
});
