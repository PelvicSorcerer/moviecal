# Agent Workflow Contract

This repository is prepared for issue-by-issue agent execution. Read this file first, then confirm current work-item state in Linear before changing code.

## Where work comes from

**Linear is the authoritative control plane** for work-item state, priority, acceptance criteria, dependencies, and agent delegation. GitHub remains authoritative for source control, branches, PRs, CI, code review, and releases. See `docs/governance/linear-information-architecture.md` for the full workspace design and the source-of-truth boundaries between Linear, GitHub, and this repository.

- **Dispatcher-driven work:** the local dispatcher (`docs/operators/local-execution.md`) picks up Linear issues in workflow state `Ready for Agent` that are delegated to it, provisions an isolated git worktree, and runs a worker (Claude Code or Codex — see `docs/operators/worker-routing.md`) against it. You do not need to self-select work from a shared queue; if you were started by the dispatcher, your assignment is already in your brief.
- **The backlog is automated.** `Ready for Agent` is filled by the dispatcher's promote pass (MOV-129), not by hand: every cycle it moves `Backlog` (and relation-`Blocked`) issues that meet the readiness contract — not `human-only`, a non-empty acceptance-criteria section, a non-empty Testing Expectations section, all `blocks`-relations resolved — into `Ready for Agent`. `blocks` relations plus the dispatcher's preflight do all sequencing. There is **no** per-issue human promotion step. To keep a specced issue out of the automated flow, park it in `Spec Ready` (the manual hold); the promoter never touches that state. See `docs/operators/local-execution.md` §Automated promotion.
- **Local-first execution.** Linear owns desired lifecycle state; GitHub owns delivered state. The Mac dispatcher is the only enabled implementation adapter, and every local issue must carry `execution:mac` **and** be delegated to `moviecal-dispatcher` before it can start. Linear Coding Sessions are isolated in **Deferred Linear cloud execution option** and remain `Icebox`; they never block local delivery. Loops may enrich intake and Agent Sessions may add low-latency presentation/steering, but manual/Triage intake, the promoter, polling/comments, and GitHub reconciliation remain complete without either. See `docs/governance/hybrid-execution-architecture.md`.
- **Direct assignment:** a human may hand you a specific Linear issue or task directly, outside the dispatcher. Read the issue, confirm its acceptance criteria and Testing Expectations are current, and proceed.
- **Claude project threads:** work may also arrive through Adam's Claude project threads (cloud threads, or Remote Control on the Mac) instead of the dispatcher. The dispatcher stays supported; this bullet only describes the other route.
  - The Linear issue is still the control plane. Read it, confirm its acceptance criteria and Testing Expectations are current, and put `Linear: MOV-NNN` in the PR.
  - One issue per thread and one PR per issue. Branch from `master` as `agent/**`. When every file the PR changes is under `ios/` or `docs/`, name the branch `agent/ios/MOV-NNN-<slug>`, so Vercel makes no website preview for it. Never use `agent/ios/` for anything else, and never rename an open PR's branch.
  - Execution routing is unchanged: `execution:mac` and `ios/**` work runs on the Mac through Remote Control, and simulator work goes only through the `npm run ios:sim:*` lease commands. `execution:cloud` can run in a cloud thread. With no execution label, ask Adam.
  - The verification contract and PR template below apply as they do to dispatcher workers. Threads do not move states the promoter owns (`Ready for Agent`, `Agent Working`).
  - Merge when every check run on the PR's head SHA is green and one independent review found no critical issues. The one exception is `lane-ios-hosted`, the simulator tests on GitHub's hosted Mac: never wait for it, and merge even when it is red, unfinished or stuck (MOV-567 tracks making it reliable). No other check is exempt. Non-critical findings never block a merge and do not start further review rounds.
- **Orchestrator role:** any session may act as orchestrator — reading Linear/GitHub state, triaging new issues, and running post-merge follow-up (confirm merge, confirm the Linear issue closed). Advancing dependency chains is **not** an orchestrator chore — the promote pass does it. This role does not require or compete for any special "dispatch slot" — Linear's native delegation and the dispatcher's own concurrency limit (default 1 simultaneous worktree) are the concurrency controls; there is no single-issue mutex to manage by hand.
- **Planning-object changes:** before creating, moving, or restructuring Linear initiatives, projects, milestones, parents, or dependencies, follow `docs/governance/linear-information-architecture.md` §Planning-object semantics and §Relations. Initiatives express strategic outcomes; projects are finite outcomes; milestones are project-local phases with exit criteria; parents split one bounded deliverable into child issues/PRs; and native blocking relations encode only genuine prerequisites. Milestone display order never gates dispatch. Do not use a project-wide coordinator issue as a duplicate project, make an arbitrary final issue a phase gate, reopen completed projects as maintenance buckets, mix local and cloud milestones, or let deferred `Icebox` work block an active local exit.
- **Planning rules:** every project and milestone states its exit condition; Operations backlog is the one standing project (no milestones, no initiative); work bigger than one PR needs a parent issue with Problem, Done when, and Not part of this. See `docs/governance/linear-information-architecture.md` §Planning rules.
- Do not start feature work from detached `HEAD`; branch from `master`.
- Branch prefix conventions live in `docs/operators/branch-prefixes.json`, enforced against CI `branches:` filters by `npm run check:branch-ci`. Use `agent/**` for implementation work, `docs/**` or `chore/**` for governance/maintenance work not tied to a specific issue.
- Keep PR scope to one Linear issue unless it explicitly says otherwise. If a change alters operator behavior, update the governance docs it affects in the same PR.
- **Siri support:** every new iOS app feature exposes what it does to Siri through App Intents, where that makes sense and is useful. The issue's scope and the PR say how, or why not: in the template's **Siri** section, or in the summary of a PR that doesn't use the template.
  - Copy the pattern in [docs/technical/siri.md](docs/technical/siri.md).
  - Follow Apple's current documentation, not memory: [App Intents](https://developer.apple.com/documentation/appintents), [App schema domains](https://developer.apple.com/documentation/appintents/app-schema-domains) and [Bringing custom actions and content to Siri](https://developer.apple.com/documentation/appintents/bringing-custom-actions-and-content-to-siri).
  - Actions that delete something or affect other people ask for confirmation. Anything that reads or changes a person's lists needs an unlocked device.
  - Never expose the calendar subscription link, access tokens, sign-in or sign-out, deleting a shared list, or removing members.
  - A feature that exists only on the web needs nothing yet. It gets Siri support when it reaches the iOS app.
- If an implementation issue must be split across PRs, create one real Linear sub-issue per PR before opening them. Source each PR's `Linear: MOV-NNN` reference from that issue object, never another PR body, a GitHub issue number, or a text pattern. Do not complete the parent while a sub-issue is non-terminal; parent completion is derived from child state by the dispatcher reconciliation pass.

## Required preflight

- Read `.github/copilot-instructions.md` and the docs linked from the Linear issue.
- Confirm the issue is still in a workable state (not since closed, duplicated, or superseded) and its acceptance criteria still match current repo state — if the issue has been open through later merged work, spot-check the live acceptance criteria before implementing so stale work is reconciled instead of producing a no-op PR.
- Confirm the required environment/tooling for the issue exists before coding (see `docs/operators/local-execution.md` for what's available locally).
- Stop and escalate — move the Linear issue to `Needs Input` or `Needs Human Decision` — if blocked on secrets, auth, external infrastructure, conflicting issue state, or unclear acceptance criteria. See `docs/operators/local-execution.md` §Security model for actions that always require a human.

## Environment policy

- Use disposable or dev-only credentials and resources for Supabase, TMDb, and cron protection.
- Do not use production secrets, long-lived personal credentials, or private user data.
- `.env.example` is placeholder-only. `.env.local` may exist with placeholder values and does not mean live integrations are ready.
- Local Mac environment/tooling details (what's installed, credential locations, worktree layout) live in `docs/operators/local-execution.md`.

## Security model

- `.claude/settings.json` provides only shared interactive defaults. It must not contain worker-only `permissions.deny` or sandbox policy, because a tracked project settings file applies equally to human sessions in every worktree.
- `workerInvocation()` injects Claude's worker-only permission denies through its dispatcher-owned `--settings` payload. `worker-guard.mjs` remains the authoritative, fail-closed OS-level enforcement boundary; do not move those worker constraints back into tracked project settings.

## Verification contract

- Testing lanes are defined in `docs/planning/testing-lanes.md`. The default fast pull-request gate is `npm run verify` (baseline, unit, and integration lanes).
- Baseline verification: `npm run lane:baseline` or `npm run verify`
- Unit tests: `npm run lane:unit`
- Deterministic integration tests: `npm run lane:integration`
- Browser E2E: `npm run lane:browser` (alias: `npm run e2e`)
- Real-stack database validation: `npm run lane:real-stack` (alias: `npm run db:lint`; authoritative CI gate: `supabase-verify` workflow)
- Production build: `npm run build` (included in `lane:baseline`)
- For a change touching `ios/**`, run `xcodebuild test` locally and review and commit every new or changed snapshot reference before opening the PR.
- Run simulator and Xcode work through the `npm run ios:sim:*` lease commands (see `docs/operators/ios-manual-testing.md`). If you set up the simulator for a user's manual testing, run `npm run ios:sim:release` as soon as the user says they are finished testing.
- Human local testing should happen on the pushed issue branch before the PR is promoted from draft or work-in-progress to ready for review.
- Each local implementation issue must declare `Human testing: required` or `Human testing: not-required` under **Manual Verification**. Missing markers never waive testing. Required issues need an explicit classified checklist with setup assumptions, happy-path steps, edge cases, regression checks, and expected results; not-required issues need a rationale showing automated/local-agent evidence covers every acceptance criterion and no mandatory human gate applies.
- Each implementation issue must include a **Testing Expectations** section that states the expected automated coverage (unit, integration, browser E2E) up front, using `docs/planning/repository-testing-strategy.md` as the capability-to-layer guide.
- Each implementation PR must include a **Test Impact** section that states what tests were added or updated, or why no test changes were needed, and a `Linear: MOV-NNN` reference. See `.github/pull_request_template.md`.
- Deferred automated coverage must reference a concrete follow-up issue (Linear ID, or a GitHub issue number for externally-filed items) before review handoff — not a vague note or umbrella backlog reference. Create that follow-up issue when one does not already exist.
- Update docs when routes, environment variables, verification commands, or security assumptions change.
- If you change a branch prefix or a CI workflow's `branches:` filter, run `npm run check:branch-ci` (also enforced in `.github/workflows/verify.yml`) to confirm `docs/operators/branch-prefixes.json` and the workflow triggers still agree.

## Historical governance

This repo previously ran a GitHub-Project-centric, multi-cloud-platform agent workflow (a single `Agent Dispatch` slot on a GitHub Project, per-platform operator guides for Codex/Cursor Cloud/GitHub Copilot/Claude Code, and a `/project-update` comment-command automation). That system has been retired in favor of the Linear-based model described above and in `docs/operators/local-execution.md`, verified end-to-end (`docs/planning/decision-log.md` Stage 10) before the old artifacts were removed.

The superseded per-platform operator guides, the multi-platform dispatch policy, the worker-dispatch-prompt templates, and the `/project-update` / queue-check automation are preserved for historical reference in `docs/operators/archive/` and `docs/planning/archive/` — do not follow them for current work.
