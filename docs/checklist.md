# Checks

## Probe (2026-12-08/09)

Viability probe on an isolated OpenCode instance (v2.4.6), real database opened
read-only. Work files lived under `/tmp/opencode/` (probe-config, probe-data,
probe-home, probe-tui, probe-loc, plus probe JSON/log files); nothing but this
file entered the repository. The teardown of 2026-12-09 removed them all
(below).

Server-half results:

- Driver that worked: **bun:sqlite** (`ok: true`); `node:sqlite` `DatabaseSync`
  also available (`"function"`).
- Sessions in the real DB: **3394** at probe time, read-only (3395 by the
  raw-serve retest of 2026-12-09 — the DB simply grew).
- RPC registration: **worked** (`ctx.rpc.register` is a `function`,
  `rpcRegistered: true`).
- HTTP answer of the ping call: `{"output":{"pong":true,"sessions":3394}}` —
  three calls in the probe (two `location` values), rechecked unchanged by the
  controller on 2026-12-09.
- Plugin load and `setup` were seen on every location boot (the probe log
  shows each location boot and each plugin reload) — for Task 7: cache the
  session count; it does not refresh per call.
- Terminal half: **proven** — see "Human step" below.

Step 7 decision (closed 2026-12-09): both open questions of spec section 11
are answered positively — the server half reads the database and registers
RPC, and the terminal half calls it (`hasRpc: "function"`, `pong: true`).
Task 7 keeps both drivers, `bun:sqlite` first and `node:sqlite` as the
fallback (measured above). The plan stays as written; no plan B; tasks 9–11
unchanged.

Human step (closed 2026-12-09). The owner ran, in a plain terminal (record —
**not to be run**: the probe HOME no longer exists; without it the terminal
targets the default port of the managed service, the owner's real service):

```text
cd /tmp && HOME=/tmp/opencode/probe-home XDG_DATA_HOME=/tmp/opencode/probe-data \
  opencode
```

opened the command palette, ran "Probe RPC", and
`/tmp/opencode/usage-lens-probe-tui.json` read:

```json
{"hasRpc":"function","result":{"pong":true,"sessions":3394}}
```

What the next tasks need (established in the probe instance — its log and its
debug log — and in the source of the terminal at tag v2.4.6, 2026-12-09):

- A terminal started with `--server <url>` needs `OPENCODE_PASSWORD` (the
  owner's `--server` attempt of 2026-12-09 failed on the password demand).
  Under the isolated HOME, a terminal started without `--server` uses the
  managed service by itself (`opencode service status` under that HOME prints
  its URL).
- The terminal did not load the probe plugin while its package.json had `name`
  and `exports`: it resolves the entry of a local directory as the bare
  specifier `<name>/tui` through node_modules, finds nothing, and marks the
  plugin `unsupported` without a log line. With `exports` removed
  (package.json reduced to `{ "type": "module" }`, `tui.tsx` at the root) the
  terminal loaded the plugin and ran `setup` (debug log: "plugin operation
  completed … stage=setup … plugin=usage-lens-probe:tui"). Source at tag
  v2.4.6: packages/tui/src/plugin/context.tsx, packages/plugin/src/source.ts,
  packages/plugin/src/host.ts.
- The palette command did not appear until the keymap layer had
  `mode: "global"`: the palette is another input mode.
- "plugins=15" in "plugin reconciliation completed" counts the built-ins
  only; the probe loaded with the count still at 15.
- `opencode plugin add` accepts only npm or Git specifiers (seen in the probe
  log); for a package with only a terminal part it installs it into the npm
  cache and adds it to `cli.json`. Ruling for tasks 2, 11 and 12: the real
  plugin is tested from a Git specifier.

Plugin module rules (observed):

- No top-level `await` in a plugin module: the import then fails silently
  (observed once, server probe 2026-12-08); async work belongs in `setup`.
- A `plugin` entry in `opencode.json` must be a directory (a file path → WARN
  "configured plugin path must be a directory").
- The `plugins/` configuration directory loads files by itself (the probe used
  only that).

Where plugins actually ran (observed, 2026-12-08/09):

- In the probe runs, plugin load and `setup` were first seen inside a booted
  location of the **managed service** (a server started with the
  `--service` flag), which CLI commands spawn on demand (the terminal was
  never run during the probe; the owner's terminal run of 2026-12-09 also
  connected to this service).
- A raw `opencode serve --port` hosts the RPC too — proven 2026-12-09 (below).
  Earlier wording ("a bare serve does not load plugins", "cannot host the
  RPC") was overreach: no request had ever gotten past authentication on a
  raw serve. In the one location boot observed: the first request that boots
  the location loads the plugin and answers `rpc.unavailable` (`setup` ran
  during that request); later requests answered normally.

Isolation recipe (record of what the probe used — complete before the FIRST
isolated command):

- `HOME=/tmp/opencode/probe-home`. The source at the tag reads
  `XDG_CONFIG_HOME` (packages/util/src/global-roots.ts:7), and the
  configuration lives in `$HOME/.config/opencode` when the variable is
  unset.
- `XDG_DATA_HOME=/tmp/opencode/probe-data` (the instance's own DB and logs).
- `HOME=/tmp/opencode/probe-home opencode service set port 49399` (writes the
  probe config's `service.json`), **before** anything else: under the real HOME it
  would rewrite the real service's registry — the `service.json` under that
  HOME (`~/.config/opencode/service.json`) — and without the port move
  an isolated CLI targets the default managed-service port —
  **the owner's real service**. Near-miss on 2026-12-08,
  22:59:46Z–23:00:07Z (probe log lines 15–20): the probe CLI tried to start
  its managed service on the default port and failed on collision (the error names the
  real service's pid and port); the three `plugin list` runs of 22:59 ran
  under the real HOME and were served by the real service, read-only. The
  port move ended it.
- The probe plugin read the real database of the owner
  (`~/.local/share/opencode/opencode.db`, opened `readonly`).

RPC over HTTP (observed):

- `POST /api/rpc/{rpcID}/{method}` with body envelope `{"input": { ... }}`
  (schema `Rpc.Input`, `additionalProperties: false`); a call without the
  envelope answered `rpc.invalid_input` ("Expected object" — observed once in
  the probe).
- The saved OpenAPI marks the `location` query parameter **optional**. The
  probe's successful calls passed `--param location=<dir>`; one early call
  without it answered `rpc.unavailable` (observed once in the probe) — keep
  passing it, but "required" is not established.
- The call that was made (record of 2026-12-09 — **not to be run**: the probe
  HOME and data directory were removed on 2026-12-09, and `opencode api` run
  outside an isolated HOME sends the request to the owner's real service,
  which does not have this RPC. The isolation prefix is what kept it off
  that service: the service was found through `HOME`.):

  ```text
  cd /tmp && HOME=/tmp/opencode/probe-home XDG_DATA_HOME=/tmp/opencode/probe-data \
    opencode api POST /api/rpc/usage-lens-probe/ping --param location=/tmp -d '{"input":{}}'
  ```

- Plain `curl` was rejected 401 on every standard header tried
  (`Authorization: Bearer` and plain, `x-opencode-password`, `x-api-key`).
  `opencode api --server <url>` with `OPENCODE_PASSWORD=<password the server
  prints>` authenticated the raw serve (the single `--server` attempt on the
  managed service failed on the password; success there came from dropping
  `--server`).

Raw-serve retest (2026-12-09): a raw serve was started on host 127.0.0.1,
on a port of its own, under the probe HOME and data directory; authenticated call with
`location=/tmp/opencode/probe-loc` (throwaway dir, never an owner project).
First call: `rpc.unavailable` while the probe JSON was rewritten (`setup` ran
in the same second, `sessions: 3395`); second and later calls, including a
different `location`: `{"output":{"pong":true,"sessions":3395}}`. The raw
serve was stopped afterwards (by port).

Teardown (done 2026-12-09, by the controller): the probe service was stopped —
identified as the pid of the probe service, verified three ways (the environment of the
process, the listener on the port of the probe, and the `pid` in
`/tmp/opencode/probe-home/.local/state/opencode/service.json`) — and every
probe file and directory under `/tmp/opencode/` was removed, including the
empty `/tmp/opencode/empty-cfg/` created during the probe at 22:59 UTC. The
teardown did not touch the owner's real service (its own pid and port).
Standing advice: a service is identified by its port or by its state file,
never by a pattern over the command lines.

## On the real machine

Unlike the rest of this file, the commands in this section are meant to be
run — by the owner, on his machine, against his own OpenCode. Written for
OpenCode 2.4.6; the owner's configuration has `autoupdate`, which moved his
OpenCode to 2.5.0 on 2026-12-09 at 06:23: every run recorded below was on
2.5.0.

### Install

`opencode plugin add` accepts an npm name or a Git specifier and nothing else
(no tarball, no `file://`, no bare path). An install from Git packs the
committed tree.

**Published on 2026-12-10.** The package is on the registry of npm as
`opencode-usage-lens`: the install is `opencode plugin add
opencode-usage-lens`. What follows is how it was tested before that,
from a Git path; the registry does not meet it.

**The test ran from a bench copy, not from this repository.** The install
from the repository failed on 2026-12-09 (`NpmInstallFailedError: … git dep
preparation failed`): for a Git dependency, npm runs a nested `npm install`
whenever the package declares a `build` or a `prepare` script, and this
package declares both, so that an install compiles the bundles by itself.
Inside OpenCode that nested command failed: it reached the CLI of OpenCode,
which refused the flags of npm. The bench copy is the committed tree plus
the two bundles already built and a `package.json` without those scripts.
The controller rebuilds it from the committed head with a script of his
own, kept out of the published tree. `/tmp` is wiped at every reboot
(2026-12-09, 14:54): after one the copy is built again before an update.
Until then the plugin keeps loading from the cache of OpenCode; at that
boot the service logged one warning, "failed to check plugin update", and
loaded the plugin all the same.

```bash
opencode plugin add "git+file:///tmp/opencode/usage-lens-bench"
```

The command writes the specifier into `~/.config/opencode/opencode.json`,
key `plugins`, and installs the package with its peers into
`~/.cache/opencode/npm/`. Restart the terminal of OpenCode after the
install. One package, two parts: the terminal loads the page through the
entry `./tui`, the server part through `.`.

After a fix: it is committed, the bench copy is rebuilt
(with the script of the controller), then the new build is loaded (a
second `plugin add` answers that the package is already configured and
returns the cached copy; `plugin remove` leaves the cache; the update
prints "No plugin updates available" when nothing changed). Restart the
terminal after the update:

```bash
opencode plugin update "git+file:///tmp/opencode/usage-lens-bench"
```

`plugin update` answers "Plugin is not configured" while the service is
still booting the location of the directory it runs in. Seen once, on
2.5.0, from the home directory (2026-12-09, 15:18): the log of the service
shows its plugins loaded milliseconds after that answer. Run it from a
directory where a terminal of OpenCode is open, or run it again.

To take the package out (the cache keeps its copy; restart the terminal
afterwards — the open terminal keeps the page):

```bash
opencode plugin remove "git+file:///tmp/opencode/usage-lens-bench"
```

The owner ran that `plugin remove` before `opencode plugin add
opencode-usage-lens`, on 2026-12-10: with two entries the plugin would
load twice (not verified on a host).

If the page does not appear, check the build in the cache: the path
`~/.cache/opencode/npm/git-usage-lens-*/<timestamp>/node_modules/usage-lens/dist/`
must exist and hold `tui.js` and `server.js`; after an update the newest
timestamp is the one in use. If the page says "This terminal
cannot reach the server plugin.", press `r` once, then conclude: the first
request to a location that has just booted can answer `rpc.unavailable`,
and the page retries once after 300 ms.

### The list

The command "Usage" of the palette opens the page. Typed into the prompt,
`/usage-lens` offers the page in the completion of the prompt, and the
page opens when its row is chosen (`/usage` alone is a command of
OpenCode that opens its own dialog). The palette opens with `ctrl+p`
unless it was rebound. The first answer runs against a budget of 5 seconds
("Reading the last 7 days…" shows meanwhile). Past half of it the sources
are skipped, and "What entered the context" says "not computed for this
period"; past the whole of it the page says "The report took too long.
Try a shorter period." only when the sources were skipped too. Date
and observation next to each line:

- [ ] `/usage-lens` opens the page (title "usage"; sections "Tokens by agent",
      "Tokens by model", "Largest conversations", "What entered the context",
      "What every request carries", "Cost to start a session",
      "What to do"); `esc` goes back; the palette lists "Usage". — date,
      observation:
- [ ] Left and right change the period (switcher `24 h / 7 d / 30 d`); the
      totals change with it. — date, observation:
- [ ] Left and right change the period also after the page was scrolled. —
      date, observation:
- [ ] On 30 days, "What entered the context" shows figures, not "not
      computed for this period". — date, observation:
- [ ] "What every request carries" shows its line, its note, a bar and
      its rows, and under a row its items. Every row has a color of its
      own, in the bar and in its name. The names of the files of
      instructions are visible. — date, observation:
- [ ] Under "Skills list" stand the heaviest skills, each with an
      approximate sign, and "+N more". With no catalog to read, the row
      has no items and no number. — date, observation:
- [ ] Press `h`: the names of the files become codes, and the section does not
      go back to "measuring…". — date, observation:
- [ ] Press `r`: the section says "measuring…" and comes back with new
      figures. — date, observation:
- [ ] Change the period: the section is measured again, and nothing of the
      period before stays in it. — date, observation:
- [ ] Open the page inside a session: the section is measured on the agents of
      that conversation. — date, observation:
- [ ] `h` hides titles and folder names; `h` again shows them. — date,
      observation:
- [ ] `r` recalculates: "recalculating…" shows, then a new time in the line
      of the state. The time has a resolution of one minute, so press `r`
      after the minute under the title has changed. — date, observation:
- [ ] The footer of the home screen shows no count of usage-lens. —
      date, observation:
- [ ] Light theme and dark theme: the text is readable in both (the change
      runs from the palette; no key). — date, observation:
- [ ] A terminal of 80 columns: one column; of 140: two. — date, observation:
- [ ] In two columns, "What to do" stands on the left, under "Cost to
      start a session". — date, observation:
- [ ] A terminal of 240 columns or more: the page takes the whole width,
      the footer of the keys starts at its left edge, a bar has 20 cells. —
      2026-12-14, rendered without a terminal (the test renderer of OpenTUI
      on Bun 1.3.14, a build of this change, an invented report): at 240 × 80
      the page runs from column 3 to 238 and the footer starts at column 3;
      at 340 a name of four or five characters stands 117 to 119 blank cells
      from its first figure.
- [ ] A long title or name is cut and the figures stay in place. — date,
      observation:
- [ ] A period with no steps (optional: it needs an instance of its own;
      skip it): zeros, no advice, no error. — date, observation:
- [ ] At 80 columns and 24 rows, with the keyboard only, "What to do" is
      reachable at the bottom of the page. — date, observation:
- [ ] The report of 30 days: how long it takes, and whether an overlay of
      reconnection shows. — date, observation:
- [ ] From inside a session, open the page with `/usage-lens`, press `esc`,
      and write down where you land (the page you came from). — date,
      observation:
- [ ] Press `h` on a session opened from a subdirectory, or on another machine: the
      files of instructions under "What every request carries" are codes there too. —
      date, observation:
- [ ] Open the page where no agent has a prompt of its own: the row "Agent prompt" is
      absent, and the base prompt stands under "OpenCode instructions". — date,
      observation:
- [ ] With the server of OpenCode stopped, open the page: "measuring…" ends within
      about fifteen seconds and the rest of the page stands; `r` brings the figures
      back once it answers. — date, observation:
- [ ] Note how long a cold measure takes on this machine (the band appears after the
      report). — date, observation:

The error of a missing database is held by the tests (`test/service.test.ts`,
`test/entry.test.ts`, `test/view.test.ts`); it cannot be produced on a
running OpenCode — the server part reads the environment of the service,
not that of the terminal, and a service started with the variable set
fails on its own database, because OpenCode opens that same variable for
itself.

### The sizes behind the share of each skill

"What every request carries" splits the tokens of "Skills list" among
the skills by the size of each entry of the catalog, so the figure of a
skill is an estimate and carries the approximate sign. The two sizes
were counted in characters, not in tokens: the fixed text of the list
is three sentences and its two tags, 433 characters with the newlines
that join them; an entry adds 85 characters for the tags, the
indentation and the newlines of its five lines, on top of its own id,
name and description. First counted as 435 on 2026-12-14 in the binary
of OpenCode 2.5.1 on the machine of the owner; counted again on
2026-12-15 from the source of the host at tag v2.5.1 — the template of
the list lives in `packages/core/src/skill/instructions.ts`, not in
`context-usage.ts`: three sentences of 73, 71 and 248 characters, the
tags `<available_skills>` and `</available_skills>` of 18 and 19
characters, and the 4 newlines that join them — 433 together, which
reproduces the rendered list of that template exactly, entry by entry,
with the 85 of an entry. They replace two guesses, of 400 and 60.

The fifteen seconds of the two calls: measured on 2026-12-15 by the
review, on its harness, with a local server that never answers; the
lens gave up after 15,017 ms on Node 24.14 and 15,008 ms on
Bun 1.2.21; on the page the wait ended at 15.6 s and the rest of the
page stood.

### Parity

The controller compared the plugin loader with the query of
`opencode stats --days 7` on the same window of the real database, opened
read-only, on 2026-12-09 at 03:59 (window from 2026-12-03 00:00:00): the five
counters agree exactly — input 46 344 589, output 2 538 697, reasoning
7 552 835, cache read 1 524 594 048, cache write 0. The loader holds 5 871
steps with tokens, the query 5 892 rows; the 21 more are steps still running,
without tokens. The forked sessions are left out by both. No compaction usage
event in that window.

The two are not compared directly: `--days 7` counts seven calendar days from
local midnight six days back; the page counts the last 168 hours.

What remains for the owner: one run of the real command. His figures will
differ from the five above — his window ends when his command runs, and
the database has grown since — and the comparison is the controller's:
paste the output in the conversation, and the controller repeats the
comparison on that range.

```bash
opencode stats --days 7 --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["range"], d["tokens"])'
```

A difference above 0.5 % stops the publication until it is explained.

### To write down

The owner pastes his results in the conversation; the controller writes
them into this section, under the date of the run, and commits them.

### Run of 2026-12-09 (owner)

Installed from the bench copy (the committed head 3c16529, bundles built on
it; updated the same day with c66a223). The page opened. The owner pasted
its text at 7 days and the answer of `opencode stats --days 7 --json`, and
answered six questions with "all correct": the keys (left, right, `h`
twice, `r`, `esc`), the two counts in the footer of the home screen, the
two columns visibly separated, one column at 80, the light theme readable,
and the codes after `h`. In the text he pasted, the rows of the two tables
of shares add up to the header, and four recommendations show.

Every step of that day ran on OpenCode 2.5.0. Later he loaded two more
builds: 15:29, with the keys of scroll; 16:08, with the bars and the
colors. What he saw in them is written here when he reports it.

Parity on the window of his command (2026-12-03 00:00:00 to 2026-12-09
12:18:43): the loader gives input 51 530 193, output 2 907 619, reasoning
8 741 775, cache read 1 802 639 680, cache write 0, over 7 002 steps with
tokens: equal to the command, counter by counter. Nothing to explain under
the rule of the 0.5 %.

Seen in his text and fixed after the run (c66a223): two figures of the
sources printed all their decimals.

Asked for by the owner after the run: no decimals in the footer of the home
screen (done in a3603d2; not yet seen by him); colors and charts on the
page (bars and colors, approved by him the same day; on its way).

Not reported in this run: the report of 30 days with its sources (the time
it takes, an overlay of reconnection), the keyboard alone at 80×24, `esc`
from inside a session, the period with no steps, the dark theme, a long
title or name cut, the entry "Usage" of the palette, what `r` shows while
it recalculates. The keys of scroll and the return of `esc` were not in
the build he ran.

### Run of 2026-12-10 (owner)

Installed from the registry of npm: `plugin remove` of the bench copy,
then `opencode plugin add opencode-usage-lens` (about 00:05). The owner
reports "it works". Read by the controller: a generation of
`opencode-usage-lens@latest` in the cache at 00:05:39, its bundle of
the page of the size of the head (42 073 bytes); the service loaded it
at 00:05:40 and at 00:32:47; the log holds no error of the plugin since
the install (one failure of the CLI the evening before, at 23:40: an
`add` under the name the registry had refused). The tarball of the
registry holds the five files of the build of the repository, identical
byte for byte; and in an empty directory `npm install --ignore-scripts
opencode-usage-lens@0.1.0` brings the package with its three peers.

### Run of 2026-12-15 (owner)

Before the release of 0.3.0. Installed from the bench copy, built from
`main` at `7c4bd82` that day. The owner tried the page in his terminal,
on OpenCode 2.5.1 (its log says 2.5.1 since 2026-12-09), and reports
that all is correct. Changed after what he saw on the days before: the
band "What every request carries", too narrow inside a column; two rows
of one color in its bar; the row "Code Mode and MCP", which said
nothing to him and is "OpenCode instructions"; and the keys of the
footer, now in bold and without dots, the same from the home screen as
from a session. The lines of the list above were not ticked one by one.
The one output of the band he pasted is of 2026-12-11: 8.23k tokens in
every request and 2.14m in the period (a million read "m" until
0.3.0), measured on 4 agents, 100.0 % of the steps.

### Run of 2026-12-16 (owner)

The branch of #6, `feat/6-provider-per-step`, from the bench copy built
on `6dcee2b`. It keeps the provider of the model of each step, and the
page does not change. The owner tried the plugin in his terminal and
reports that it works. No figure was pasted from this run, and the
parity with `opencode stats` was not run again.
