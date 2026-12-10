/**
 * Errores de las operaciones del libro que la API traduce a un código HTTP con su frase en
 * español: `invalid` → 400, `not-found` → 404, `conflict` → 409, `too-many` → 429.
 */
export type BooksErrorKind = "invalid" | "not-found" | "conflict" | "too-many";

export class BooksError extends Error {
  constructor(
    public readonly kind: BooksErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "BooksError";
  }
}

export const invalid = (message: string) => new BooksError("invalid", message);
export const notFound = (message: string) => new BooksError("not-found", message);
export const conflict = (message: string) => new BooksError("conflict", message);
export const tooMany = (message: string) => new BooksError("too-many", message);
