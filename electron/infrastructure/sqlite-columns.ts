import type Database from "better-sqlite3";

export function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

export function getTableColumns(database: Database.Database, tableName: string): string[] {
  return (database.pragma(`table_info(${quoteIdentifier(tableName)})`) as Array<{ name: string }>)
    .map((column) => column.name);
}
