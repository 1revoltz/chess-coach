/** An error whose message is safe and useful to show in the interface (in Portuguese). */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const errorMessage = (error: unknown): string =>
  error instanceof AppError ? error.message : `Erro inesperado: ${error instanceof Error ? error.message : String(error)}`;
