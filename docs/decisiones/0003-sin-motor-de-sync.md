# ADR-0003: Servidor como única fuente de verdad, sin motor de sincronización

*2026-11-01 · Estado: aceptada*

## Contexto

Dos clientes (web y Android) sobre los mismos datos. Las opciones "local-first" (PowerSync, ElectricSQL, cr-sqlite, Turso embedded replicas) estaban en 2026 en beta, sin soporte de escritorio JVM, pivotando o sin mantenimiento. Un motor de sincronización bidireccional es el problema más difícil de una app así.

## Decisión

El **servidor** guarda el libro y es la única fuente de verdad. Los clientes leen por API.
El móvil solo persiste localmente una **cola append-only de eventos capturados** con `local_event_id` único; el envío es idempotente. La cola de revisión se lee del servidor y, sin red, se muestra en modo lectura.

## Consecuencias

- Cero conflictos de merge, cero CRDTs.
- El escritorio no funciona sin red (es la web). Aceptable: el servidor está en casa y accesible por Tailscale.
- Si en el futuro se quiere escritorio offline, se evalúa entonces con una ADR nueva.
