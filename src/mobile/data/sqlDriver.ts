/**
 * Minimal SQL surface the mobile repositories need. The Android build uses
 * `@capacitor-community/sqlite` (see capacitorSqlDriver.ts); tests use an
 * in-process SQLite with the same contract.
 */
export type SqlValue = string | number | null;

export interface SqlStatement {
  sql: string;
  params?: SqlValue[];
}

export interface SqlDriver {
  /** Runs one or more statements without parameters (schema, pragmas). */
  execute(sql: string): Promise<void>;
  /** Runs statements atomically: all of them or none. */
  transaction(statements: SqlStatement[]): Promise<void>;
  query<Row = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<Row[]>;
  close?(): Promise<void>;
}
