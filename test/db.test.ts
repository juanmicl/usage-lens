import { DatabaseSync } from "node:sqlite"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { checkSchema, resolveDbPath } from "../src/server/db"
import { openReadonly } from "../src/server/driver"
const dirs: string[] = []
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
export const SCHEMA = [
  "create table project (id text primary key, worktree text, time_created integer, time_updated integer)",
  "create table session_v2 (id text primary key, parent_id text, fork_session_id text, project_id text, agent text, title text, time_created integer, time_updated integer)",
  "create table session_message (id text primary key, session_id text, type text, seq integer, time_created integer, time_updated integer, data text)",
  "create table session_part (message_id text, session_id text, ordinal integer, type text, call_id text, time_created integer, time_updated integer, data text)",
]
describe("resolveDbPath", () => {
  const file = (p: string) => ({ exists: (x: string) => x === p, newest: () => null as string | null })
  it("prefers OPENCODE_DB", () => {
    expect(resolveDbPath({ OPENCODE_DB: "/x/opencode.db", HOME: "/home/u" }, file("/x/opencode.db"))).toBe("/x/opencode.db")
  })
  it("resolves a relative OPENCODE_DB against the data directory, as OpenCode does", () => {
    expect(resolveDbPath({ OPENCODE_DB: "opencode-test.db", XDG_DATA_HOME: "/data" }, file("/data/opencode/opencode-test.db")))
      .toBe("/data/opencode/opencode-test.db")
  })
  it("gives null when OPENCODE_DB is set but missing, even with a default database", () => {
    const std = "/home/u/.local/share/opencode/opencode.db"
    expect(resolveDbPath({ OPENCODE_DB: "/x/missing.db", HOME: "/home/u" }, file(std))).toBeNull()
  })
  it("counts an empty OPENCODE_DB as unset and falls back to the default", () => {
    const std = "/home/u/.local/share/opencode/opencode.db"
    expect(resolveDbPath({ OPENCODE_DB: "", HOME: "/home/u" }, file(std))).toBe(std)
  })
  it("gives null for a relative OPENCODE_DB that is missing, even with a default database", () => {
    expect(resolveDbPath({ OPENCODE_DB: "opencode-test.db", XDG_DATA_HOME: "/data" }, file("/data/opencode/opencode.db"))).toBeNull()
  })
  it("falls back to the data directory, then to the newest database of a channel", () => {
    const std = "/home/u/.local/share/opencode/opencode.db"
    expect(resolveDbPath({ HOME: "/home/u" }, file(std))).toBe(std)
    expect(resolveDbPath({ HOME: "/home/u", XDG_DATA_HOME: "/data" }, file("/data/opencode/opencode.db"))).toBe("/data/opencode/opencode.db")
    expect(resolveDbPath({ HOME: "/home/u" }, { exists: () => false, newest: (d) => d === "/home/u/.local/share/opencode" ? "/home/u/.local/share/opencode/opencode-dev.db" : null }))
      .toBe("/home/u/.local/share/opencode/opencode-dev.db")
  })
  it("gives null when there is no database", () => {
    expect(resolveDbPath({ HOME: "/home/u" }, { exists: () => false, newest: () => null })).toBeNull()
  })
  it("the default io reads the file system, and skips entries that are not files", () => {
    const data = tmp()
    mkdirSync(join(data, "with", "opencode"), { recursive: true })
    writeFileSync(join(data, "with", "opencode", "opencode-dev.db"), "")
    expect(resolveDbPath({ XDG_DATA_HOME: join(data, "with") })).toBe(join(data, "with", "opencode", "opencode-dev.db"))
    mkdirSync(join(data, "empty", "opencode"), { recursive: true })
    expect(resolveDbPath({ XDG_DATA_HOME: join(data, "empty") })).toBeNull()
    mkdirSync(join(data, "dir", "opencode", "opencode-dir.db"), { recursive: true })
    expect(resolveDbPath({ XDG_DATA_HOME: join(data, "dir") })).toBeNull()
  })
})
describe("openReadonly and checkSchema", () => {
  it("opens a database with the schema and finds nothing missing", async () => {
    const dir = tmp(); const path = join(dir, "opencode.db")
    const w = new DatabaseSync(path); for (const s of SCHEMA) w.exec(s); w.exec("insert into project values ('p1', '/home/u/code/alpha', 0, 0)"); w.close()
    const db = await openReadonly(path)
    expect(checkSchema(db)).toBeNull()
    expect(db.all("select id, worktree from project")).toEqual([{ id: "p1", worktree: "/home/u/code/alpha" }])
    expect(() => db.all("insert into project values ('p2', '/b', 0, 0)")).toThrow()
    db.close()
  })
  it("names the first missing column", async () => {
    const dir = tmp(); const path = join(dir, "opencode.db")
    const w = new DatabaseSync(path); for (const s of SCHEMA) w.exec(s); w.exec("alter table session_v2 drop column parent_id"); w.close()
    const db = await openReadonly(path)
    expect(checkSchema(db)).toBe("session_v2.parent_id")
    db.close()
  })
  it("names fork_session_id when it is missing", async () => {
    const dir = tmp(); const path = join(dir, "opencode.db")
    const w = new DatabaseSync(path); for (const s of SCHEMA) w.exec(s); w.exec("alter table session_v2 drop column fork_session_id"); w.close()
    const db = await openReadonly(path)
    expect(checkSchema(db)).toBe("session_v2.fork_session_id")
    db.close()
  })
  it("reads while another connection holds a pending write", async () => {
    const dir = tmp(); const path = join(dir, "opencode.db")
    const w = new DatabaseSync(path); for (const s of SCHEMA) w.exec(s); w.exec("insert into project values ('p1', '/a', 0, 0)")
    w.exec("begin"); w.exec("insert into project values ('p2', '/b', 0, 0)")
    const db = await openReadonly(path)
    expect(db.all("select count(*) as n from project")[0].n).toBe(1)
    db.close(); w.exec("rollback"); w.close()
  })
})
