// The read-only driver (spec 4.1): bun:sqlite when it can be imported, else
// node:sqlite. Only the import failure is caught and falls back; an error of
// the open itself is not caught and rejects.
export type Row = Record<string, unknown>
export type Db = { all(sql: string, params?: unknown[]): Row[]; close(): void }

// Open `path` read-only: rejects when the file cannot be opened (missing, a
// directory, locked); a file that is not a database opens, and the first
// query throws. `all` runs one statement with positional `?` parameters and
// returns the rows as plain objects; a statement error throws.
export async function openReadonly(path: string): Promise<Db> {
  let bun: typeof import("bun:sqlite") | null = null
  try {
    bun = await import("bun:sqlite")
  } catch {
    // no bun here: node:sqlite below
  }
  if (bun) {
    const handle = new bun.Database(path, { readonly: true })
    return {
      all: (sql, params = []) => handle.query(sql).all(...params) as Row[],
      close: () => handle.close(),
    }
  }
  const { DatabaseSync } = await import("node:sqlite")
  const handle = new DatabaseSync(path, { readOnly: true })
  return {
    all: (sql, params = []) => handle.prepare(sql).all(...params as never[]) as Row[],
    close: () => handle.close(),
  }
}
