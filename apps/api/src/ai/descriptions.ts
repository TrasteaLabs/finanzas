/**
 * Una línea por categoría de la lista corta (encargo 014): qué entra en cada una. Va al
 * clasificador junto al nombre para que no tenga que adivinar los límites («¿el gimnasio es Salud
 * u Ocio?»). Por id de la categoría por defecto; una categoría creada por el usuario va sin línea.
 */
export const CATEGORY_DESCRIPTIONS: Readonly<Record<string, string>> = {
  casa: "alquiler, comunidad, luz, agua, gas, internet del hogar, muebles, menaje, bricolaje y reformas",
  prestamos: "cuotas de préstamos e hipotecas",
  comida: "comida y bebida: supermercado o fuera de casa",
  supermercado: "supermercados, fruterías, carnicerías, panaderías y tiendas de alimentación",
  restaurantes:
    "restaurantes, bares, cafeterías, comida a domicilio y para llevar, máquinas de vending",
  transporte:
    "gasolina, carga del coche, parking, peajes, taller, ITV, transporte público, taxi, VTC y patinetes",
  suscripciones:
    "pagos periódicos por un servicio digital o de cuota: streaming, música, apps, nube, telefonía móvil, prensa",
  "ocio-viajes":
    "viajes (vuelos, trenes, hoteles), cine, conciertos, museos, deporte y gimnasio, aficiones, loterías",
  salud: "farmacia, médicos, dentista, óptica, fisioterapia, peluquería y cuidado personal",
  compras: "ropa, calzado, electrónica, libros, regalos, grandes almacenes y tiendas online",
  "seguros-impuestos": "seguros, impuestos, tasas, multas, comisiones bancarias y gestorías",
  inversion: "aportaciones a fondos, planes de pensiones, bolsa o criptomonedas",
  otros: "lo que no encaja en ninguna otra: donaciones, retiradas de efectivo sin más contexto",
  nomina: "la nómina o el sueldo de un trabajo",
  "otros-ingresos": "intereses, reembolsos, devoluciones de Hacienda, ayudas, ventas y premios",
};
