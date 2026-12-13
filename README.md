# TeamBrain — one shared memory for an agent team

Three specialist agents — **Research**, **Execute**, **Check** — coordinate a
multi-step job **without ever messaging each other**. Their only shared
context is a single [Meko](https://mekodata.ai) datapack. Everything the
team knows lives there as structured records:

| Kind | Meaning |
|---|---|
| `claim` | "I hold this task" — written before work starts, so nobody duplicates it |
| `finding` | A fact or deliverable another agent can reuse instead of redoing the work |
| `decision` | A choice — including *yielding* a task — with the reason on record |
| `lesson` | Something the team learned, kept for the next session |

Meko provides the shared memory; **TeamBrain adds the coordination protocol
on top of it**: scan the board → claim → verify your claim is the earliest →
work → complete, with lessons written before close-out. When two agents reach
for the same task, the protocol resolves it with a decision record instead of
duplicated work — and when a brand-new session starts, the team recalls
everything from the datapack. Nothing is re-asked. Nothing is re-researched.

Built for **ContextCon: Remember Everything** — Theme #1, Coding Agents and
the Agent Development Life Cycle (primary), with Theme #7, Best Auditability,
as a named axis. The demo scenario is fictional (a neighborhood coffee
subscription launch) and needs no real data.

## Quick start (no accounts, no keys, $0)

```bash
npm install
npm test          # adapter contract + claim protocol + A/B tests (31)
npm run demo      # headless run: prints the full shared-memory event log
npm run ab        # A/B: shared vs isolated memory, measured (writes ab-results.json)
npm run server    # mission-control UI → http://localhost:4173
```

**Does shared memory actually pay?** `npm run ab` runs the identical
scenario twice — once with one shared datapack, once with a private memory
per agent — and counts the difference: research calls **2 vs 5**, tasks
duplicated **0 vs 1**, records recalled by a new session **15 vs 0**. The
full table lives in [`docs/METRICS.md`](docs/METRICS.md), and the same
numbers are asserted in the test suite so they cannot drift.

Out of the box the demo runs on a local JSON-file backend with a
deterministic stub LLM, so it works offline and in CI. You will see, in
order: Research publish two findings → Execute **reuse** both (zero research
calls of its own) → a two-agent **collision** on one task, resolved by the
claim protocol with a decision record → Check verify the work and file a
lesson → a **new session recall** every record.

## Running against real Meko

1. Create a free Meko account and a datapack named `contextcon-team-memory`.
2. Create an API key in the portal (**Settings > API Keys**, format `mko_tkn_…`).
3. Copy `.env.example` to `.env` and set `MEKO_API_KEY`. The same code now
   talks to Meko over MCP — agents can't tell the difference, which is the
   point of the adapter.

```bash
npm run probe     # smoke check: initialize + tools/list against Meko (or the mock)
npm run demo      # same demo, live datapack
```

Optional: pin `MEKO_DATAPACK_ID` to skip the by-name lookup. Datapack
provisioning helpers (REST) are in `src/meko/meko.ts` (`provisionDatapack`).

### Environment

| Variable | Default | Purpose |
|---|---|---|
| `MEKO_API_KEY` | — | Enables the real Meko backend. Without it: local backend. |
| `MEKO_DATAPACK_NAME` | `contextcon-team-memory` | The team's shared datapack. |
| `MEKO_DATAPACK_ID` | — | Optional datapack id override. |
| `LLM_BASE_URL` | — | OpenAI-compatible endpoint. All three `LLM_*` must be set to use a live lane; partial config is an error, never a silent fallback. |
| `LLM_API_KEY` | — | Key for the LLM endpoint. |
| `LLM_MODEL` | — | Model name for the LLM endpoint. |
| `PORT` | `4173` | Demo server port. |

## Meko free-tier discipline (read this before running live)

Meko's free meters are **lifetime allowances that never reset**
(10,000 memory adds · 1,000 memory searches of each kind). TeamBrain is
designed around that:

- Board scans and the UI event stream read via `memory_get_all`, which is
  **not** in the meter table.
- `memory_search` is spent only where semantic recall is the point (the demo
  spends exactly **1**), and every search is counted.
- All development and testing runs use the local backend. The live backend
  is for verification, the demo, and the submission — never for trials.

## Architecture

```
agents (researcher / executor / checker)
        │  only via
        ▼
TeamMemory adapter (src/meko) — ONE interface, two backends
   ├─ MekoBackend  → MCP JSON-RPC over HTTPS (memory_add / memory_search /
   │                 memory_get_all / memory_update / datapack_list);
   │                 REST only for datapack provisioning
   └─ LocalBackend → JSON file store, identical semantics
        │
claim protocol (src/meko/claims.ts) — scan → claim → verify-earliest →
complete/release; yields write decision records
        │
demo server (src/server) + UI (ui/) — agent cards, live memory stream,
counters (reads / writes / searches / collisions avoided / findings reused)
```

Records are Meko memories whose `text` is a JSON envelope
`{kind, task_id, agent, status, ts, body}` with `metadata` mirroring
kind/task_id. `memory_update` on Meko requires the writer's `agent_id`, so
claim transitions are owner-only by construction. One live-verification
finding is baked into the client: most Meko MCP tools require a
`conversation_id` from `conversation_create` (the schema calls it
optional; omitting it returns a soft error) — the backend manages one
conversation per session, the client treats soft-error payloads as real
errors, and the mock transport enforces the same rule so the contract
suite catches this class of bug locally. Full details:
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (system design),
[`docs/METRICS.md`](docs/METRICS.md) (measured numbers),
[`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md) (video + slide outline),
[`docs/DISSECTION.md`](docs/DISSECTION.md) (how Meko actually works) and
[`docs/ANALYSIS.md`](docs/ANALYSIS.md) (build plan). UI tokens live in
[`DESIGN.md`](DESIGN.md).

## Layout

```
src/meko/     the adapter: types (envelope), LocalBackend, MekoBackend,
              MCP client, mock transport, claim protocol, factory
src/llm/      OpenAI-compatible client + deterministic stub
src/agents/   roster, scenario, and the demo runner (the agent loop)
src/server/   tiny HTTP server: static UI + SSE event stream
scripts/      demo.ts (headless run), ab.ts (A/B measurement), probe-mcp.ts (smoke probe)
tests/        adapter contract suite (runs against BOTH backends),
              claim-protocol tests incl. the two-agents-one-task race
ui/           the mission-control page (vanilla HTML/CSS/JS, no build step)
```
