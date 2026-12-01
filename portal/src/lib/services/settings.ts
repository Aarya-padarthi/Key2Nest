import "server-only";
import { one, type Db } from "../db";

export async function setting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const r = await one<{ value: T }>(db, "select value from settings where key = $1", [key]);
  return r ? r.value : fallback;
}
export const secondPersonRequired = (db: Db) => setting<boolean>(db, "approvals.require_second_person", true);
