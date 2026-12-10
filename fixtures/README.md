# Fixtures

- `inventados/`: los datos de prueba. Una casa que no existe (comercios, personas, importes, fechas e IBAN inventados) con el formato de cada banco: xlsx de BBVA (cuenta personal, cuenta de ahorro compartida y PIAS), CSV de MyInvestor, movimientos de Enable Banking, notificaciones de la grabadora, `manifest.json` y `saldos.json`. Los escribe `scripts/fixtures-inventados.ts` (`pnpm exec tsx scripts/fixtures-inventados.ts`), que es determinista; un test falla si la carpeta no es lo que escribe. `categorizacion/eval.json` son movimientos inventados con su categoría, para `pnpm run eval:categorizer`.
- `raw/`: extractos **reales** de quien usa la app, para probar en su PC. **Ignorada por git**: su contenido nunca se copia a tests, documentación ni commits.

Los IBAN inventados llevan la entidad `9999` y dígitos de control `00`, que no valen para ninguna cuenta. El test `scripts/casa-fuera.test.ts` falla si entra en el repo un IBAN con dígitos de control válidos.
