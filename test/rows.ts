import type { Rows, StepRow } from "../src/shared/compute"
export const T0 = 1_700_000_000_000
export const H = 3_600_000
export const NOW = T0 + 72 * H
export const FROM = NOW - 168 * H
export const TO = NOW
export const M = { main: "glm-5.4#max", flash: "glm-5.3-flash", old: "old#max" }
export const step = (sessionId: string, h: number, agent: string, ctx: number, output: number, model: string, cacheRead = 0): StepRow =>
  ({ sessionId, time: T0 + h * H, agent, model, provider: "prov", tokens: { input: ctx - cacheRead, output, reasoning: 0, cacheRead, cacheWrite: 0 } })
export function fixtureRows(): Rows {
  return {
    sessions: [
      { id: "ses_r1", parentId: null, projectId: "p1", agent: "orchestrator", title: "Root one", timeCreated: T0 + H, timeUpdated: T0 + 30 * H },
      { id: "ses_c1", parentId: "ses_r1", projectId: "p1", agent: "fixer", title: "Child one", timeCreated: T0 + 2 * H, timeUpdated: T0 + 3 * H },
      { id: "ses_r2", parentId: null, projectId: "p2", agent: "orchestrator", title: "Root two", timeCreated: T0 + H, timeUpdated: T0 + 3 * H },
      { id: "ses_old", parentId: null, projectId: "p1", agent: "old-agent", title: "Old root", timeCreated: T0 - 120 * H, timeUpdated: T0 + H },
    ],
    steps: [
      step("ses_r1", 1, "orchestrator", 1000, 100, M.main),
      step("ses_r1", 2, "orchestrator", 2000, 200, M.main),
      step("ses_r1", 5, "orchestrator", 3000, 300, M.main),
      step("ses_r1", 6, "orchestrator", 3500, 100, M.main),
      step("ses_r1", 30, "orchestrator", 4000, 300, M.main, 1000),
      step("ses_r1", 71, "orchestrator", 110, 10, M.main),
      step("ses_c1", 2, "fixer", 500, 50, M.flash),
      step("ses_c1", 3, "fixer", 700, 70, M.flash),
      step("ses_r2", 1, "orchestrator", 440, 40, M.flash),
      step("ses_r2", 2, "orchestrator", 660, 60, M.flash),
      step("ses_r2", 2.5, "orchestrator", 900, 100, M.flash),
      step("ses_old", 1, "old-agent", 9000, 0, M.old),
    ],
    items: [
      { sessionId: "ses_r1", time: T0 + 1.5 * H, kind: "tool", name: "shell", size: 600 },
      { sessionId: "ses_r1", time: T0 + 1.7 * H, kind: "tool", name: "read", size: 300 },
      { sessionId: "ses_r1", time: T0 + 4 * H, kind: "subagent-result", name: "", size: 800 },
      { sessionId: "ses_r1", time: T0 + 5.5 * H, kind: "prompt", name: "", size: 200 },
      { sessionId: "ses_c1", time: T0 + 2.5 * H, kind: "tool", name: "skill", size: 150 },
      { sessionId: "ses_r2", time: T0 + 1.5 * H, kind: "tool", name: "shell", size: 180 },
    ],
    compactions: [{ sessionId: "ses_r1", time: T0 + 10 * H }],
    // cast for strict tsc: a string key into a literal object
    projectName: (id) => ({ p1: "alpha", p2: "beta" } as Record<string, string>)[id] ?? "?",
  }
}
