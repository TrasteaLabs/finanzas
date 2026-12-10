"""Saca las instancias estáticas de Google Sans Flex para la app móvil (encargo 002, P3).

React Native en Android no aplica ejes variables, así que se generan ficheros .ttf fijos con
redondez 0 (ROND=0, Finanzas es la más seca) en los pesos de M3 (300, 400, 500, 600 y 700; D23, P7). El tamaño óptico no
puede ser automático en un fichero fijo: el peso 300 es el de la cifra protagonista (57 dp) y va
con opsz 57; el resto, con el valor por defecto de la letra (18).

Uso (desde la raíz del repo; necesita fontTools y brotli):
    python scripts/fonts/instance-google-sans-flex.py [ruta/a/google-sans-flex.woff2]

Por defecto lee la letra que ya está en el repo (la de la web), sin bajar nada de internet.
"""

import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "apps/web/src/theme/fonts/google-sans-flex.woff2"
OUT = ROOT / "apps/mobile/assets/fonts"
WEIGHTS = (300, 400, 500, 600, 700)
DISPLAY_WEIGHT = 300
DISPLAY_OPSZ = 57
FAMILY = "Google Sans Flex"


def instance(source: Path, weight: int) -> TTFont:
    font = TTFont(source)
    opsz = DISPLAY_OPSZ if weight == DISPLAY_WEIGHT else 18
    static = instantiateVariableFont(
        font, {"wght": weight, "ROND": 0, "opsz": opsz}, updateFontNames=False
    )
    static.flavor = None
    # Cada peso es su propia familia («GoogleSansFlex-250»): así Android no mezcla pesos.
    name = static["name"]
    ps = f"GoogleSansFlex-{weight}"
    for rec in list(name.names):
        if rec.nameID in (16, 17, 21, 22, 25):
            name.removeNames(nameID=rec.nameID)
    name.setName(ps, 1, 3, 1, 0x409)
    name.setName("Regular", 2, 3, 1, 0x409)
    name.setName(f"{FAMILY} {weight}", 4, 3, 1, 0x409)
    name.setName(ps, 6, 3, 1, 0x409)
    static["OS/2"].usWeightClass = 400
    return static


def main() -> None:
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else SOURCE
    OUT.mkdir(parents=True, exist_ok=True)
    for weight in WEIGHTS:
        target = OUT / f"GoogleSansFlex-{weight}.ttf"
        instance(source, weight).save(target)
        print(f"{target.relative_to(ROOT)}  {target.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
