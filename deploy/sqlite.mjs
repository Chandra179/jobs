import { DatabaseSync } from "node:sqlite"

export function openStore(path) {
  const sqlite = new DatabaseSync(path)
  sqlite.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL")
  sqlite.prepare("SELECT id FROM jobs LIMIT 1").get()
  const prepare = (sql, values = []) => ({
    bind: (...args) => prepare(sql, args),
    first: async () => sqlite.prepare(sql).get(...values) ?? null,
    iterate: () => sqlite.prepare(sql).iterate(...values),
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
    run: async () => sqlite.prepare(sql).run(...values),
    execute: () => ({ results: sqlite.prepare(sql).all(...values) }),
  })
  return {
    prepare,
    batch(statements) {
      // No awaits inside a transaction on the shared connection.
      sqlite.exec("BEGIN")
      try {
        const rows = statements.map(statement => statement.execute())
        sqlite.exec("COMMIT")
        return Promise.resolve(rows)
      } catch (error) {
        sqlite.exec("ROLLBACK")
        throw error
      }
    },
    close: () => sqlite.close(),
  }
}
