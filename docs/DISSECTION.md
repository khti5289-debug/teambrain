# Dissection — how Meko actually works (stage 1, 2026-12-06)

Method note: dissection was done by reading the vendor's official documentation
and public OpenAPI spec directly (no reference artifact exists for the rea
engine to analyze); see the build brief for the formal declaration.

Source: official Meko docs (docs.mekodata.ai — Datapack API reference, MCP Server
reference, Datapacks concept page, API keys page), read 2026-12-06.

## What Meko is

An agent-native data layer on YugabyteDB. The unit of isolation is a **datapack**:
a self-contained persistent store holding conversations, memories, knowledge-base
files, artifacts, and traces. Free plan: max 10 datapacks per account.

## Two programmatic surfaces — and which one holds the memory operations

1. **REST Datapack API** — `https://api.mekodata.ai/api/v1`
   Datapack CRUD (`POST/GET/PATCH/DELETE /datapacks`), knowledge-base file upload
   (presigned URL flow), artifacts (`POST/GET /datapacks/{id}/artifacts`),
   memory promotion (`POST /promote-memories`). OpenAPI 3.1 spec is public at
   `https://api.mekodata.ai/openapi.json`.
   **Memory search, adding a memory, conversation capture and knowledge search
   are NOT on REST** — the docs state they "stay on the MCP server".

2. **MCP server** — `https://mcp.mekodata.ai/mcp` (32 documented tools)
   The memory layer lives here:
   - `memory_add` — inputs: `text, conversation_id, agent_id, run_id, metadata,
     messages, datapack_id`. Text is stored **as written, with no duplicate
     check** (adding the same text twice stores it twice).
   - `memory_search` — semantic + keyword + entity-aware ranking; results ordered
     by `score`. Inputs: `query, agent_id, limit, datapack_id`. `agent_id` is for
     trace attribution, not filtering — one user's memories are searchable across
     that user's agent namespaces.
   - `memory_get_all` — paged listing, newest → oldest, `page_size` ≤ 100,
     supports `promoted=true`. Not listed in the usage-meter table.
   - `memory_get_by_id`, `memory_update` (replace text; **`agent_id` must match
     the original writer**), `memory_delete_by_id`, `memory_delete_all`.
   - `memory_promote` — one-way move of memories into the datapack's shared
     knowledge layer; owner/maintainer only.
   - `context_search` — parallel recall across memory + knowledge base +
     conversation cache, results in separate buckets with a `match_quality` band.
   - `datapack_list / datapack_create / datapack_describe` also exist as tools.

## Auth

- API key created in the portal (**Settings > API Keys**), format `mko_tkn_…`,
  shown once. Max 10 active keys per account, each expires after 365 days,
  scoped to the account (not to one datapack).
- Every call sends `Authorization: Bearer mko_tkn_…` **and a `User-Agent`
  header — requests without a User-Agent are rejected** (WAF).
- OAuth exists for custom-connector clients; API key is the right path for a
  headless agent app.

## Free-tier quotas (important: one-time lifetime allowances, they do NOT reset)

| Meter | Free limit | Counts |
|---|---|---|
| Memory adds | 10,000 | each `memory_add` call |
| Memory searches | 1,000 | each `memory_search` call |
| Knowledge base searches | 1,000 | each `knowledgebase_search` call |
| Context searches | 1,000 | each `context_search` call |
| Conversation turns | 1,000 | each `conversation_add_message` call |

Hitting a meter returns a `free_tier_limit_reached` error naming the meter.
Design consequence: board scans and the demo event stream read via
`memory_get_all` (unmetered per the docs' meter table); semantic
`memory_search` is spent only where recall quality is the point — which is also
the honest token/relevance story for the submission's metrics doc.

## Delta vs the project framework's assumptions (reported, core idea unchanged)

The framework assumed four typed record layers (claims / findings / decisions /
lessons) inside one datapack. Meko offers **no typed collections and no claim
primitive**, and memory writes are MCP-only. Adaptation, keeping Meko as the
single context layer between agents:

- The four record kinds are **structured memory records**: the memory `text`
  carries a JSON envelope `{kind, task_id, agent, status, ts, body}` and
  `metadata` mirrors `kind`/`task_id` for filtering.
- The **claim / conflict-avoidance protocol is a house-built layer on top of
  Meko** (scan active claims → claim → verify → work → complete/release via
  `memory_update` by the same `agent_id`). This is the project's core mechanism
  upgrade, not a workaround: Meko provides the shared memory; TeamBrain
  provides the coordination protocol judges can inspect.
- Datapack provisioning uses REST (or `datapack_create` over MCP); all runtime
  memory traffic uses MCP.
