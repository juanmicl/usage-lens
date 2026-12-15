# Contributing

Issues and pull requests are welcome. usage-lens is a few days old, and
most of what it has came from what its first users asked for.

## Before you build

- A bug, a wrong number, something missing: open an issue. Say what you
  did, what you saw, the output of `opencode --version`, your terminal
  and your system.
- A new feature, or another behaviour: open an issue first and say what
  you want to see. Wait for an answer before you write code, so the work
  goes where the project is going.
- A pull request that fixes an issue, or does what was agreed in one:
  go ahead.

## To develop

The tests run on Node 24; Node 22.13 is the floor.

    npm install
    npm test
    npm run check
    npm run build

## What a pull request meets

- `npm test`, `npm run check` and `npm run build` pass.
- A fix and a feature bring their test, and the test was seen failing
  first.
- One logical change per commit, with a conventional subject (`feat:`,
  `fix:`, `test:`, `docs:`), in English.
- No title of a conversation, no folder and no path of yours in a
  fixture: invented ones.
- The page keeps every figure and every column from 80 columns to the
  widest terminal (240 and beyond), and `h` hides every title, folder
  and path that the page shows.

Pull requests written with an AI agent are welcome. Review and test what
you send as if you had written it.

The rules the project works by are in [AGENTS.md](AGENTS.md), and they
hold for people too.

## To try a change inside OpenCode

An install from Git fails inside OpenCode while `package.json` declares
`build` and `prepare`, so try your change from a copy without them. The
clone takes what is committed: commit your change first.

```sh
git clone file://$PWD /tmp/usage-lens-try && cd /tmp/usage-lens-try
npm install && npm run build
node -e 'const fs=require("fs");const p=JSON.parse(fs.readFileSync("package.json"));for(const k of ["build","prepare","prepublishOnly"])delete p.scripts[k];fs.writeFileSync("package.json",JSON.stringify(p,null,2)+"\n")'
git add --force dist package.json && git commit -m "try"
opencode plugin add "git+file:///tmp/usage-lens-try"
```

Restart OpenCode. Take the copy out afterwards with
`opencode plugin remove "git+file:///tmp/usage-lens-try"`.

## Releases

The owner releases: a version on npm, a tag and a GitHub release
together. A pull request does not need to care about it.
