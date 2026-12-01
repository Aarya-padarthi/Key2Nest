import "server-only";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { AppError } from "./errors";

/**
 * Document storage adapters. The portal stores stable references (provider + ref), never
 * public links. Google Shared Drives is the intended system of record; until that
 * integration is separately authorised only the local synthetic repository is usable.
 */
export interface DocumentStorage {
  readonly provider: "local_synthetic" | "google_drive";
  put(data: Buffer, meta: { fileName: string; mimeType: string; folderPath: string }): Promise<string>;
  get(ref: string): Promise<Buffer>;
  remove(ref: string): Promise<void>;
}

class LocalSyntheticStorage implements DocumentStorage {
  readonly provider = "local_synthetic" as const;
  private root = resolve(/* turbopackIgnore: true */ process.env.K2N_STORAGE_DIR || ".data/documents");
  private path(ref: string) {
    if (!/^[0-9a-f-]{36}$/.test(ref)) throw new AppError(500, "storage_error", "Invalid storage reference.");
    return join(this.root, ref);
  }
  async put(data: Buffer) {
    await mkdir(this.root, { recursive: true });
    const ref = randomUUID();
    await writeFile(this.path(ref), data, { mode: 0o600 });
    return ref;
  }
  async get(ref: string) {
    try {
      return await readFile(this.path(ref));
    } catch {
      throw new AppError(502, "storage_error", "The stored file could not be read from the document repository.");
    }
  }
  async remove(ref: string) {
    await unlink(this.path(ref)).catch(() => {});
  }
}

/**
 * GOOGLE DRIVE ADAPTER — NOT CONNECTED.
 * Interface placeholder only. A production implementation must act with the signed-in
 * user's own delegated Drive access (never an unrestricted service account) so that Drive
 * permissions and portal permissions are both honoured. Every call fails loudly.
 */
class GoogleDriveStorage implements DocumentStorage {
  readonly provider = "google_drive" as const;
  private fail(): never {
    throw new AppError(503, "integration_unavailable", "Google Drive storage is not connected. The document was not saved.");
  }
  async put(): Promise<string> { return this.fail(); }
  async get(): Promise<Buffer> { return this.fail(); }
  async remove(): Promise<void> { return this.fail(); }
}

const adapters = { local_synthetic: new LocalSyntheticStorage(), google_drive: new GoogleDriveStorage() };
export function storageFor(provider: string): DocumentStorage {
  const a = adapters[provider as keyof typeof adapters];
  if (!a) throw new AppError(500, "storage_error", "Unknown storage provider.");
  return a;
}

export const ALLOWED_TYPES: Record<string, { ext: string[]; inline: boolean }> = {
  "application/pdf": { ext: ["pdf"], inline: true },
  "image/png": { ext: ["png"], inline: true },
  "image/jpeg": { ext: ["jpg", "jpeg"], inline: true },
  "text/plain": { ext: ["txt", "md"], inline: true },
  "text/csv": { ext: ["csv"], inline: false },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: ["docx"], inline: false },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: ["xlsx"], inline: false },
};
