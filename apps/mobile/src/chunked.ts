// Textos largos en `expo-secure-store`, que tiene un límite de ~2 KB por valor: se trocean.
import * as SecureStore from "expo-secure-store";
import { chunkText, joinChunks } from "./chunks";

export async function saveChunked(key: string, text: string) {
  const chunks = chunkText(text);
  await SecureStore.setItemAsync(`${key}.n`, String(chunks.length));
  for (const [i, chunk] of chunks.entries()) await SecureStore.setItemAsync(`${key}.${i}`, chunk);
}

export async function loadChunked(key: string): Promise<string | null> {
  const n = Number(await SecureStore.getItemAsync(`${key}.n`));
  if (!Number.isInteger(n) || n <= 0) return null;
  const chunks: string[] = [];
  for (let i = 0; i < n; i++) {
    const chunk = await SecureStore.getItemAsync(`${key}.${i}`);
    if (chunk === null) return null;
    chunks.push(chunk);
  }
  return joinChunks(chunks);
}
