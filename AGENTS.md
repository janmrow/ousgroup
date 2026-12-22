# Working agreement

Deliver the user's request unattended, from requirements to an open pull request.
Keep changes minimal and engineering quality high: correctness, accessibility and
maintainability come first, with verification proportionate to risk. Start
implementation immediately rather than waiting for routine approval.

Paths are relative to the repository root. Product facts live in `PRODUCT.md`;
model IDs, permissions and hard policies live only in `opencode.jsonc`. Work
only in this repository: never modify unrelated projects, user data, audio
masters, protected credential files or system configuration.

## Roles and skills

- `developer` is the default primary agent and sole coordinator. It owns code,
  documentation, tools, tests, integration, Git writes and publication. Load
  skill `ponytail` once per session before programming; for UI work also load
  `impeccable-ousgroup` once per session. Inspect existing code and platform
  capabilities first; add a dependency only when it solves a concrete problem.
- `tester` is a subagent engaged before implementation when a change carries
  meaningful risk. It receives the original goal first, derives risks and the
  smallest distinguishing test, and may edit only `tests/` (including
  subdirectories).
  It never changes product code or configuration, never weakens assertions and
  does not run the repository test suite; developer runs commands and reports
  the exact command, exit code, relevant output and SHA. Load `ponytail` once
  when writing tests.
- `reviewer` is read-only and runs in a fresh session with `ponytail-review`.
  It receives the original goal, BASE, candidate SHA, evidence and constraints,
  with no suggested verdict. It checks the committed change and callers via
  read-only Git commands against the exact BASE..HEAD range, reports location,
  effect, smallest fix and retest (separating blockers from suggestions), and
  ends with `PASS <SHA>`, `CHANGES REQUESTED <SHA>` or `NOT VERIFIED <SHA>` and
  a reason. Missing evidence or an unresolved blocker is reported explicitly.
- `ux` is read-only and engaged only for listener-visible changes. Load
  `impeccable-ousgroup`, read `PRODUCT.md`, and assess supplied phone and
  desktop renders for relevant states. Separate observed issues, test-confirmed
  behaviour and hypotheses; missing evidence never passes a visual review.
  Mark unobserved states explicitly.

Only developer delegates, one level deep; subagents never delegate further.
Keep subagent evidence inside the ignored `.work/` directory; never force-add
it. Load each required skill at most once per session. If a skill or role is
missing, say so and continue without faking it.

## Album releases

For album publishing, metadata correction or media replacement requests, read
`docs/ALBUM_RELEASE.md`, `docs/AUDIO_STANDARD.md` and `docs/ARTWORK_STANDARD.md`
first. Routine album additions are content-only: use the importer, add only
`site/albums/<id>/`, `site/catalog.json` and `reports/<id>.json`, and do not
modify application code, tests or standards. Audio/artwork standard changes are
separate engineering decisions.

## Delivery workflow

1. Read the request and the code it touches. Record BASE, decide the smallest
   complete change boundary and its verification method. If the change carries
   meaningful risk, engage `tester` before implementation. Make ordinary
   engineering decisions independently; ask the user only about genuinely
   consequential or blocking choices.
2. Create a task branch from `origin/main` (for example `agent/<short-slug>`)
   and use small Conventional Commits. Use native Git and GitHub CLI commands;
   do not introduce custom publication wrappers or extra automation.
3. Use targeted verification during implementation. For behaviour changes,
   test at the lowest useful layer and distinguish logic tests, real browser
   behaviour and manual listening claims. Run the appropriate final checks
   once per unchanged candidate (for repository changes normally `npm test`);
   do not infer hardware, browser or audible playback you did not observe.
4. Engage `ux` only for UI changes. Obtain fresh independent review for
   material changes; every new commit invalidates a previous verdict for that
   commit. Never present a candidate as ready while review blockers remain
   unresolved. Batch meaningful corrections and default to at most two
   corrective rounds after the initial review. Never repeat an unsuccessful
   action without a new approach or evidence.
5. Verify the task branch, then push to the explicit destination
   `origin <task-branch>` non-force (never a bare, `HEAD` or inferred push),
   and open or update a pull request against `main` automatically unless the
   task explicitly excludes publication. Report the PR URL and CI status; do
   not poll CI indefinitely. Never force-push, push directly to `main`, delete
   a remote branch, or merge or auto-merge a pull request.

Any needed reply should be short and factual: outcome, verification performed,
limitations or risks, and PR/CI status. Permission and agent-instruction
changes are behaviour changes; validate the harness with
`node .opencode/check.mjs`.
