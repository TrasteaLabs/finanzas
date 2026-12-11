/** La web servida (019): lo de `/assets/` se guarda para siempre; lo demás se pregunta cada vez. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { serveWeb } from "./static";

const root = mkdtempSync(join(tmpdir(), "finanzas-web-"));
mkdirSync(join(root, "assets"));
writeFileSync(join(root, "index.html"), "<!doctype html>");
writeFileSync(join(root, "sw.js"), "// sw");
writeFileSync(join(root, "manifest.webmanifest"), "{}");
writeFileSync(join(root, "assets", "index-abc123.js"), "1");

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("serveWeb", () => {
  it("cada fichero con su tipo y su caché", () => {
    const at = (p: string) => serveWeb(root, p)?.headers;
    expect(at("/assets/index-abc123.js")?.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(at("/index.html")?.get("cache-control")).toBe("no-cache");
    expect(at("/sw.js")?.get("cache-control")).toBe("no-cache");
    expect(at("/sw.js")?.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(at("/manifest.webmanifest")?.get("content-type")).toBe("application/manifest+json");
    // Una ruta de la web (sin extensión) es `index.html`, sin guardar.
    expect(at("/inicio")?.get("cache-control")).toBe("no-cache");
    expect(serveWeb(root, "/no-esta.js")).toBeUndefined();
    expect(serveWeb(root, "/../fuera.txt")).toBeUndefined();
  });
});
