# ADR-0006: Ver lo último sin servidor, con la última respuesta de cada lectura

*2026-12-11 · Estado: aceptada (complementa la 0003)*

## Contexto

El servidor vive en un PC de casa. Si está apagado, dormido o sin red, la web y el móvil se quedaban en un error con «Reintentar» y no enseñaban nada, aunque quien los usa solo quisiera mirar una cifra. La [0003](0003-sin-motor-de-sync.md) dice que el servidor es la única fuente de verdad y que no hay motor de sincronización. Eso se mantiene. Lo que falta es poder mirar lo último que se vio.

## Opciones

1. **Dejarlo como está.** Sin servidor, error. Es lo más simple, pero deja a la gente sin nada justo cuando el PC está apagado.
2. **Una copia del libro en cada cliente.** El cliente tendría su propia base y calcularía saldos. Sería un motor de sincronización con sus conflictos, que es justo lo que la 0003 descartó.
3. **Guardar la última respuesta de cada lectura, tal cual llegó.** El cliente no entiende lo que guarda: no lo edita ni calcula nada con ello. Solo lo enseña, avisando de cuándo es.

## Decisión

Se elige la opción 3.

- Cada lectura (`GET`) que sale bien se guarda con su ruta y su hora, tal cual llegó. Las reglas son comunes a la web y al móvil y están en `packages/panel/src/caja.ts`; cada cliente pone solo el almacenamiento.
- Si la lectura siguiente falla por falta de conexión (sin respuesta, o un 502, 503 o 504 de lo que está delante del servidor), se enseña la guardada. Con un 401 o con un error del propio servidor, nunca.
- Una banda arriba dice «Sin conexión con el servidor» y de cuándo son los datos, con un botón «Reintentar». Se pregunta al servidor cada 15 segundos y, cuando contesta, la banda se va sola y cada pantalla vuelve a pedir lo suyo.
- Sin servidor no se cambia nada: los botones que escriben se apagan y dicen por qué.
- Una pantalla que nunca se abrió con servidor enseña su error de siempre. El modo privado se respeta igual.
- Móvil: un fichero en la carpeta privada de la app. Web: IndexedDB. Tope de unos 2 MB por aparato, y si no cabe se borra lo más viejo.
- El token nunca entra en la caja. Se guarda solo una huella del servidor y el token juntos, que no permite recuperar el token, para saber de quién es lo guardado. Al cambiar de servidor o de token, la caja se vacía.
- La web, además, guarda la propia web (página, código, fuentes e iconos, nunca los datos de la API) con un service worker, para que abra aunque el servidor no conteste, y tiene un manifiesto de aplicación para poder instalarla.

## Consecuencias

- El servidor sigue siendo la única fuente de verdad. Lo guardado es una foto de la última lectura, no se puede editar y no es una copia del libro.
- Hay datos de dinero en el aparato. Por eso el fichero del móvil queda fuera de las copias de seguridad de Android (`allowBackup` está en `false`), se borra al salir o al cambiar de servidor o de token, y `PRIVACY.md` lo explica.
- Las cifras antiguas se enseñan siempre con su fecha, nunca como si fueran de ahora.
- El service worker solo funciona en HTTPS o en `localhost`. Con una IP por HTTP que no sea la propia máquina, la web funciona igual pero no abre sin servidor.
- Cada despliegue trae un service worker nuevo, y la web nueva sale al volver a abrirla o recargar.
- Fuera de esta decisión queda cambiar datos sin servidor, una copia del libro en el cliente y mover el servidor a otro sitio. Si alguna se quiere más adelante, va en una ADR nueva.
