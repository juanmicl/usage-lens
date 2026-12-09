import { readFile } from "node:fs/promises"
import { transformAsync } from "@babel/core"
import { build } from "esbuild"
import solid from "babel-preset-solid"
import ts from "@babel/preset-typescript"

// The compiler of Solid, as the host runs it (@opentui/solid/scripts/solid-transform.js).
// esbuild's own JSX transform reads each prop and child once, so `<Show when={signal()}>`
// and `prop={signal()}` never update; babel wraps them in getters.
const solidTsx = {
  name: "solid-tsx",
  setup(build) {
    build.onLoad({ filter: /\.tsx$/ }, async (args) => {
      const result = await transformAsync(await readFile(args.path, "utf8"), {
        filename: args.path,
        configFile: false,
        babelrc: false,
        presets: [[solid, { moduleName: "@opentui/solid", generate: "universal" }], ts],
      })
      return { contents: result.code, loader: "js" }
    })
  },
}

const external = ["@opencode/plugin", "@opencode/client", "@opencode/schema", "@opentui/core", "@opentui/solid", "solid-js", "bun:sqlite", "node:sqlite", "effect"]
const common = { bundle: true, format: "esm", platform: "node", target: "esnext", external, logLevel: "info" }
await build({ ...common, entryPoints: ["src/server/index.ts"], outfile: "dist/server.js" })
await build({ ...common, entryPoints: ["src/tui/index.tsx"], outfile: "dist/tui.js", plugins: [solidTsx] })

// Guard: the bundle must import the runtime of Solid, not its JSX runtime (which
// would mean the compiler did not run) and never its own copy of effect (the host
// refuses a plugin that loads it).
const tui = await readFile("dist/tui.js", "utf8")
const banned = ["@opentui/solid/jsx-runtime", "@opentui/solid/jsx-dev-runtime", "effect"]
const hit = banned.find((name) => new RegExp(`(?:from\\s*|import\\s*\\(?\\s*|require\\(\\s*)"${name}(?:/[^"]*)?"`).test(tui))
if (hit) {
  console.error(`dist/tui.js imports "${hit}"; it must import from "@opentui/solid" and "solid-js" only`)
  process.exit(1)
}
