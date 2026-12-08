import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

// Exercise D1 SQL against SQLite, including real transaction rollback and CAS.
export function createSqliteD1(t) {
  const sqlite = new DatabaseSync(":memory:");
  const directory = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, directory), "utf8"));
  }
  t.after(() => sqlite.close());
  return {
    sqlite,
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...input) { values = input; return statement; },
        async first() { return sqlite.prepare(sql).get(...values) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...values) }; },
        execute(inBatch = false) {
          const prepared = sqlite.prepare(sql);
          if (inBatch && /^\s*SELECT\b/i.test(sql)) {
            return { success: true, results: prepared.all(...values), meta: { changes: 0 } };
          }
          const result = prepared.run(...values);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
        async run() { return statement.execute(); }
      };
      return statement;
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.execute(true));
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    }
  };
}
