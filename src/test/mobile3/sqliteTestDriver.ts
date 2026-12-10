import Database from "better-sqlite3";
import type { SqlDriver, SqlStatement, SqlValue } from "../../mobile/data/sqlDriver";

/** In-memory SQLite with the mobile SqlDriver contract, for Node tests. */
export function createTestSqlDriver(options: { failOn?: (sql: string) => boolean } = {}): SqlDriver & { db: Database.Database } {
  const db = new Database(":memory:");
  return {
    db,
    async execute(sql: string) {
      db.exec(sql);
    },
    async transaction(statements: SqlStatement[]) {
      const run = db.transaction((items: SqlStatement[]) => {
        for (const item of items) {
          if (options.failOn?.(item.sql)) throw new Error("injected failure");
          db.prepare(item.sql).run(...(item.params ?? []));
        }
      });
      run(statements);
    },
    async query<Row>(sql: string, params: SqlValue[] = []) {
      return db.prepare(sql).all(...params) as Row[];
    },
  };
}
