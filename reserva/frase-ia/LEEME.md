# Reserva · frase de la IA del panel

Aquí está guardado el código que escribía la frase de «Cómo va el mes» con la IA (una al día, tras importar o sincronizar) y la frase de respaldo calculada con reglas. **No se compila ni se prueba**: está fuera de `tsc` (cada paquete solo ve su `src`), de Vitest (ningún `include` lo casa) y de Biome (`!reserva` en `biome.json`), igual que [`reserva/lector-notificaciones/`](../lector-notificaciones/LEEME.md). Un test (`scripts/reserva.test.ts`) falla si algo de `apps/` o `packages/` importa de aquí.

## Por qué se retiró

Encargo 013 (rediseño): al usuario la frase no le aportaba nada; quiere abrir la app y ver cuánto dinero tiene en total y en cada cuenta. Retirarla además quita llamadas a la IA que no hacían falta.

## Último commit con todo en su sitio

**`03268b1cc43101e9f8dd3eae5384f50c996c9f01`** (rama `encargo/013-rediseno`, justo antes de moverlo). Para ver cualquier fichero como estaba: `git show 03268b1:<ruta original>`.

## Qué hay

Misma ruta relativa que tenía en el repo:

- `apps/api/src/panel/sentence-writer.ts` (+ test): `SentenceWriter`, `registerSentenceWriter` y `kickSentence`; escribía en `panel_sentences`, controlaba el presupuesto de IA y esperaba a que el clasificador acabara.
- `apps/api/src/panel/ai-facts.ts` (+ test): `toAiFacts`, los hechos agregados que salían de casa (sin cuentas ni comercios).
- `apps/api/src/cli/sentence-smoke.ts` (+ test): la prueba real con la clave del usuario (`pnpm run sentence:smoke`).
- `packages/ai/src/sentence-prompt.ts`: `SENTENCE_SYSTEM_PROMPT` y `buildSentenceMessage`.
- `packages/panel/src/sentence.ts` (+ test): `checkSentence`, `SENTENCE_MAX_CHARS`.
- `packages/panel/src/facts.ts` y `fallback.ts` (+ tests): `monthFacts` y `fallbackSentence`. Solo los usaba la frase, por eso salieron también.
- Trozos que no son ficheros enteros, guardados como texto (`*.txt`) para que nada los compile: `packages/ai/src/provider-frase.ts.txt` (`AiFacts`, `AiGroupMove`, `SentenceRequest`, `SentenceResult` y el método `writeSentence` de `AiProvider`), `packages/ai/src/providers/claude-frase.ts.txt` (`ClaudeProvider.writeSentence`), `packages/ai/src/providers/fake-frase.ts.txt` (la parte de frase de `FakeProvider`) y `packages/ai/src/contract-frase.test.ts.txt` (los tests de contrato de la frase).

## Cómo volver a ponerla

1. Mueve los ficheros de arriba a su ruta original y devuelve los trozos `*.txt` a `provider.ts`, `providers/claude.ts`, `providers/fake.ts` y `contract.test.ts` de `packages/ai` (compáralos con `git show 03268b1:<ruta>`). Exporta de nuevo `buildSentenceMessage`/`SENTENCE_SYSTEM_PROMPT` en `packages/ai/src/index.ts` y `monthFacts`, `fallbackSentence`, `checkSentence` en `packages/panel/src/index.ts`.
2. En `apps/api/src/panel/panel.ts` vuelve a calcular los hechos (`monthFacts` en `gather`, `panelFacts` exportada), `storedSentence` (lee `panel_sentences`) y el campo `sentence` de `buildPanel`.
3. En `apps/api/src/server.ts` crea el `SentenceWriter` tras el clasificador y páralo en `close`; vuelve a llamar a `kickSentence(db)` en `bank/sync.ts` y `import/importer.ts`; restaura el script `sentence:smoke` de `package.json`.
4. Contrato: `PanelSentence` y `sentence: PanelSentence` en `PanelResponse` (`packages/schema/src/api.ts`); `sentence` en `PanelData` y `homeView` (`packages/panel/src/view.ts`); y pinta la tarjeta en web y móvil. Quita `legacySentence` y la `sentence` de compatibilidad de `/api/panel` en `routes.ts`.
5. Devuelve los tests que se quitaron (`git show 03268b1:<test>`) y pasa `pnpm check`.

## La tabla se queda

`panel_sentences` sigue en la base de datos y su migración no se toca ni se borra (regla del encargo 013: ninguna migración quita tablas ni columnas). Las frases ya escritas siguen ahí; nada las lee ni las escribe.

## Compatibilidad con el móvil anterior

Hasta que el móvil tenga la versión nueva, `/api/panel` manda una `sentence` fija y neutra (sin cifras) fuera del contrato, porque el esquema del móvil viejo la exige. Ese resto se quita después (ver comentario en `apps/api/src/panel/panel.ts`).
