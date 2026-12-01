export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}
export const unauthenticated = () => new AppError(401, "unauthenticated", "Sign in is required.");
export const forbidden = (msg = "You do not have permission to do this.") => new AppError(403, "forbidden", msg);
export const notFound = (what = "Record") => new AppError(404, "not_found", `${what} was not found.`);
export const conflict = (msg: string) => new AppError(409, "conflict", msg);
export const invalid = (msg: string, fields?: Record<string, string>) => new AppError(422, "invalid", msg, fields);
export const stale = () =>
  new AppError(409, "stale", "This record was changed by someone else after you opened it. Reload to see the latest version, then reapply your change.");
