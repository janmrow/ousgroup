# OusGroup

OusGroup is an independent music project whose first release is the album `19:22` (`19:22` is the title, not a running time).

## Current state

This repository currently contains only the OpenCode harness: configuration, local
skills, product context, instructions, and a local check. There is no application,
player, audio, artwork, or published page yet.

The working artist designation is `Tech`, kept exactly as supplied and still to be
confirmed before publication. No genre, biography, date, authorship, artwork,
track count, or track titles are confirmed.

## Planned

A future static album page is planned for GitHub Pages under
`/ousgroup/`: static HTML and CSS, JavaScript modules, and native audio, reached
from a link on a phone or computer with no account needed to start listening.
That work does not exist yet and must not be assumed from this harness.

## Requirements and use

- OpenCode V2 (verified with 2.6.4) with OpenCode Go configured
- Node.js 24 for the local check

From the repository root:

```sh
node .opencode/check.mjs
opencode
```

The local check validates the effective role permissions, hard policies,
provider restriction, model catalog, and pinned skill paths. Routine local
inspection, editing, Git inspection and commits, checks and project scripts,
local development servers, and project media/archive tooling are pre-approved
in `opencode.jsonc`; external directories, publishing, destructive Git
operations, protected secret files, and privilege escalation remain
approval-gated or hard-denied. These rules are guardrails, not an OS sandbox:
allowed shell commands and content search still run with your user's access.
OpenCode reloads project configuration and skills live; use `/reload` if an
open session does not pick up a change, and note that changing `default_agent`
applies to new sessions.

Starting `opencode` here uses `developer` as the default agent; no plugins,
home-directory skill copies, or manual agent switching are needed. Try one
no-code-change delegation check, for example:

> Ask tester to derive risks and the smallest distinguishing test for a planned
> playback change, and ask ux to assess a supplied render — without editing
> product code.

See [AGENTS.md](AGENTS.md), [PRODUCT.md](PRODUCT.md), and
[opencode.jsonc](opencode.jsonc).

## Sources and licences

- Ponytail 5.4.0 — DietrichGebert/ponytail
  `c01848810e995f356b91dfcf5d1d24fa8c5dda67`: `ponytail` and `ponytail-review`
  skills, used unmodified; the shared MIT licence in
  `.opencode/skills/ponytail/LICENSE` covers both skills.
- Impeccable 4.13.16 — pbakaus/impeccable
  `e27f603ee6259fd7a7bc1429b9006a1bb3f16bca`: selected references only
  (`mode-persuade`, `operate`, `craft-floor`, plus `LICENSE` and `NOTICE.md`)
  behind the local `impeccable-ousgroup` profile; no engine, hooks, commands,
  server, or detectors are installed.

Updating a skill means a deliberate replacement from a new pinned SHA after
reviewing the diff and re-running `node .opencode/check.mjs`.

The MIT licence in the root `LICENSE` covers OusGroup code. External materials
retain their own licences. This repository grants no licence to music or
artwork, none of which is included yet.
