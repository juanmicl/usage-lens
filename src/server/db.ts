// Where the OpenCode database lives and whether it has the columns the loader
// reads (spec 4.1). Pure lookups over the given `io`; nothing reads tables.
import { existsSync, readdirSync, statSync } from "node:fs"
import { isAbsolute, join, resolve } from "node:path"
import type { Db } from "./driver"

export type PathIo = { exists(path: string): boolean; newest(dir: string): string | null }

// The columns the loader expects, in check order.
const SPEC: [string, string[]][] = [
  ["session_v2", ["id", "parent_id", "fork_session_id", "project_id", "agent", "title", "time_created", "time_updated"]],
  ["project", ["id", "worktree"]],
  ["session_message", ["session_id", "type", "time_created", "data"]],
  ["session_part", ["session_id", "type", "time_created", "data"]],
]

// Path of the database: OPENCODE_DB when it is set and exists (absolute is
// the file; relative is resolved against the data directory, as OpenCode
// itself does; a set env whose file is missing gives null — the caller's
// db_not_found, no fallback), else the data directory's opencode.db, else
// the newest opencode*.db of that directory, else null.
export function resolveDbPath(env: Record<string, string | undefined>, io: PathIo = fsIo): string | null {
  const openCodeDb = env.OPENCODE_DB
  if (openCodeDb) {
    const candidate = isAbsolute(openCodeDb) ? openCodeDb : resolve(dataDir(env), openCodeDb)
    return io.exists(candidate) ? candidate : null
  }
  const std = join(dataDir(env), "opencode.db")
  if (io.exists(std)) return std
  return io.newest(dataDir(env))
}

function dataDir(env: Record<string, string | undefined>): string {
  return join(env.XDG_DATA_HOME ?? join(env.HOME ?? "", ".local/share"), "opencode")
}

// The first missing table.column of the spec, in spec order, or null when
// every column is present. A missing table reports its first column. Throws
// when the file is not an SQLite database or is locked.
export function checkSchema(db: Db): string | null {
  for (const [table, columns] of SPEC) {
    const present = new Set(db.all(`pragma table_info(${table})`).map((r) => r.name))
    for (const column of columns) if (!present.has(column)) return `${table}.${column}`
  }
  return null
}

// The file system io: existence by stat; `newest` returns the opencode*.db
// directly inside `dir` with the latest modification time, or null when there
// is none or the directory cannot be read.
const fsIo: PathIo = {
  exists: (path) => existsSync(path),
  newest: (dir) => {
    let names: string[]
    try { names = readdirSync(dir) } catch { return null }
    let best: string | null = null
    let bestTime = -1
    for (const name of names) {
      if (!/^opencode.*\.db$/.test(name)) continue
      let mtime: number
      try { const st = statSync(join(dir, name)); if (!st.isFile()) continue; mtime = st.mtimeMs } catch { continue }
      if (mtime > bestTime) { bestTime = mtime; best = join(dir, name) }
    }
    return best
  },
}
