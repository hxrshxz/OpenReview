# Decisions Register

<!-- Append-only. Never edit or remove existing rows.
     To reverse a decision, add a new row that supersedes it.
     Read this file at the start of any planning or research phase. -->

| # | When | Scope | Decision | Choice | Rationale | Revisable? |
|---|------|-------|----------|--------|-----------|------------|
| D001 | M001 | arch | Primary product delivery model | Hosted backend + GitHub App + local CLI | Best fit for the desired low-friction CodeRabbit-style repo experience while preserving a local review loop. | No |
| D002 | M001 | integration | Initial repository host | GitHub first | Keeps the first integration focused and aligned with the pull-request review goal. | Yes — if host expansion is prioritized later |
| D003 | M001 | data | Model/API credential ownership | User brings provider keys (BYOK) | Fastest path to broad provider flexibility without forcing OpenReview to own model billing immediately. | Yes — if a managed-model offering becomes a product requirement |
| D004 | M001 | arch | Initial provider strategy | OpenRouter-first with provider abstraction | Proves one live provider path quickly while preserving the architecture for broader support later. | No |
| D005 | M001 | pattern | First review contract | Actionable bug/risk findings with inline comments + PR summary | Establishes a serious review baseline and avoids early style-noise product drift. | Yes — once core trust is established |
| D006 | M001 | pattern | Initial repo understanding depth | Repo config + instructions before deep indexing/memory | Gives practical repo awareness without overbuilding context infrastructure before the core loop works. | Yes — if later milestones justify deeper indexing |
| D007 | M001 | operability | Failure visibility surface | GitHub check status + summary note | Users must be able to see success, failure, and partial-failure states directly in GitHub. | No |
| D008 | M001 | product | Review trigger model | Automatic + manual + basic PR commands | The expected review-bot experience is both hands-off and interactive. | Yes — command surface may expand later |
| D009 | M001 | scope | First-user focus | Solo developers and OSS maintainers | Matches the open-source product positioning and early adoption path. | Yes — if later milestones prioritize teams/org controls |
| D010 | M001 | launchability | Open-source posture | Hybrid from day one: OSS core with self-hostable path while preserving managed potential | Aligns the product with the desired OpenCode-like openness without closing off a lower-friction hosted offering. | No |
| D011 | M001 | operability | Early review policy depth | Basic limits + repo config, not a full policy system | Keeps early controls useful without dragging M001 into enterprise governance scope. | Yes — if larger-team requirements emerge |
| D012 | M001/S01 | runtime | Initial backend stack | Node 20 + TypeScript + Fastify + Vitest | Fits the greenfield repo, raw-body webhook handling needs, Octokit/OpenRouter libraries, and the future shared CLI contract. | Yes — framework details can change if the slice proof stays intact |
| D013 | M001/S01 | persistence | Initial review-loop state store | SQLite tables for webhook deliveries, review runs, and publication ids | Gives durable dedupe/retry/publication state with a self-host-friendly minimal operational footprint. | Yes — may migrate to another store later |
| D014 | M001/S01 | publication | First GitHub result surfaces | One stable `OpenReview` check run plus one sticky PR summary issue comment | Makes success/failure visible in GitHub while avoiding duplicate summary comments across reruns. | Yes — inline/comment strategy expands in later slices |
| D015 | M001/S01 | verification | Slice proof strategy | Vitest contract/integration tests + scripted fixture replay + sandbox GitHub App UAT | Keeps S01 executable in automation while still requiring a truthful live GitHub install/open PR proof. | No |
| D016 | M001/S01/T01 | bootstrap | HTTP shell bootstrap surfaces | Fastify app factory with global raw-body capture, `/healthz`, and deterministic `ENV_VALIDATION_FAILED` errors | Gives later webhook work a stable request pipeline and makes missing config observable without opaque startup failures. | Yes — if the runtime surface changes later |
| D017 | M001/S01/T02 | observability | Review/provider failure normalization | Canonical review execution returns explicit `ReviewResult` states: invalid request/config/request failures become `failure`, malformed model output degrades to `neutral` with redacted diagnostics instead of throwing | Keeps GitHub/CLI publication flows inspectable and prevents provider or parsing errors from disappearing into untyped exceptions. | No |
| D018 | M001/S01/T03 | persistence | Run-state storage shape | Persist webhook deliveries plus canonical review-request/result snapshots and redacted failure metadata directly on `review_runs` rows in SQLite | Gives later publication, replay, and inspection work a single durable source of truth without needing to reconstruct context from transient process memory. | Yes — if a richer job/event model is introduced later |
