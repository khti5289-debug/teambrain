# TeamBrain — Metrics

Every number in this document was **measured by running the code**, never
estimated. Local numbers come from `npm run ab` and `npm test` on
LocalBackend with the deterministic stub LLM (the A/B delta is a property
of the coordination protocol, not of the model). The live-Meko section at
the bottom is filled in only after a verified live run.

## The A/B measurement (the core claim)

Same scenario, same agents, same runner, same LLM. The only difference:
**shared** = all three agents work through one datapack; **isolated** =
each agent gets a private, initially empty store and can never see the
others' records.

| Metric | Shared memory | Isolated memory | Delta |
|---|---:|---:|---:|
| LLM research calls | **2** | **5** | +3 (2.5× the research spend) |
| LLM calls (total) | 6 | 9 | +3 |
| Memory reads | 16 | 16 | 0 |
| Memory writes | 22 | 24 | +2 |
| Memory searches spent | 1 | 1 | 0 |
| Findings reused | **2** | **0** | −2 |
| Collisions avoided | **1** | **0** | −1 |
| Tasks duplicated | **0** | **1** | +1 |
| Records recalled by a brand-new session | **15** | **0** | −15 |

Research calls by agent — shared `{researcher: 2, executor: 0, checker: 0}`
· isolated `{researcher: 2, executor: 2, checker: 1}`. With shared memory
only the researcher ever pays for facts; without it, every agent re-derives
the same facts privately, the collided task (T5) is done twice, and the
verification in T6 cannot even see the work it is supposed to verify.

Reproduce: `npm run ab` (writes `ab-results.json`). The same numbers are
asserted exactly in `tests/ab.test.ts`, so they cannot silently drift.

## Shared-run detail (the demo)

- Records in the datapack after session 1: **15** — 5 findings ·
  2 decisions · 1 lesson · 7 claims.
- Memory counters for session 1: **16 reads · 22 writes · 1 search**.
  Exactly one metered search is spent in the whole run; every other
  coordination step is a read or a write (this matters against Meko's
  free-tier search budget, below).
- Session 2 (new processes, same datapack) recalls all **15 records**
  with a single `memory_get_all` and zero LLM calls.

## Test suite

- **31 tests, all passing** (`npm test`): backend contract suite ×2
  (LocalBackend + MekoBackend-over-mock must behave identically),
  claim-protocol and envelope tests, MCP client + LLM client tests,
  conversation-protocol tests (item E below), and the A/B assertions.
- Typecheck clean (`npm run typecheck`).

## Protocol correctness fix found by live verification

The hosted Meko MCP server requires a `conversation_id` (from
`conversation_create`) on most tools, although the schema marks it
optional; omitting it returns a soft error. The mock transport now
enforces the same rule and the client treats soft-error payloads as real
errors, so this class of bug is caught by the local contract suite
instead of in production. Suite totals: 23 tests before the fix,
29 after it, 31 with the A/B tests.

## Meko free-tier budget (from the plan's published quotas)

Lifetime free quotas: **10,000 memory adds · 1,000 memory searches ·
1,000 knowledge-base searches · 1,000 context searches**. One full demo
run costs 22 adds and 1 search against a live datapack, so the free tier
covers roughly **450 full demo runs** on adds and **1,000 runs** on
searches. All development, tests and A/B iterations run on LocalBackend
and cost zero quota by construction.

## Live Meko run — VERIFIED 2026-12-12

One full run of the public demo (`POST /api/run` on
`the public demo endpoint`, 2026-12-13 01:47:53–01:56:35 UTC,
wall ≈ 8.7 min) against the real datapack `contextcon-team-memory`
(id `971b37df-8f24-4b33-ae79-111482bf172c`). The app reached Meko through
the house relay (HTTP-MCP front → spool gateway → VM connector; the Meko
credential never leaves the VM), and its LLM lane was the house
FreeLLMAPI pool, profile `teambrain-demo`.

Backend-reported counters for the run (session 1):

| Metric | Live Meko | Local shared (for reference) |
|---|---:|---:|
| Memory reads | **22** | 16 |
| Memory writes | **21** | 22 |
| Memory searches spent | **1** | 1 |
| Collisions avoided | **1** | 1 |
| Findings reused | **2** | 2 |
| LLM calls (total) | **6** | 6 |
| Records recalled by a brand-new session | **15** | 15 |

Session 2 (fresh backend instance, same datapack) recalled all **15
records** (5 findings · 2 decisions · 1 lesson · 7 claims) with a single
`memory_get_all` and zero LLM calls. The read/write deltas vs local are
explained by the live board's prior state: it already held one claim
record (left by a failed wiring attempt earlier the same evening — see
the stage dossier), so the run performed one fewer add, and each claim
transition's `memory_get_by_id` counts as a read on this backend.

Transport truth (relay front's per-call log, 47 MCP calls, all ok):
`conversation_create` ×2 · `memory_get_all` ×16 · `memory_add` ×14 ·
`memory_get_by_id` ×7 · `memory_update` ×7 · `memory_search` ×1.
Per-call relay latency: min 6.5 s · median 9.0 s · max 14.0 s — the
relay's poll-and-SSH round trip dominates; the protocol itself is
unchanged.

Datapack before/after: **7 → 21 memories** (6 pre-existing house records
+ 1 orphan claim before; 15 TeamBrain envelope records after). Quota
spent by this run: **+14 memory adds, +1 memory search**. (Two failed
wiring attempts earlier the same evening spent 0 searches and 0 LLM
calls; one of them left the orphan claim above. A pre-run smoke of the
newly allowlisted tools spent +1 further search. The account's absolute
quota counters are not exposed by any tool in the connector's allowlist,
so deltas — measured at the datapack and the pool ledger — are what is
recorded here.)

LLM lane (pool ledger rows 29,253 → 29,259, attributed by run window):
6 requests, all `success`, requested model `gemini-3-flash-preview`,
served model (ledger `model_id`) `gemini-3-flash-preview` on platform
`google` — requested == served, 6/6. Tokens: 2,482 in · 3,063 out.

Live verification also produced three adapter protocol fixes (the live
server's shapes differ from the mock's): record text arrives in `data`
(`memory_get_all`) / `memory` (`memory_search`, `memory_get_by_id`);
`memory_add` validates `metadata` as a JSON string; `memory_add` returns
its id in a mem0-style `results[0].id`. All three are additive tolerance
in `src/meko/meko.ts`; the suite still passes 31/31 with typecheck clean.

## Live A/B — VERIFIED 2026-12-12 (Stage 4)

The A/B above, taken live: **10 completed runs per side**, same
scenario, same runner, same LLM lane (house pool, profile
`teambrain-demo`). The only difference between sides is where the
team's memory lives. WITH = live Meko through the house relay
(HTTP-MCP front → spool gateway → VM connector), each run on a
verified-empty dedicated datapack (board wiped and re-read as total 0
before every run; `datapack_create` is capped on the free tier, so one
dedicated datapack was reused with `memory_delete_by_id` cleanup —
see the stage dossier). WITHOUT = the app's LocalBackend (ephemeral
local store, wiped by the app at every run start), run as a second
container of the same image with no Meko env. Both sides are
shared-memory configurations, so the coordination benefits (reuse,
collisions, recall) are expected on both; this A/B isolates the
**cost of the memory living in Meko behind the relay** — protocol
overhead and latency — at production-real LLM spend.

LLM model note: the Stage-3b model (`gemini-3-flash-preview`) was
unavailable for this measurement — its pool route returned HTTP 429
`key_quota` with a ~20 h cooldown (verified by direct probe; 15
opening attempts across both sides died on it and are recorded in the
dossier). Both sides therefore ran on `glm-4.7-flash`, requested ==
served (`@cf/zai-org/glm-4.7-flash`, Cloudflare) in all 120 attributed
ledger rows, all `success`. Per-run figures are medians over the 10
completed runs unless stated.

| Metric (per run) | With live Meko | Without (LocalBackend) | Delta |
|---|---:|---:|---:|
| LLM requests | **6** | **6** | 0 |
| LLM research calls | **2** | **2** | 0 |
| Tokens in (median · total of 10) | 1,219 · 11,306 | 995 · 10,416 | ≈ same |
| Tokens out (median · total of 10) | 6,578 · 64,930 | 6,178 · 64,388 | ≈ same |
| Memory reads | **23** | **16** | +7 (Meko counts each claim transition's `memory_get_by_id` as a read) |
| Memory writes | **22** | **22** | 0 |
| Memory searches spent | **1** | **1** | 0 |
| Findings reused | **2** | **2** | 0 |
| Collisions avoided | **1** | **1** | 0 |
| Tasks duplicated | **0** | **0** | 0 |
| Records recalled by a brand-new session | **15** | **15** | 0 |
| LLM calls in session 2 | **0** | **0** | 0 |
| Wall time (median · range) | **641 s · 621–741 s** | **100 s · 80–121 s** | ≈ 6.4× — the relay, see below |

Every counter was identical across all 10 runs on each side (no
variance in reads/writes/searches/reuse/collisions/recall); only wall
time and token counts varied. Session 2 recalled all 15 records
(5 findings · 2 decisions · 1 lesson · 7 claims) on both sides.

Transport truth for the WITH side (relay front's per-call log,
10 runs): **49 MCP calls per run, 490/490 ok** — per run:
`conversation_create` ×2 · `memory_get_all` ×17 · `memory_add` ×15 ·
`memory_get_by_id` ×7 · `memory_update` ×7 · `memory_search` ×1.
Per-call relay latency: median ≈ 10.3 s (per-run medians 10.0–11.5 s),
min 6.8 s, max 31.3 s. 49 calls × ~10 s ≈ 500 s of the ~641 s wall —
**the relay's poll-and-SSH round trip is the entire latency delta**;
the coordination protocol and the LLM spend are unchanged. Quota
spent by the 10 WITH runs: **+150 memory adds, +10 memory searches**
(datapack verified 0 → 15 records per run).

Failure accounting (all recorded with verbatim errors in the stage
dossier): 15 attempts lost to the pool's `gemini-3-flash-preview`
429 quota wall · 13 WITH attempts lost to a VM replacement that wiped
the relay worker's systemd unit (gateway 504s; unit re-created per
the relay dossier) · 1 WITH run + 6 cleanup attempts lost to a second
VM replacement mid-run · 2 WITH runs lost to transient relay errors
("MCP request did not complete"). Completed: **10/10 per side.**

### Presentation frame for the A/B numbers (Brain ruling 2026-12-12 — mandatory)

The ~6.4x wall-time difference (median 641 s with Meko vs 100 s without) is the transport cost of the house-built relay path (median ~10.3 s per MCP call through the relay), NOT latency of the Meko platform API. What the live-memory side wins, stated exactly: no added LLM spend (token-in totals 11,306 vs 10,416 across 10 runs per side; token-out 64,930 vs 64,388) and no coordination-quality loss (findings reused 2, collisions avoided 1, duplicated 0, session-2 recall 15 records with 0 LLM calls — identical on both sides), with 490/490 live MCP calls completing ok.
