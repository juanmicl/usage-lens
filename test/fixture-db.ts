import { DatabaseSync } from "node:sqlite"
import { TO, T0, fixtureRows } from "./rows"
export function createFixtureDb(path: string): void {
  const rows = fixtureRows()
  const db = new DatabaseSync(path)
  db.exec("create table project (id text primary key, worktree text)")
  db.exec("create table session_v2 (id text primary key, parent_id text, fork_session_id text, project_id text, agent text, title text, time_created integer, time_updated integer)")
  db.exec("create table session_message (id text primary key, session_id text, type text, time_created integer, data text)")
  db.exec("create table session_part (message_id text, session_id text, type text, time_created integer, data text)")
  const insProject = db.prepare("insert into project values (?, ?)")
  insProject.run("p1", "/home/u/code/alpha/"); insProject.run("p2", "/home/u/code/beta")
  const insSession = db.prepare("insert into session_v2 values (?, ?, ?, ?, ?, ?, ?, ?)")
  for (const s of rows.sessions) insSession.run(s.id, s.parentId, null, s.projectId, s.agent, s.title, s.timeCreated, s.timeUpdated)
  const insMsg = db.prepare("insert into session_message values (?, ?, ?, ?, ?)")
  rows.steps.forEach((s, i) => insMsg.run(`m${i}`, s.sessionId, "assistant", s.time, JSON.stringify({
    tokens: { input: s.tokens.input, output: s.tokens.output, reasoning: s.tokens.reasoning, cache: { read: s.tokens.cacheRead, write: s.tokens.cacheWrite } },
    agent: s.agent, time: { created: s.time }, model: { id: s.model.split("#")[0], providerID: "prov", variant: s.model.includes("#") ? s.model.split("#")[1] : "default" } })))
  insMsg.run("mc", "ses_r1", "compaction", T0 + 10 * 3_600_000, "{}")
  insMsg.run("mrunning", "ses_r1", "assistant", T0 + 40 * 3_600_000, JSON.stringify({ agent: "orchestrator", time: { created: T0 + 40 * 3_600_000 } }))   // no tokens: still running
  insMsg.run("mlate", "ses_r1", "assistant", TO, JSON.stringify({ tokens: { input: 5, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: TO }, model: { id: "late", providerID: "p", variant: "default" } }))   // at the exclusive end
  insMsg.run("mu", "ses_r1", "user", T0 + 5.5 * 3_600_000, JSON.stringify({ text: "x".repeat(200) }))
  const tag = '<background-result kind="subagent">'
  insMsg.run("ms", "ses_r1", "synthetic", T0 + 4 * 3_600_000, JSON.stringify({ text: tag + "y".repeat(800 - tag.length) }))
  const insPart = db.prepare("insert into session_part values (?, ?, ?, ?, ?)")
  for (const it of rows.items.filter((i) => i.kind === "tool")) {
    insPart.run(`pm_${it.name}_${it.sessionId}`, it.sessionId, "tool", it.time, JSON.stringify({ name: it.name, state: { status: "completed", input: { command: "ls" }, content: [{ type: "text", text: "x".repeat(it.size) }], metadata: {} } }))
    insPart.run(`px_${it.name}_${it.sessionId}`, it.sessionId, "text", it.time, JSON.stringify({ type: "text", text: "not a tool" }))
  }
  db.close()
}
