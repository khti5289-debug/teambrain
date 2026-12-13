# TeamBrain — Architecture

TeamBrain is a **coordination protocol for agent teams, built on top of
Meko's shared memory**. Meko provides the shared, persistent, searchable
memory layer (datapacks, memory records, knowledge base). TeamBrain adds
the layer Meko deliberately does not ship: a **claim protocol** that lets
independent agents divide work without a central scheduler and without
ever messaging each other.

## The idea in one paragraph

Three specialist agents — **Research**, **Execute**, **Check** — work on
one mission. They share exactly one thing: a Meko datapack. Every
coordination act is a memory operation on that datapack: publishing a
finding, claiming a task, verifying a claim, recording a decision,
writing a lesson. A new session (new processes, zero local state) reads
the same datapack and picks up the team's full context. The demo makes
the value measurable: an A/B harness runs the identical scenario with
shared memory and with private per-agent memory, and counts what the
private version wastes (see `docs/METRICS.md`).

## Components

```
            ┌──────────────────────────────────────────────┐
            │              Demo console (UI)               │
            │  agent cards · live event stream · counters  │
            │  A/B panel · backend badge (Local / Meko)    │
            └───────────────▲──────────────────────────────┘
                            │ SSE /api/events · /api/state · /api/ab
            ┌───────────────┴──────────────────────────────┐
            │              Demo server (node:http)         │
            └───────────────▲──────────────────────────────┘
                            │ runDemo({ memory, llm, mode })
   ┌────────────────┬───────┴────────┬─────────────────────┐
   │   Research     │    Execute     │       Check         │   agents
   │   agent        │    agent       │       agent         │
   └───────┬────────┴───────┬────────┴──────────┬──────────┘
           │   TeamMemory interface (add · getAll · getById ·
           │   update · search · counters) + claim protocol
   ┌───────┴────────────────────────────────────┴──────────┐
   │                  Memory backends                      │
   │  LocalBackend — JSON file store (dev, tests, A/B)     │
   │  MekoBackend  — Meko hosted MCP (the live product)    │
   └───────────────────────────────────────────────────────┘
```

### Agents (`src/agents/`)

- `scenario.ts` — the mission (a fictional coffee-subscription launch),
  six tasks T1–T6, and the roster. T5 is structurally shared: two agents
  are scripted to reach for it in the same round.
- `runner.ts` — `runDemo()` executes the scenario against any
  `TeamMemory`. The same runner drives both A/B modes; the mode only
  changes which store each agent sees. The runner emits a typed event
  stream (`session`, `record`, `reuse`, `collision`, `duplication`,
  `recall`, `counters`, …) that the server forwards to the UI verbatim.

### The claim protocol (`src/meko/claims.ts`)

Meko memory records are schemaless text. TeamBrain stores every record
as a **structured envelope** — JSON in the record text plus mirrored
metadata — with four kinds: `claim`, `finding`, `decision`, `lesson`.

Claiming a task is a three-step protocol over plain memory operations:

1. **Scan** — `memory_get_all` reads the board; is the task already
   claimed, and by whom?
2. **Claim** — write a `claim` record (status `claimed`) naming the task
   and the agent.
3. **Verify-earliest** — re-read the board; the earliest claim for the
   task wins. A loser **supersedes** its own claim, writes a `decision`
   record explaining the yield, and does other work instead.

There is no lock service and no compare-and-swap: the protocol is
optimistic and audit-friendly — the losing claim stays on the board,
superseded, as evidence. That is the right trade for agent teams, where
the cost of a rare double-claim is a duplicated LLM call, and the value
of a complete, inspectable history is high.

### Memory backends (`src/meko/`)

Both backends implement one `TeamMemory` interface and pass one shared
contract test suite, so behavior cannot drift between local development
and the live product:

- **LocalBackend** — a JSON file store with the same semantics (including
  keyword-ranked `search`, since local runs must not depend on Meko's
  semantic index). Used for development, the test suite, and every A/B
  run, so iteration never burns Meko's lifetime free-tier meters
  (10,000 adds / 1,000 searches).
- **MekoBackend** — speaks to Meko's hosted MCP server
  (`mcp.mekodata.ai/mcp`, JSON-RPC `tools/call`) with the account API
  key. Two protocol facts the client handles explicitly:
  - Most tools **require a `conversation_id`** from `conversation_create`;
    the backend creates one lazily per session and reuses it.
  - The server can return a **soft error** (a successful transport
    response whose payload carries an error); the client promotes those
    to real thrown errors so failures are never silent.

### LLM lane (`src/llm/`)

Agents call an `LlmClient` interface. `OpenAiLlm` targets any
OpenAI-compatible endpoint (configured by env). `StubLlm` is a
deterministic stand-in that routes on prompt keywords, which makes the
whole demo — and the A/B measurement — reproducible offline with zero
keys. A half-configured live lane throws loudly instead of silently
falling back.

### Server + UI (`src/server/`, `ui/`)

A dependency-free `node:http` server serves the console, streams run
events over SSE, exposes `/api/state` (agents, counters, and the honest
backend/LLM badge data), `/api/run`, and `/api/ab`. The A/B endpoint
always runs on throwaway local stores, even when the server itself is
connected to live Meko. The UI is a single-page vanilla console styled
by the design system in `DESIGN.md` (dark "flight deck": agent cards, a
live memory stream, instrument counters, and the session-2 recall
callout as the payoff moment).

## Data flow of the money moments

1. **Reuse (T3/T4).** Research publishes findings F1/F2. Execute's first
   move is `memory_search` / a board scan; finding F1 in shared memory,
   it drafts from it with **zero research calls of its own**.
2. **Collision (T5).** Execute and Check both scan, both claim. The
   verify-earliest step shows Check the earlier claim; Check supersedes
   its claim, records the decision, and moves on. One task, one worker,
   one audit trail.
3. **Recall (session 2).** Fresh agent processes open the same datapack
   and read back all 15 records — findings, decisions, the lesson, the
   claim history. Nothing is re-asked.

## Why this is a protocol, not a demo trick

Nothing in the claim layer is Meko-specific beyond the `TeamMemory`
interface, and nothing in the scenario is load-bearing: swap the mission
and the same protocol coordinates any team whose members can read and
write a shared memory. The A/B harness exists precisely to keep the
claim honest — the benefit of shared memory is a measured delta, not a
vibe.
