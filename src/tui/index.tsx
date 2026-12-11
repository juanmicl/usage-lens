// The terminal part: the page, the widget of the footer and the command
// that opens the page. Each registration stands on its own, so one that
// fails costs a toast and nothing else.
import type { Plugin } from "@opencode/plugin/tui"
import { UsagePage } from "./page"
import { Widget } from "./widget"

const ID = "usage-lens:tui"

type Route = ReturnType<Plugin.Context["ui"]["router"]["current"]>

// One registration, one toast: "usage-lens: <what failed>".
function register(context: Plugin.Context, what: string, run: () => void) {
  try {
    run()
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    context.ui.toast.show({ variant: "error", message: `usage-lens: ${what} (${reason})` })
  }
}

const plugin: Plugin.Definition = {
  id: ID,
  async setup(context) {
    // Where Esc goes back to: the route the reader was on when the command
    // opened the page. It is copied at once, the router exposing a mutable
    // store. Without one, Esc goes to the home screen.
    let origin: Route | undefined
    const back = () => context.ui.router.navigate(origin ?? { type: "home" })
    register(context, "the page could not be registered", () =>
      context.ui.router.register({
        name: "usage",
        render: (input) => {
          const raw = input.data?.sessionId
          const sessionId = typeof raw === "string" && raw.length > 0 ? raw : undefined
          return <UsagePage context={context} back={back} sessionId={sessionId} />
        },
      }),
    )
    register(context, "the footer widget could not be registered", () =>
      context.ui.slot({ append: "home.footer.status", render: () => <Widget context={context} /> }),
    )
    register(context, "the command /usage-lens could not be registered", () =>
      context.ui.slot({
        append: "app",
        render: () => {
          register(context, "the command /usage-lens could not be registered", () =>
            // "global": the palette lists a command only while it is reachable, and the palette is itself a mode.
            context.keymap.layer(() => ({
              mode: "global",
              commands: [
                {
                  id: "usage-lens.open",
                  title: "Usage",
                  description: "Who spends the tokens, and what to do about it",
                  palette: true,
                  slash: { name: "usage-lens" },
                  run: () => {
                    // Opened again from the page itself: the route it came from stays.
                    const current = context.ui.router.current()
                    if (current.type === "plugin" && current.id === ID) return
                    origin = { ...current }
                    const sessionId = current.type === "session" ? current.sessionID : undefined
                    context.ui.router.navigate({ type: "plugin", id: ID, name: "usage", data: sessionId ? { sessionId } : undefined })
                  },
                },
              ],
            })),
          )
          return null
        },
      }),
    )
  },
}

export default plugin
