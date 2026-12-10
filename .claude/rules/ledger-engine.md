---
paths:
  - "packages/ledger-engine/**"
---

# Reglas de ledger-engine

- Funciones puras. Prohibido `fs`, `fetch`, `Date.now()`, `Math.random()`, variables de entorno. Todo entra por parámetros.
- Importes en céntimos enteros. Si una operación puede producir decimales (prorrateos, tipos de cambio), se define explícitamente la regla de redondeo y se documenta en el JSDoc.
- Cada función pública tiene JSDoc en español explicando la regla contable que implementa.
- Cobertura 100 % (ramas incluidas). Un cambio que la baje no se mergea.
- Un asiento que no suma cero nunca sale de aquí: `assertBalanced` es la única puerta.
