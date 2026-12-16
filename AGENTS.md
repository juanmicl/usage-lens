# AGENTS.md: usage-lens

You are an AI coding agent working on usage-lens. Read this file before
you touch code, and keep it current: when a change makes a line here
false, fix it in the same session. The owner decides what is released
and what is published; you handle code, tests, docs, and the steps of a
release that he hands to you.

## What it is

usage-lens is a plugin for OpenCode 2: a `/usage-lens` page that shows
which agent, conversation and source spends the tokens, and what to do
about it. The page also shows what the tokens cost at list price. The
package is
`opencode-usage-lens` on npm (the registry refused the name
`usage-lens`: too close to an existing package). Not built by the
OpenCode team.

## Layout

    src/shared/        the RPC contract and the computation: pure TypeScript, its own types, nothing from the SDK at run time
    src/server/        the server part: registers the RPC and reads the database of OpenCode, read-only
    src/tui/           the terminal part: the page, and the lens that calls
                       the server and OpenCode
    test/              vitest: the computation, the loader, the service, the entry, and the helpers and texts of the terminal

## Rules

1. Tests stay green: `npm test`, `npm run check` and `npm run build`
   pass before every commit. A fix and a feature come with their test,
   and the test is seen failing first.
2. The bundle of the terminal (`dist/tui.js`) imports `@opentui/solid`
   and `solid-js` only, and no plugin module has a top-level `await`:
   the build refuses the first, and OpenCode fails to load the second.
3. Docs stay true: every number comes from a dated run, written in
   the checklist, which is not published. A claim that was never
   measured is not made.
4. Nothing new without a dated need: an issue, or a request from someone
   who will use it. Issues are the roadmap: what more than one user
   asks for goes first, and none waits more than a day for an answer.
5. No personal data in a committed file: no title of a conversation, no
   folder and no path of the owner. Fixtures use invented ones
   (`/home/u/code/alpha`).
6. An agent publishes nothing: not npm, not a push of `main`, not a
   post, not a listing. Each of those is the word of the owner, each
   time. An agent works on a branch of its own and hands it over.
7. The page loses no figure and no column from 80 columns to the widest
   terminal (240 and beyond), in both themes; `h` hides every title,
   folder and path that the page shows.
8. The OpenCode of the owner is never touched: a probe runs in an
   instance of its own (the recipe is in the checklist), and a
   process is found by its port or by its state file, never by a
   pattern over the command lines.
9. Under `/tmp/opencode` an entry goes only after reading its time and
   searching its name in the configuration and in the log: a name that
   looks like ours proves nothing.

## Releasing

A version on npm, a tag and a GitHub release are made together: never
one without the other two. (`0.1.0` and `0.2.0` went out without a tag
or a release; both were given them on 2026-12-11.)

The owner releases, in this order:

1. On `main`, with a clean tree: `npm run check && npm test && npm run build`.
2. `npm version minor -m "chore: release %s"` for a feature, `patch` for
   a fix: it commits the version and tags `vX.Y.Z`.
3. `npm publish` (it asks for his second factor).
4. `npm view opencode-usage-lens version` answers the new version.
5. `git push --follow-tags`.
6. `gh release create vX.Y.Z --title vX.Y.Z --notes-file <file>`: three
   to six lines, the same that go into a post.
7. Whoever asked for the change is told, in the issue.

An agent may run 1, 4, 5 and 6 when the owner says so, and it writes the
notes; never 2 or 3 on its own. A user who installed
`opencode-usage-lens@latest` gets the new version by himself.

Before a release the owner tries the branch from a copy built from the
committed tree, because an install from Git fails inside OpenCode while
`package.json` declares `build` and `prepare`.

## Conventions

- TypeScript. Commits: conventional (`feat:`, `fix:`, `test:`, `docs:`,
  `chore:`, `refactor:`), present tense, English, one logical change;
  the files are added by name, never with `git add -A`.
- Code, comments and documents in English. A code comment says only the
  why.
- Where the design lives, on the machine of the owner and ignored by
  git: `docs/superpowers/` (the specification, with its dated amendments,
  the plans, and the checklist: what was measured and when, how to probe
  safely, and the steps the owner runs on his machine) and `.superpowers/`
  (the ledger of the work). Read the specification before a change of
  design. They are not published.
