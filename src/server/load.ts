// The loader: rows of the OpenCode database into the rows `compute` takes
// (spec 4.1, What is read). A row that cannot be read is skipped, never fails the report.
import type { ItemRow, Rows, SessionRow, StepRow } from "../shared/compute"
import type { ReportSession } from "../shared/contract"
import type { Db, Row } from "./driver"

// A counter that is not a finite number is 0: a missing counter must not turn
// a sum into NaN.
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0)
const numOrNull = (v: unknown): number | null => (typeof v === "number" ? v : null)
const str = (v: unknown): string => (typeof v === "string" ? v : "")
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null)

// Parse the `data` JSON column; null when it is missing or does not parse.
function parseData(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null
  try { return obj(JSON.parse(raw)) } catch { return null }
}

// `id`, with `#variant` unless the variant is the default; `?` without a model.
export function modelKey(model: { id: string; variant?: string } | undefined): string {
  if (!model || typeof model.id !== "string" || model.id === "") return "?"
  return model.variant && model.variant !== "default" ? `${model.id}#${model.variant}` : model.id
}

// The provider of the model, as the message names it; `?` without one. The
// report does not read it yet: the price of a token depends on it (#6).
export function modelProvider(model: { id?: unknown; variant?: unknown; providerID?: unknown } | undefined): string {
  return model && typeof model.providerID === "string" && model.providerID !== "" ? model.providerID : "?"
}

// A forked session (fork_session_id set) copies its parent's rows, tokens
// included, with their original times; rows older than the fork are the
// parent's history and must not count again. A row without a session, or a
// fork whose creation time is unknown, is read as today.
const FORK_GUARD = (row: string) =>
  `(s.fork_session_id is null or s.time_created is null or ${row}.time_created >= s.time_created)`

// Sessions, steps and compactions of the window `[from, to)` (without a
// `from`, only before `to`). The time of a step is `data.time.created`, else
// the column, else 0; the agent falls back to the agent of the session, then
// `?`. Sessions returned: those with steps or compactions in the window,
// plus every ancestor — or, with a `sessionId`, the whole conversation tree
// of that session, its rows only, and `session` set to the root of the tree.
export function loadBase(db: Db, from: number | null, to: number, sessionId?: string): Rows & { session?: ReportSession; sessionIds?: ReadonlySet<string> } {
  const names = new Map<string, string>()
  for (const r of db.all("select id, worktree from project")) {
    const seg = str(r.worktree).replace(/[\\/]+$/, "").split(/[\\/]/).pop()  // last path segment, on / and \ (Windows)
    names.set(str(r.id), seg || "?")                                  // last path segment of worktree
  }
  const projectName = (projectId: string) => names.get(projectId) ?? "?"
  const sessions: SessionRow[] = []
  const byId = new Map<string, SessionRow>()
  for (const r of db.all("select id, parent_id, project_id, agent, title, time_created, time_updated from session_v2")) {
    const s: SessionRow = {
      id: str(r.id), parentId: r.parent_id == null ? null : str(r.parent_id),
      projectId: str(r.project_id), agent: str(r.agent), title: str(r.title),
      timeCreated: numOrNull(r.time_created), timeUpdated: numOrNull(r.time_updated),
    }
    if (s.id !== "") { sessions.push(s); byId.set(s.id, s) }
  }
  // The window on `session_message`: the lower bound only when there is one.
  const window = from !== null ? "m.time_created >= ? and m.time_created < ?" : "m.time_created < ?"
  const timeParams = from !== null ? [from, to] : [to]
  if (sessionId !== undefined) {
    const tree = treeOf(byId, sessionId)
    if (!tree) return { sessions: [], steps: [], items: [], compactions: [], projectName, sessionIds: new Set(), session: { id: sessionId, title: "", project: "", projectId: "" } }
    const ids = [...tree.ids]
    const inTree = ids.map(() => "?").join(", ")
    const steps = stepsOf(db.all(`select m.session_id, m.data, m.time_created from session_message m left join session_v2 s on s.id = m.session_id where m.type = 'assistant' and m.session_id in (${inTree}) and ${window} and ${FORK_GUARD("m")}`, [...ids, ...timeParams]), byId)
    const compactions: { sessionId: string; time: number }[] = []
    for (const r of db.all(`select m.session_id, m.time_created from session_message m left join session_v2 s on s.id = m.session_id where m.type = 'compaction' and m.session_id in (${inTree}) and ${window} and ${FORK_GUARD("m")}`, [...ids, ...timeParams])) {
      compactions.push({ sessionId: str(r.session_id), time: num(r.time_created) })
    }
    return {
      sessions: ids.map((id) => byId.get(id)!), steps, items: [], compactions,
      projectName, sessionIds: tree.ids,
      session: { id: tree.root.id, title: tree.root.title, project: projectName(tree.root.projectId), projectId: tree.root.projectId },
    }
  }
  const steps = stepsOf(db.all(`select m.session_id, m.data, m.time_created from session_message m left join session_v2 s on s.id = m.session_id where m.type = 'assistant' and ${window} and ${FORK_GUARD("m")}`, timeParams), byId)
  const compactions: { sessionId: string; time: number }[] = []
  for (const r of db.all(`select m.session_id, m.time_created from session_message m left join session_v2 s on s.id = m.session_id where m.type = 'compaction' and ${window} and ${FORK_GUARD("m")}`, timeParams)) {
    compactions.push({ sessionId: str(r.session_id), time: num(r.time_created) })
  }
  const kept = new Set<string>()
  const wanted: SessionRow[] = []
  for (const id of new Set([...steps, ...compactions].map((r) => r.sessionId))) {
    for (let cur = id; cur !== "" && !kept.has(cur); cur = byId.get(cur)?.parentId ?? "") {
      const s = byId.get(cur)
      if (!s) break
      kept.add(cur); wanted.push(s)
    }
  }
  return {
    sessions: wanted, steps, items: [], compactions,
    projectName,
  }
}

// The steps of the assistant rows the caller fetched; a row that cannot be
// read is skipped.
function stepsOf(rows: Row[], byId: Map<string, SessionRow>): StepRow[] {
  const steps: StepRow[] = []
  for (const r of rows) {
    const d = parseData(r.data)
    const tokens = obj(d?.tokens)
    if (!d || !tokens || typeof tokens.input !== "number" || !Number.isFinite(tokens.input)) continue
    const cache = obj(tokens.cache) ?? {}
    const sessionId = str(r.session_id)
    const created = obj(d.time)?.created
    steps.push({
      sessionId,
      time: typeof created === "number" && Number.isFinite(created) ? created : num(r.time_created),
      agent: str(d.agent) || byId.get(sessionId)?.agent || "?",
      model: modelKey(d.model as { id: string; variant?: string } | undefined),
      provider: modelProvider(d.model as { providerID?: unknown } | undefined),
      tokens: { input: tokens.input, output: num(tokens.output), reasoning: num(tokens.reasoning), cacheRead: num(cache.read), cacheWrite: num(cache.write) },
    })
  }
  return steps
}

// The conversation of one session: the root found by walking `parent_id`
// (same walk as `resolveRoots`: a missing parent or a cycle stops it) and
// every descendant of that root. Null when the session is unknown.
function treeOf(byId: Map<string, SessionRow>, sessionId: string): { root: SessionRow; ids: Set<string> } | null {
  if (!byId.has(sessionId)) return null
  let root = sessionId
  const walked = new Set([root])
  for (;;) {
    const parent = byId.get(root)?.parentId
    if (parent == null || !byId.has(parent)) break
    if (walked.has(parent)) { root = parent; break }
    root = parent
    walked.add(parent)
  }
  const children = new Map<string, string[]>()
  for (const s of byId.values()) {
    if (s.parentId === null) continue
    const list = children.get(s.parentId) ?? []
    list.push(s.id)
    children.set(s.parentId, list)
  }
  const ids = new Set<string>()
  const stack = [root]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (ids.has(id)) continue                                        // a cycle joins what it already holds
    ids.add(id)
    stack.push(...children.get(id) ?? [])
  }
  return { root: byId.get(root)!, ids }
}

// A `<background-result kind="...">` tag inside a message: kind "subagent"
// is the result of a sub-agent; any other kind is a tool item named by its
// kind (the host writes subagent, shell, codemode, image and video); a tag
// without a kind is a tool named "background".
function backgroundResult(text: string): { kind: ItemRow["kind"]; name: string } {
  const kind = /<background-result\s[^>]*?kind="([^"]*)"/.exec(text)?.[1]
  if (kind === undefined) return { kind: "tool", name: "background" }
  return kind === "subagent" ? { kind: "subagent-result", name: "" } : { kind: "tool", name: kind }
}

// The insertions of the window `[from, to)` (without a `from`, all before
// `to`); with `sessionIds`, only theirs — an empty set answers nothing at
// all. Prompts, sub-agent results and notices from `user` / `synthetic` /
// `system` messages (size = length of `data.text`, rows without text
// skipped), tools from `session_part` (size = the text of the result: the
// `text` blocks of `state.content`, plus a string `state.output` of an older
// shape; the arguments count 0 — the model generated them and the context
// growth already leaves them out).
export function loadItems(db: Db, from: number | null, to: number, sessionIds?: ReadonlySet<string>): ItemRow[] {
  const ids = sessionIds ? [...sessionIds] : undefined
  if (ids !== undefined && ids.length === 0) return []
  const inM = ids ? ` and m.session_id in (${ids.map(() => "?").join(", ")})` : ""
  const inP = ids ? ` and p.session_id in (${ids.map(() => "?").join(", ")})` : ""
  const windowM = from !== null ? "m.time_created >= ? and m.time_created < ?" : "m.time_created < ?"
  const windowP = from !== null ? "p.time_created >= ? and p.time_created < ?" : "p.time_created < ?"
  const timeParams = from !== null ? [from, to] : [to]
  const items: ItemRow[] = []
  for (const r of db.all(`select m.session_id, m.type, m.data, m.time_created from session_message m left join session_v2 s on s.id = m.session_id where m.type in ('user', 'synthetic', 'system')${inM} and ${windowM} and ${FORK_GUARD("m")}`, [...(ids ?? []), ...timeParams])) {
    const d = parseData(r.data)
    if (!d || typeof d.text !== "string") continue
    const row = { sessionId: str(r.session_id), time: num(r.time_created), size: d.text.length }
    if (d.text.includes("<background-result")) items.push({ ...row, ...backgroundResult(d.text) })
    else items.push({ ...row, kind: r.type === "user" ? "prompt" : "notice", name: "" })
  }
  for (const r of db.all(`select p.session_id, p.data, p.time_created from session_part p left join session_v2 s on s.id = p.session_id where p.type = 'tool'${inP} and ${windowP} and ${FORK_GUARD("p")}`, [...(ids ?? []), ...timeParams])) {
    const d = parseData(r.data)
    if (!d) continue
    const state = obj(d.state)
    let size = 0
    if (Array.isArray(state?.content)) {
      for (const b of state.content) { const block = obj(b); if (block?.type === "text") size += str(block.text).length }
    }
    if (typeof state?.output === "string") size += state.output.length
    items.push({ sessionId: str(r.session_id), time: num(r.time_created), kind: "tool", name: str(d.name), size })
  }
  return items
}
