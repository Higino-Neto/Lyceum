import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from "@capacitor-community/sqlite";
import type { SqlDriver, SqlStatement, SqlValue } from "./sqlDriver";

const sqlite = new SQLiteConnection(CapacitorSQLite);

/** Opens (or reuses) the app database through the native SQLite plugin. */
export async function openCapacitorSqlDriver(name: string, version: number): Promise<SqlDriver> {
  await sqlite.checkConnectionsConsistency().catch(() => undefined);
  const exists = (await sqlite.isConnection(name, false)).result;
  const db: SQLiteDBConnection = exists
    ? await sqlite.retrieveConnection(name, false)
    : await sqlite.createConnection(name, false, "no-encryption", version, false);
  if (!(await db.isDBOpen()).result) await db.open();
  return {
    async execute(sql: string) {
      await db.execute(sql, false);
    },
    async transaction(statements: SqlStatement[]) {
      if (statements.length === 0) return;
      await db.executeSet(statements.map((statement) => ({ statement: statement.sql, values: statement.params ?? [] })), true);
    },
    async query<Row>(sql: string, params: SqlValue[] = []) {
      return ((await db.query(sql, params)).values ?? []) as Row[];
    },
    async close() {
      await sqlite.closeConnection(name, false).catch(() => undefined);
    },
  };
}
