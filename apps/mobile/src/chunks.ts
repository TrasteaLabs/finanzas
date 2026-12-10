// Trocear y unir textos para `expo-secure-store` (lo usa `chunked.ts`). Puro, sin Expo, para probarlo
// con Vitest. Antes vivía en `cash/cash.ts`, que salió a la reserva con el encargo 004.

/** Trozos de ≤ 600 caracteres (≤ 1800 bytes en UTF-8): `expo-secure-store` avisa por encima de 2 KB. */
export function chunkText(text: string, size = 600): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks;
}

export function joinChunks(chunks: string[]): string {
  return chunks.join("");
}
