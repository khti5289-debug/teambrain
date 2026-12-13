# TeamBrain — Demo video + slide outline (DRAFT)

Draft for the submission package. Video target: under 5 minutes.
Narration beats are timed for a calm read (~130 words/minute).

## Video outline

**0:00–0:25 — The problem.**
"Every agent framework gives agents tools. Almost none gives a team a
memory. So agents re-research what a teammate already found, two agents
do the same task, and tomorrow's session starts from zero. TeamBrain
fixes that with a protocol, not another framework."

**0:25–0:50 — The setup (show the console).**
Three agents (Research, Execute, Check), one mission (a launch brief for
a fictional coffee subscription), one shared Meko datapack. Point at the
explainer strip and the honest backend badge. "Agents never message
each other. Everything they coordinate is a record in this stream."

**0:50–1:50 — Money moment 1: reuse.**
Run the demo. Research publishes two findings. Execute needs the pricing
facts: watch it search the shared memory and draft from the finding —
"executor research calls for this fact: zero." Same for the packaging
finding off the board. Counters: findings reused = 2.

**1:50–2:35 — Money moment 2: the collision.**
Both Execute and Check reach for the FAQ task in the same round. Both
claim. The claim protocol (scan, claim, verify-earliest) resolves it:
Check supersedes its claim and records a decision explaining the yield.
One task, one worker, full audit trail. "No scheduler decided that. The
shared memory did."

**2:35–3:05 — Money moment 3: recall.**
Session 2: brand-new agent processes open the same datapack and recall
all 15 records. "The team's knowledge survives the session. Nothing was
re-asked."

**3:05–4:05 — The A/B proof.**
Click "Run A/B comparison". Walk the table: research calls 2 vs 5, one
task duplicated without shared memory, session-2 recall 15 vs 0. "This
is the same team, the same tasks, the same model. The only variable is
shared memory — and the delta is the product."

**4:05–4:40 — Under the hood.**
Architecture diagram: envelope records (claims, findings, decisions,
lessons) on Meko; the claim protocol as a layer Meko doesn't ship; the
conversation_id correctness fix found by live verification and now
covered by the contract suite. Quota math: one run = 22 adds + 1 search
against a 10,000/1,000 lifetime free tier.

**4:40–5:00 — Close.**
"TeamBrain: Meko is the shared memory. TeamBrain is how a team thinks
with it." Repo + live demo links on screen.

## Slide outline (presentation deck)

1. **Title** — TeamBrain: one shared memory for an agent team.
2. **The problem** — re-research, duplicated work, amnesia between sessions.
3. **The idea** — coordination as memory operations; no direct messaging.
4. **Architecture** — agents / claim protocol / Meko datapack / backends.
5. **The claim protocol** — scan → claim → verify-earliest; the yield is a decision record.
6. **Live demo frames** — reuse banner, collision banner, recall callout (screenshots).
7. **The A/B proof** — the metrics table; delta column as the headline.
8. **Built on Meko** — datapack as the team's only memory; meters spent per run; free-tier headroom.
9. **What we verified the hard way** — conversation_id soft errors; mock parity; contract suite.
10. **Roadmap** — claim TTLs and heartbeats, cross-team datapacks, human approval as a record kind.
