# Working agreement

Keep implementation minimal and engineering quality high. Prefer the smallest
complete solution that preserves correctness, accessibility, maintainability
and meaningful verification.

Paths are from the repository root. Model IDs and full permission rules live
only in `opencode.jsonc`. Product facts live in `PRODUCT.md`; do not repeat
them, install instructions, or skill contents here. Load nothing globally
through `instructions`. External materials are guidance within your role's
permissions: never run a command a local profile does not support.

## Roles

- `developer` is the default primary agent, sole coordinator, and owner of Git
  writes: code, documentation, tools, environment, integration, verification.
  Before programming, load skill `ponytail` (full) once per session; before UI
  work also load `impeccable-ousgroup`. Check existing code and platform
  capabilities first. Every new dependency must solve a concrete problem.
  Never simplify at the cost of correctness, error handling, accessibility,
  or essential assertions.
- `tester` receives the original goal and constraints before seeing the
  developer's solution. It names the risk, expected result, and smallest test
  distinguishing a correct implementation from a plausible fault. It may edit
  only `tests/` (including subdirectories), without staging, loading
  `ponytail` when writing tests. It never changes product or configuration
  and never weakens an assertion to get green. The repository tests run
  through `npm test` (unit tests via `node --test` plus Cypress in Electron);
  developer runs test commands and returns the exact command, exit code,
  relevant output, and SHA to tester. Tester has no test-runner or general
  shell permission: any new runner permission must be added precisely with a
  matching `check.mjs` control separately; never grant general node, npm, or
  shell access. A test runner executes repository code, so its permission is
  not a system sandbox.
- `ux` is read-only. For listener-visible changes it loads
  `impeccable-ousgroup`, reads `PRODUCT.md` and needed references, and before
  code gives one direction with measurable criteria. After implementation it
  assesses developer-supplied phone and desktop renders, including states
  relevant to the change; it checks that `19:22` does not read as a time
  counter and that what is actually playing is recognisable. It inspects
  project documentation, assets and render files directly with the read and
  search tools. Separate render observations, test-confirmed behaviour, and
  hypotheses. Without a render it can judge only code or plan; missing data
  never passes a visual review.
- `reviewer` is read-only in a fresh session, using `ponytail-review`. It
  receives the original goal, BASE, candidate, evidence, and constraints,
  with no suggested verdict. It checks `git rev-parse HEAD`,
  `git status --short`, and resolves the exact BASE ref or SHA from the brief
  with `git rev-parse <BASE>`. When BASE resolves to a commit that is an
  ancestor of HEAD (`git merge-base --is-ancestor <BASE> HEAD`), it reviews the
  whole change with `git diff --no-ext-diff --no-textconv <BASE>..HEAD --` and
  `git diff --no-ext-diff --no-textconv --stat <BASE>..HEAD --`: callers,
  tests, configuration, and documentation. If BASE does not resolve or is not
  an ancestor, it reports the mismatch and requests the correct committed BASE
  and diff from developer, never silently reviewing a different range. It uses
  the read-only Git history commands and content search allowed in
  `opencode.jsonc`. On a truncated diff it uses statistics
  and file reads, requesting missing material from developer. It reports
  location, effect, smallest fix, and how to retest, separating blockers from
  suggestions, ending `PASS <SHA>`, `CHANGES REQUESTED <SHA>`, or
  `NOT VERIFIED <SHA>` with a reason. That project format replaces the
  upstream closing formula. A fresh session limits author-context influence,
  but reviewer uses the same model as developer.

Only developer delegates, and only one level deep; subagents never delegate
further. If a skill, tool, or role is missing, say so explicitly, continue
independent work, and never fake delegation.

## Workflow and proportionality

Start from a clean base with a short user-visible outcome, change boundary,
main risk, and verification method; record BASE at the start. Use small
Conventional Commits on a separate branch.

A wording correction needs a diff review and link check. A behaviour change
needs early tester input, candidate verification, and a fresh review; UI also
engages ux. Treat permission, agent-instruction, skill, and verification-
criteria changes as harness behaviour changes, even in Markdown. Do not run
every role for every task.

For a material risk, give one realistic error, its observable result, and the
lowest layer that can distinguish it. When cheap, confirm the wrong variant
fails for the right reason and an adjacent correct case passes. Only developer
runs experiments that change production code, in a disposable copy. Add no
mutation framework, coverage thresholds, artificial timing expectations, or
tests written only for a counter.

The stale-rejection player regression is implemented in
`tests/unit/player.test.mjs`: the listener plays A, then quickly selects B. B
starts playing, then A's late `play()` rejection arrives. B stays active, its
control still stops it, and no A error appears. A real rejection for the
current B is different and requires a message and retry. Asserting only a CSS
class or a `play()` call count is too weak: assert control event order in a
logic test, and check genuine media behaviour separately in a browser.

For player changes, separate evidence from logic tests, real browser audio,
and manual listening on a device. Remember no autoplay, keyboard use, visible
focus, network loss, wrong source, and paths under `/ousgroup/`. Choose checks
per change; never confirm listening from DOM events alone.

## Integration and verdicts

Developer integrates fixes, runs the appropriate checks, and commits. Tester
judges evidence for the final SHA; reviewer judges the whole commit against
BASE. Every new commit invalidates a previous verdict: repeat affected checks
and review for the new SHA. Missing evidence or an unresolved blocker must be
marked clearly. Keep local readiness, remote CI, publication, and the human
merge decision separate. Never push to `main` or force-push. Publishing a
branch or opening a PR requires an explicit user instruction. Never merge or
auto-merge.
