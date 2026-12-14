# usage-lens

A `/usage-lens` page for OpenCode: which agent, conversation and source
spends the tokens, and what to do about it. Not built by the OpenCode
team.

![usage](docs/usage.gif)

## Install

```sh
opencode plugin add opencode-usage-lens@latest
```

The command writes the package into the configuration of OpenCode by
itself (`~/.config/opencode/opencode.json`, key `plugins`); there is
nothing to edit by hand. With `@latest`, OpenCode checks for updates on
startup and every 24 hours and reloads new versions automatically; if
you installed the bare name (`opencode-usage-lens`), update manually
with `opencode plugin update`. Restart the terminal and choose "Usage"
in the palette of commands, or type `/usage-lens`.

## What it shows

The header holds the total tokens, the steps, the conversations and the
sub-agents, the share that is cache re-read, and the spend of the last 5
hours with its rate an hour. Below it: tokens by agent and by model, the
five largest conversations, what entered the context by source (an
estimate, marked with an approximate sign), what every request carries
whatever the conversation (the prompt of the agent, the files of
instructions, the tools, the skills, the instructions of OpenCode
itself), measured by OpenCode on one session per agent and broken down
into the items of each row (the share of a skill is an estimate from
the size of its entry in the catalog, marked the same way), what
starting a session costs per agent, and up to five recommendations, each
with its figure and its setting. The footer of the home screen shows the
tokens of the last 24 hours and of the last 5 hours.

Opened from inside a session, the page starts on that conversation
(its root session and sub-agents) over the last 24 hours, with `all`
for the whole session; opened from the home screen, it starts on all
sessions over the last 24 hours.

Keys in the page: left and right change the period (24 hours, 7 days,
30 days, plus `all` in a session), `s` switches between this session
and all sessions, up, down, page up, page down, home and end scroll
(also `k` and `j`, as in a session), `h` hides the titles, the names of
the folders and the paths of the files of instructions, `r` recalculates
and `Esc` goes back to the screen you came from.

## How it works

It reads the database of OpenCode read-only. It sends nothing to the
model and writes nothing into the conversation. For what every request
carries, the page also asks OpenCode for its own measurement of the
context of one session per agent (without the text of that context) and
for the list of skills. That answer carries the content and the path of
every skill; the page keeps only their id, their name, their
description and their `autoinvoke` flag. When the terminal and the
server run on the same machine, as in the ordinary install, nothing
leaves the machine; with a remote server the report travels to the
terminal as the rest of the data of OpenCode does. The page shows the
titles and the folder names of the five largest conversations and,
under each file of instructions, its folder and its name; `h` hides
them. Built for OpenCode 2.5.0; it ran there on 2026-12-09.

## Development

The tests ran on Node 24; vitest 5 declares Node 22.12, 24 and 26
(`node:sqlite` needs 22.13 or later).

```sh
npm install
npm test
npm run build
```

## Licence

MIT.
