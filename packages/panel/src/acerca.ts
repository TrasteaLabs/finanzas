/**
 * «Acerca de» (016, Cristal 1.6, decisión 6): la línea del pie de Ajustes, igual en la web y en el
 * móvil. Las `package.json` dicen 0.0.0: la versión es el número del último encargo entregado, y
 * cada entrega la sube.
 */
export const VERSION_APP = "016";

/** El sello de la casa. */
export const SELLO = "Hecho en casa por Álvaro · Córdoba, 2026";

/** «Finanzas · versión 016». */
export const versionTexto = (version: string = VERSION_APP): string =>
  `Finanzas · versión ${version}`;
