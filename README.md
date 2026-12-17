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

The prices are on by default. To turn them off, give the entry of the
plugin its `options` in the same key:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{ "package": "opencode-usage-lens@latest", "options": { "prices": false } }]
}
```

With `prices` false the page shows no cost.

The line of the cut under the heaviest file of instructions has a
setting of its own, `standing.target`. To set it, add `standing` to the
`options` of the entry of the plugin:

```jsonc
{ "package": "opencode-usage-lens@latest", "options": { "standing": { "target": 10000 } } }
```

The target is the tokens to which the heaviest file of instructions is
cut in that line; absent, or anything but a number above zero, it is
10 000.

## What it shows

The header holds the total tokens, the steps, the conversations and the
sub-agents, the share that is cache re-read, and the spend of the last 5
hours with its rate an hour. Below it: tokens by agent and by model, the
five largest conversations, what entered the context by source (an
estimate, marked with an approximate sign), what starting a session
costs per agent, and up to five recommendations, each with its figure
and its setting. Inside a session, also: what every request carries
whatever the conversation (the prompt of the agent, the files of
instructions, the tools, the skills, the instructions of OpenCode
itself), measured by OpenCode on one session per agent and broken down
into the items of each row (the share of a skill is an estimate from the
size of its entry in the catalog, marked the same way). The section also
says what carrying its tokens costs at list price: at the cached price,
which is what applies from the second step on, and at the uncached one,
which is the ceiling. Its note names the models that priced the agents
measured, and the agents that have no price. Unless every agent measured
has a price, the line of the section and each row such an agent carries
keep their tokens and show no dollars. When the heaviest file of
instructions weighs more than the target and has a price, a line under
it says what cutting it to the target would save in the period. On all
sessions the section is not drawn. With the prices on, the default, the
split sits at 116 columns on the report the page was measured with
(2026-12-16); with the prices off, or when the catalog of models did not
answer, at 100. It moves with the widest cell of dollars. The split was
rendered, and the bands of the bars and its movement are computed from
the layout of the page.

The page also says what the tokens cost. The header carries a line with
what the period cost at list price. The tables by agent and by model,
the five largest conversations and "What entered the context" carry what
each row costs at list price, in a column headed `price`, drawn when
one of their rows has a cost; a row without a price leaves its cell
there empty, not `$0.00`. In "What entered the context", the dollars are
the cost of the re-reads of the source. The advice about re-reads, in
"What to do", ends with the dollars it speaks of, at list price, when
every source carries its price. The price is the one OpenCode resolves
for the model under the provider of the step: the one set in the
configuration of the user first, otherwise the one of models.dev. When
that provider does not sell the model by the token, as a subscription
does not, the price is the one of the maker: the same model under the
provider whose id is the longest that heads the id of the provider of
the step at a hyphen and sells it by the token (`zai-coding-plan` takes
the price of `zai`). The maker is read from every provider of the
catalog of OpenCode, active or not: `zai` does not need to be
configured. A price of zero is not read as a price. It is the price of
today: one that changed during the period is not rebuilt. A model that
nobody sells by the token, neither under the provider of the step nor
under its maker, has no price: its tokens are counted apart, and the
line of the header says which part of the tokens has none; when no model
of the period has one, the line says that instead of a figure. When the
catalog did not answer, it says so and no table carries the column. On a
plan that does not bill per token, the figure is a weight, not a bill.

Opened from inside a session, the page starts on that conversation
(its root session and sub-agents) over the last 24 hours, with `all`
for the whole session; opened from the home screen, it starts on all
sessions over the last 24 hours.

Keys in the page: left and right change the period (24 hours, 7 days,
30 days, plus `all` in a session), `s` switches between this session
and all sessions, up, down, page up, page down, home and end scroll
(also `k` and `j`, as in a session), `h` hides the titles, the names of
the folders and the paths of the files of instructions, `r` recalculates
and `esc` goes back to the screen you came from.

## How it works

It reads the database of OpenCode read-only. It sends nothing to the
model and writes nothing into the conversation. For the cost, the server
part asks OpenCode for the catalog of its models and, for the price of
the maker, reads the providers that are not configured, changing nothing
in them; the plugin reads no file of configuration and bundles no price
list. Inside a session, for what every request carries, the page also
asks OpenCode for its own measurement of the context of one session per
agent (without the text of that context) and for the list of skills.
That answer carries the content and the path of every skill; the page
keeps only their id, their name, their description and their
`autoinvoke` flag. When the terminal and the server run on the same
machine, as in the ordinary install, nothing leaves the machine; with a
remote server the report travels to the terminal as the rest of the data
of OpenCode does. The page shows the titles and the folder names of the
five largest conversations and, under each file of instructions, its
folder and its name; `h` hides them. Built for OpenCode 2.5.0; it ran on
2.5.1 on 2026-12-15.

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