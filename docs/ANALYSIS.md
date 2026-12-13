# Analysis & build plan — TeamBrain slice 1 (stage 2, 2026-12-06)

## What slice 1 must prove

Three specialist agents (Research · Execute · Check) coordinate **only** through
one Meko datapack. A scripted demo run must visibly produce, in order:

1. Research writes a **finding**; Execute **reuses it without re-researching**.
2. Two agents reach for the same task; the **claim protocol prevents the
   collision** and the yielding agent records why (a decision record).
3. The run ends; a **new session** starts and the team **recalls everything**
   (claims/findings/decisions/lessons) from the datapack.
4. Counters: memory reads/writes, collisions avoided, searches spent.

## Architecture

```
agents (researcher / executor / checker)
        │  only via
        ▼
TeamMemory adapter  ── one interface, two backends
   ├─ MekoBackend  → MCP JSON-RPC over HTTPS (mcp.mekodata.ai/mcp)
   │                 + REST for datapack provisioning
   └─ LocalBackend → JSON file store (offline dev / CI; same contract tests)
        │
demo server (HTTP) ── serves the event-stream UI, polls the adapter
```

- **Record envelope** (memory `text` = JSON): `{kind: claim|finding|decision|
  lesson, task_id, agent, status, ts, body}`; `metadata` mirrors kind/task_id.
- **Claim protocol** (the core mechanism):
  1. Agent scans active claims (`memory_get_all` pages, client-side filter).
  2. No active claim for the task → writes claim (status `held`), re-reads to
     confirm it is the earliest active claim for that task; if not, it yields
     and writes a `decision` record explaining the yield.
  3. On finish: `memory_update` by the same `agent_id` → status `done`
     (or `released`). Lessons from the task are written before completion.
- **Agent loop**: read board → pick an unclaimed task matching the role →
  claim → do the step with the LLM → write finding/lesson → complete claim.
  The Check agent verifies Execute's output against Research's findings and
  writes decisions/lessons.
- **LLM**: any OpenAI-compatible endpoint via env (`LLM_BASE_URL`,
  `LLM_API_KEY`, `LLM_MODEL`). House runs use the free FreeLLMAPI pool.
- **Demo scenario** (anonymized, no real business data): "Prepare a launch
  brief for a fictional neighborhood coffee subscription" — 6 tasks with one
  deliberately overlapping pair so the collision happens structurally, not by
  luck. Research tasks produce facts the Execute tasks are instructed to look
  up in shared memory first.
- **UI (slice 1 = functional, design pass is pipeline stage 5–6)**: one page,
  left column = 3 agent cards with live status; right column = the shared
  memory event stream (claim/finding/decision/lesson appearing in real time),
  plus the counters row.

## Slice-1 acceptance

- `npm install && npm test` green: adapter contract tests pass against
  LocalBackend; envelope + claim-protocol unit tests included.
- `npm run demo` (LocalBackend, no credentials) completes the scripted run and
  the event log shows: ≥1 finding reused by another agent, ≥1 collision
  avoided with a decision record, session-2 recall listing prior records.
- MekoBackend implements the documented MCP flow (initialize → tools/call)
  for memory_add / memory_search / memory_get_all / memory_update /
  datapack_list; it activates when `MEKO_API_KEY` is set. Live verification
  happens the moment the house key lands (separate step, reported).
- README: what it is, architecture sketch, setup (env table), how to run the
  demo with and without a Meko key, quota notes. `.env.example` only; no
  secrets, no house data anywhere in the repo.

## Pipeline map (house 8 stages)

1. Dissection → `docs/DISSECTION.md` ✔
2. Analysis → this file ✔
3. Frame → adapter + record model + claim protocol as above
4. Mechanism upgrade → claim/conflict protocol + lessons book (in slice 1 core)
5. Design renewal → later pass through the house design gate (after slice 1)
6. UI/presentation upgrade → after slice approval
7. GitHub/house skills used → declared in the slice report (candidates:
   agent-orchestration patterns, API integration, clean architecture)
8. Full error sweep → QA team at handover; slice 1 self-runs E2E first

## Risks / notes

- Free search meters are lifetime (1,000) — the demo must not burn searches in
  polling loops. Board reads use `memory_get_all`.
- `memory_update` requires the writer's `agent_id` — claims are only
  transitioned by their owner agent in slice 1.
- MCP transport is streamable HTTP JSON-RPC; if the hosted endpoint demands a
  session handshake variant, the adapter isolates that in one client class.
