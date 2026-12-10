# Colaborar

Gracias por querer ayudar.

## Antes de empezar

Para un cambio grande, abre antes un [issue](https://github.com/TrasteaLabs/finanzas/issues) y lo hablamos, así no se pierde tu trabajo. Los arreglos pequeños puedes mandarlos directamente.

Finanzas es una aplicación para una persona y su propio servidor. Lo que se sale de eso (varios usuarios, registro, un servidor compartido, un modo demo) se habla antes, porque lo normal es que no entre. Otro banco sí es bienvenido: sus plantillas van en datos (`packages/parsers/src/csv/*.json`), no en código.

## Compilar y comprobar

Necesitas Node 22 (22.13 o más) y pnpm 10 (`corepack enable`). Antes de dar un cambio por bueno, tiene que pasar:

```
pnpm install
pnpm check
```

`pnpm check` pasa el linter (Biome), los tipos y los tests (Vitest), con cobertura del 100 % en el libro contable. Si tocas la web, también `pnpm e2e` (Playwright). Si tocas `infra/`, `bash infra/ci-docker-test.sh`, que levanta contenedores de prueba aparte. Para probar a mano con datos inventados, [`docs/setup.md`](docs/setup.md), apartado 1.

## Reglas

- La interfaz, la documentación y los mensajes de commit, en español. El código y sus nombres, en inglés.
- Partida doble: toda escritura en el libro pasa por `assertBalanced` de `@finanzas/ledger-engine`. El dinero, en céntimos enteros, nunca con decimales.
- Lo que la app no entiende con seguridad (menos de 0,90) no entra en el libro sin que lo confirme una persona: va a Revisión.
- En los tests, datos inventados (`fixtures/inventados/`, que escribe `scripts/fixtures-inventados.ts`): nunca extractos, importes ni nombres reales de nadie, ni llamadas reales al banco o a un proveedor de inteligencia artificial. `scripts/casa-fuera.test.ts` falla si se cuela un IBAN válido, una ruta de un PC o un correo personal.
- No pegues tokens, claves, extractos ni capturas con datos tuyos en issues, commits o pull requests.
- Lo visual sigue la guía de [`DESIGN.md`](DESIGN.md).
- Una dependencia nueva se pregunta antes en un issue.

## Licencia

Lo que aportes se publica con la misma licencia del proyecto, GPL-3.0 (ver [LICENSE](LICENSE)). El nombre «Finanzas», «Trastea Labs» y el icono no entran en la licencia.
