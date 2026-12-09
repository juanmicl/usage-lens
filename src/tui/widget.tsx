// The two counts in the footer of the home screen.
import type { Plugin } from "@opencode/plugin/tui"
import { Show, createSignal, onCleanup, onMount, type JSX } from "solid-js"
import type { Summary } from "../shared/contract"
import { createLens } from "./client"
import { widgetText } from "./view"

const REFRESH_MS = 5 * 60 * 1000
// The first call can come while the server plugin is still loading: a
// failure is tried again fifteen seconds later, not five minutes later.
const RETRY_MS = 15 * 1000

export function Widget(props: { context: Plugin.Context }): JSX.Element {
  const [summary, setSummary] = createSignal<Summary | undefined>(undefined)
  const lens = createLens(props.context.client, props.context.location?.directory)
  onMount(() => {
    // One call at a time, and each one sets the next: five minutes after an
    // answer, fifteen seconds after a failure. The cycle ends with the widget.
    let timer: ReturnType<typeof setTimeout> | undefined
    let alive = true
    const refresh = () => {
      lens.summary().then(
        (s) => {
          // The answer may land after the widget is gone: nothing is shown, and nothing is asked again.
          if (!alive) return
          setSummary(s)
          timer = setTimeout(refresh, REFRESH_MS)
        },
        () => {
          // A count that could not be read is not shown.
          if (!alive) return
          setSummary(undefined)
          timer = setTimeout(refresh, RETRY_MS)
        },
      )
    }
    refresh()
    onCleanup(() => {
      alive = false
      clearTimeout(timer)
    })
  })
  return (
    <box flexShrink={0}>
      <Show when={summary()} keyed>
        {(s: Summary) => <text fg={props.context.theme.text.muted}>{widgetText(s)}</text>}
      </Show>
    </box>
  )
}
