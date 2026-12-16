import { DatabaseSync } from "node:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"
import { openReadonly } from "../src/server/driver"
import { loadBase, loadItems, modelKey, modelProvider } from "../src/server/load"
import { createFixtureDb } from "./fixture-db"
import { FROM, H, NOW, T0, TO, fixtureRows } from "./rows"
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const path = join(dir, "opencode.db"); createFixtureDb(path)
  return openReadonly(path)
}
const sorted = <T extends { time: number }>(a: T[]) => [...a].sort((x, y) => x.time - y.time)
it("modelKey adds the variant unless it is the default", () => {
  expect(modelKey({ id: "glm-5.4", variant: "max" })).toBe("glm-5.4#max")
  expect(modelKey({ id: "glm-5.3-flash", variant: "default" })).toBe("glm-5.3-flash")
  expect(modelKey(undefined)).toBe("?")
})
it("modelProvider answers the provider of the model, or ? without one", () => {
  expect(modelProvider({ id: "glm-5.4", providerID: "zai-coding-plan" })).toBe("zai-coding-plan")
  expect(modelProvider({ id: "glm-5.4" })).toBe("?")
  expect(modelProvider({ id: "glm-5.4", providerID: "" })).toBe("?")
  expect(modelProvider({ id: "glm-5.4", providerID: 7 })).toBe("?")
  expect(modelProvider(undefined)).toBe("?")
})
it("loadBase reads the steps of the window, their sessions and the compactions", async () => {
  const rows = loadBase(await fixture(), FROM, TO)
  expect(sorted(rows.steps)).toEqual(sorted(fixtureRows().steps))
  expect(rows.steps).toHaveLength(12)                                 // neither the running step nor the one at the exclusive end
  expect([...new Set(rows.steps.map((s) => s.provider))]).toEqual(["prov"])   // the providerID of each message, as the fixture database writes it
  expect(rows.compactions).toEqual(fixtureRows().compactions)
  expect(rows.sessions.map((s) => s.id).sort()).toEqual(["ses_c1", "ses_old", "ses_r1", "ses_r2"])
  expect(rows.projectName("p1")).toBe("alpha")
  expect(rows.items).toEqual([])
})
it("reads the name of a project on both separators", () => {
  const fake = { all: (sql: string) => sql.includes("project")
    ? [{ id: "p1", worktree: "C:\\Users\\u\\code\\alpha\\" }, { id: "p2", worktree: "\\\\server\\share\\x" }]
    : [], close: () => {} }
  const rows = loadBase(fake as never, FROM, TO)
  expect(rows.projectName("p1")).toBe("alpha")
  expect(rows.projectName("p2")).toBe("x")
})
it("loadItems reads tools, prompts and the results of sub-agents", async () => {
  expect(sorted(loadItems(await fixture(), FROM, TO))).toEqual(sorted(fixtureRows().items))
})
it("loadBase scopes to the whole tree of a session, asked by root or by child", async () => {
  const db = await fixture()
  const root = loadBase(db, FROM, TO, "ses_r1")
  expect(root.session).toEqual({ id: "ses_r1", title: "Root one", project: "alpha", projectId: "p1" })
  expect([...root.sessionIds!].sort()).toEqual(["ses_c1", "ses_r1"])
  expect(root.sessions.map((s) => s.id).sort()).toEqual(["ses_c1", "ses_r1"])
  expect(sorted(root.steps)).toEqual(sorted(fixtureRows().steps.filter((s) => s.sessionId !== "ses_r2" && s.sessionId !== "ses_old")))
  expect(root.compactions).toEqual(fixtureRows().compactions)
  const child = loadBase(db, FROM, TO, "ses_c1")                      // the child climbs to the root
  expect(child.session?.id).toBe("ses_r1")
  expect(child.steps).toHaveLength(8)
  db.close()
})
it("loadBase scopes the tree to the window, and to all time without one", async () => {
  const db = await fixture()
  expect(loadBase(db, NOW - 24 * H, TO, "ses_r1").steps.map((s) => s.time)).toEqual([T0 + 71 * H])
  const all = loadBase(db, null, TO, "ses_r1")                        // all time: the tree alone bounds it
  expect(all.steps).toHaveLength(8)                                   // ses_old's step stays out: another tree
  expect(all.compactions).toEqual(fixtureRows().compactions)
  db.close()
})
it("loadBase answers an empty tree and a bare session for an unknown id", async () => {
  const rows = loadBase(await fixture(), FROM, TO, "gone")
  expect(rows.sessions).toEqual([]); expect(rows.steps).toEqual([]); expect(rows.compactions).toEqual([])
  expect(rows.sessionIds!.size).toBe(0)
  expect(rows.session).toEqual({ id: "gone", title: "", project: "", projectId: "" })
})
it("loadItems scopes to the sessions of the tree, and to none", async () => {
  const db = await fixture()
  const { sessionIds } = loadBase(db, FROM, TO, "ses_r1")
  expect(sorted(loadItems(db, FROM, TO, sessionIds))).toEqual(sorted(fixtureRows().items.filter((i) => i.sessionId !== "ses_r2")))
  expect(loadItems(db, FROM, TO, new Set())).toEqual([])
  expect(loadItems(db, null, TO, sessionIds)).toHaveLength(5)
  db.close()
})
it("reads a background result by its kind: a sub-agent is a result, the rest are tools", () => {
  const texts = ['<background-result kind="subagent">body', '<background-result kind="shell">$ ls', '<background-result kind="codemode">ran', "<background-result>no kind"]
  const fake = { all: (sql: string) => sql.includes("system")
    ? texts.map((text, i) => ({ session_id: "s", type: "synthetic", time_created: (i + 1) * 10, data: JSON.stringify({ text }) }))
    : [], close: () => {} }
  expect(loadItems(fake as never, 0, 100)).toEqual([
    { sessionId: "s", time: 10, kind: "subagent-result", name: "", size: texts[0].length },
    { sessionId: "s", time: 20, kind: "tool", name: "shell", size: texts[1].length },
    { sessionId: "s", time: 30, kind: "tool", name: "codemode", size: texts[2].length },
    { sessionId: "s", time: 40, kind: "tool", name: "background", size: texts[3].length },
  ])
})
it("skips rows it cannot read instead of failing", () => {
  const fake = { all: (sql: string) => sql.includes("assistant") ? [
    { session_id: "s", data: "not json" },
    { session_id: "s", data: JSON.stringify({ tokens: "wrong" }) },
    { session_id: "s", data: JSON.stringify({ tokens: { input: 7 } }) }] : [], close: () => {} }
  const rows = loadBase(fake as never, FROM, TO)
  expect(rows.steps).toHaveLength(1)
  expect(rows.steps[0].tokens.input).toBe(7)
})
it("skips the rows a forked session copied from its parent, keeps its own", async () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-lens-")); dirs.push(dir)
  const path = join(dir, "opencode.db"); createFixtureDb(path)
  const w = new DatabaseSync(path)
  // Forked from ses_r1 at T0 + 20h, and also its child so a scoped load of the tree reaches it:
  // the copied rows predate the fork, the own ones follow it
  w.exec(`insert into session_v2 values ('ses_f', 'ses_r1', 'ses_r1', 'p1', 'orchestrator', 'Fork', ${T0 + 20 * H}, ${T0 + 21 * H})`)
  w.exec(`insert into session_v2 values ('ses_f2', null, 'ses_r1', 'p1', 'x', 'Fork no time', null, null)`)   // creation time unknown: its rows stay
  const tk = (t: number) => `{"tokens":{"input":11,"output":0,"reasoning":0,"cache":{"read":0,"write":0}},"time":{"created":${t}}}`
  w.exec(`insert into session_message values ('mf1', 'ses_f', 'assistant', ${T0 + 5 * H}, '${tk(T0 + 5 * H)}')`)      // copied before the fork
  w.exec(`insert into session_message values ('mf2', 'ses_f', 'assistant', ${T0 + 25 * H}, '${tk(T0 + 25 * H)}')`)    // its own
  w.exec(`insert into session_message values ('mf3', 'ses_f2', 'assistant', ${T0 + 5 * H}, '${tk(T0 + 5 * H)}')`)
  w.exec(`insert into session_message values ('mf4', 'ses_f', 'user', ${T0 + 6 * H}, '{"text":"copied prompt"}')`)                        // copied prompt
  w.exec(`insert into session_part values ('pf1', 'ses_f', 'tool', ${T0 + 6 * H}, '{"name":"shell","state":{"content":[{"type":"text","text":"copied"}]}}')`)   // copied tool
  w.close()
  const db = await openReadonly(path)
  const steps = loadBase(db, FROM, TO).steps
  expect(steps.filter((s) => s.sessionId === "ses_f")).toEqual([{ sessionId: "ses_f", time: T0 + 25 * H, agent: "orchestrator", model: "?", provider: "?", tokens: { input: 11, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 } }])
  expect(steps.filter((s) => s.sessionId === "ses_f2")).toHaveLength(1)   // the fork with unknown creation time keeps its row
  expect(loadItems(db, FROM, TO).filter((i) => i.sessionId === "ses_f")).toEqual([])
  const scoped = loadBase(db, FROM, TO, "ses_r1")                     // the guard holds on a scoped load too
  expect(scoped.steps.filter((s) => s.sessionId === "ses_f").map((s) => s.time)).toEqual([T0 + 25 * H])
  expect(loadItems(db, FROM, TO, scoped.sessionIds).filter((i) => i.sessionId === "ses_f")).toEqual([])
  db.close()
})
it("measures a tool by the text of its result, and reads a system message as a notice", () => {
  const fake = {
    all: (sql: string) => sql.includes("session_part")
      ? [
        { session_id: "s", time_created: 10, data: JSON.stringify({ name: "shell", state: { status: "completed", input: { command: "c".repeat(500) }, content: [{ type: "text", text: "o".repeat(300) }] } }) },
        { session_id: "s", time_created: 20, data: JSON.stringify({ name: "read", state: { status: "completed", input: {}, content: [{ type: "file", mime: "image/png", name: "a.png", uri: "data:image/png;base64," + "A".repeat(9_000) }, { type: "text", text: "t".repeat(40) }] } }) },
        { session_id: "s", time_created: 30, data: JSON.stringify({ name: "grep", state: { status: "completed", input: {}, output: "old ".repeat(25) } }) },
      ]
      : sql.includes("system")
        ? [{ session_id: "s", time_created: 15, data: JSON.stringify({ text: "i".repeat(120), description: "Instructions updated" }) }]
        : [],
    close: () => {},
  }
  const items = [...loadItems(fake as never, 0, 100)].sort((a, b) => a.time - b.time)
  expect(items).toEqual([
    { sessionId: "s", time: 10, kind: "tool", name: "shell", size: 300 },
    { sessionId: "s", time: 15, kind: "notice", name: "", size: 120 },
    { sessionId: "s", time: 20, kind: "tool", name: "read", size: 40 },
    { sessionId: "s", time: 30, kind: "tool", name: "grep", size: 100 },
  ])
})
