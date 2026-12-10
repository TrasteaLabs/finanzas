# Licencias de terceros

Finanzas es GPL-3.0 (ver [LICENSE](LICENSE)). Esto es lo que lleva dentro de otros y con qué licencia. Las versiones exactas están en `pnpm-lock.yaml`. El resto de dependencias (las de las de abajo y las herramientas de compilar y probar) se pueden listar con `pnpm licenses list`: todas son MIT, ISC, BSD, Apache-2.0, MPL-2.0 u otras compatibles con la GPL-3.0 (comprobado el 2026-12-10).

## Servidor, web y asistente

| Nombre | Uso | Licencia | Compatible con GPL-3.0 |
|---|---|---|---|
| Hono y @hono/node-server | servidor HTTP de la API | MIT | sí |
| Zod | validar datos | MIT | sí |
| fflate | leer los `.xlsx` de los bancos | MIT | sí |
| React y React DOM | la web | MIT | sí |
| @anthropic-ai/sdk | llamar a Claude para clasificar (opcional) | Apache-2.0 | sí |
| @modelcontextprotocol/sdk | el asistente MCP | MIT | sí |
| SQLite (`node:sqlite`, dentro de Node) | la base de datos | dominio público | sí |

## App de Android

| Nombre | Uso | Licencia | Compatible con GPL-3.0 |
|---|---|---|---|
| Expo y sus módulos (`expo-*`, `@expo/ui`) | base de la app | MIT | sí |
| React Native | interfaz | MIT | sí |
| react-native-svg | gráficas | MIT | sí |
| JUnit, Robolectric y AndroidX Test | solo en los tests de los widgets, no van dentro de la app | EPL-1.0, MIT y Apache-2.0 | sí, no se distribuyen |

## Letras

| Nombre | Dónde | Licencia |
|---|---|---|
| Google Sans Flex | `apps/web/src/theme/fonts/` y `apps/mobile/assets/fonts/` | SIL Open Font License 1.1, con su texto al lado de cada fichero |
