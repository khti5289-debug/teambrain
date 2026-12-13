import {
  claimTask,
  completeClaim,
  scanActiveClaims,
  verifyClaim,
  writeClaim,
  writeDecision,
  writeFinding,
  writeLesson,
  type MemoryRecord,
  type TeamMemory,
} from "../meko/index.js";
import type { LlmClient } from "../llm/client.js";
import { COLLISION_RIVAL, COLLISION_TASK, MISSION, TASKS, type AgentId } from "./scenario.js";

export interface RunEvent {
  type:
    | "session"
    | "agent"
    | "record"
    | "reuse"
    | "collision"
    | "duplication"
    | "recall"
    | "counters"
    | "info";
  ts: number;
  agent?: AgentId;
  message: string;
  record?: MemoryRecord;
  data?: Record<string, unknown>;
}

export type Emit = (e: RunEvent) => void | Promise<void>;

/** shared = one datapack for the whole team · isolated = a private empty store per agent. */
export type MemoryMode = "shared" | "isolated";

export interface RunSummary {
  mode: MemoryMode;
  records: MemoryRecord[];
  collisionsAvoided: number;
  findingsReused: number;
  /** Tasks two agents both completed because neither could see the other's claim. */
  duplicatedTasks: number;
  /** LLM calls spent (re)deriving facts, per agent and in total. */
  researchCallsByAgent: Record<string, number>;
  researchCalls: number;
  /** Records a brand-new session could recall from the team's memory. */
  recalledCount: number;
  searchesSpent: number;
  reads: number;
  writes: number;
  llmCallsByAgent: Record<string, number>;
  backend: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Per-agent call counter wrapped around a shared LLM client. */
class CountingLlm {
  calls = 0;
  constructor(private readonly inner: LlmClient) {}
  async complete(system: string, user: string): Promise<string> {
    this.calls++;
    return this.inner.complete(system, user);
  }
}

/**
 * The scripted demo run. In shared mode every coordination step goes
 * through the shared TeamMemory — agents never talk to each other directly.
 * The two money moments are structural, not lucky:
 *  - T3/T4 cannot start until the executor finds Research's findings in
 *    shared memory (reuse, with zero research calls of its own);
 *  - T5 is reached for by two agents in the same round, and the claim
 *    protocol (scan → claim → verify-earliest) resolves it with a
 *    decision record instead of duplicated work.
 * In isolated mode the SAME scenario runs with a private empty store per
 * agent, and each of those moments inverts: research is re-paid, T5 is
 * done twice, session 2 recalls nothing. That inversion is the A/B
 * measurement the submission's metrics rest on.
 */
export async function runDemo(opts: {
  memory: TeamMemory;
  freshMemory: () => TeamMemory;
  llm: LlmClient;
  emit: Emit;
  paceMs?: number;
  /**
   * A/B harness switch. "shared" (default) is the TeamBrain design: every
   * agent works through the one shared store. "isolated" gives each agent a
   * private EMPTY store from `emptyMemory` — no shared findings, no claim
   * board — so the same scenario shows what the team pays without shared
   * memory: re-done research, duplicated work, a session 2 that recalls 0.
   */
  mode?: MemoryMode;
  /** Factory for a brand-new empty store (required in isolated mode). */
  emptyMemory?: () => TeamMemory;
}): Promise<RunSummary> {
  const { memory: mem, freshMemory, llm, emit } = opts;
  const mode: MemoryMode = opts.mode ?? "shared";
  const isolated = mode === "isolated";
  const pace = opts.paceMs ?? 0;
  const tick = async () => {
    if (pace) await sleep(pace);
  };
  const llmByAgent: Record<AgentId, CountingLlm> = {
    researcher: new CountingLlm(llm),
    executor: new CountingLlm(llm),
    checker: new CountingLlm(llm),
  };
  const researchCallsByAgent: Record<AgentId, number> = {
    researcher: 0,
    executor: 0,
    checker: 0,
  };
  /** A research call: the agent pays an LLM call to (re)derive a fact. */
  const research = async (agent: AgentId, factTitle: string): Promise<string> => {
    researchCallsByAgent[agent]++;
    return llmByAgent[agent].complete(
      "You are the Research agent. Answer with the facts only.",
      `${factTitle} for a coffee subscription launch.`,
    );
  };
  let collisionsAvoided = 0;
  let findingsReused = 0;
  let duplicatedTasks = 0;

  // In isolated mode each agent sees only its own private store.
  const privateStores = new Map<AgentId, TeamMemory>();
  const memFor = (agent: AgentId): TeamMemory => {
    if (!isolated) return mem;
    let store = privateStores.get(agent);
    if (!store) {
      if (!opts.emptyMemory) {
        throw new Error("runDemo: isolated mode requires an emptyMemory factory");
      }
      store = opts.emptyMemory();
      privateStores.set(agent, store);
    }
    return store;
  };

  const say = async (e: Omit<RunEvent, "ts">) => {
    await emit({ ...e, ts: Date.now() });
    await tick();
  };
  /** Live backend counters: the shared store's own meters, or the sum over
   *  every private store in isolated mode. Same computation the session-1
   *  totals use, so an incremental snapshot can never disagree with them. */
  const backendCounters = () =>
    isolated
      ? [...privateStores.values()].reduce(
          (acc, s) => {
            const c = s.counters();
            return { reads: acc.reads + c.reads, writes: acc.writes + c.writes, searches: acc.searches + c.searches };
          },
          { reads: 0, writes: 0, searches: 0 },
        )
      : mem.counters();
  /** Sideband counter update over the same event stream: the console chips
   *  tick up as the run progresses instead of sitting at 0 until the
   *  session-1 totals land. Emitted without the narrative pace — it is a
   *  meter reading, not a story beat — and it changes WHEN the numbers are
   *  shown, never what they settle at. */
  const pushCounters = async () => {
    const c = backendCounters();
    const researchCallsNow =
      researchCallsByAgent.researcher + researchCallsByAgent.executor + researchCallsByAgent.checker;
    await emit({
      type: "counters",
      ts: Date.now(),
      message:
        `counters — reads ${c.reads} · writes ${c.writes} · searches ${c.searches} · ` +
        `collisions avoided ${collisionsAvoided} · findings reused ${findingsReused}`,
      data: { ...c, collisionsAvoided, findingsReused, duplicatedTasks, researchCalls: researchCallsNow },
    });
  };
  const record = async (rec: MemoryRecord, note?: string) => {
    await say({
      type: "record",
      agent: rec.agent as AgentId,
      message: note ?? `${rec.kind} · ${rec.body.title}`,
      record: rec,
    });
    await pushCounters();
  };
  const status = async (agent: AgentId, status: string, task?: string) => {
    await say({
      type: "agent",
      agent,
      message: `${agent} → ${status}${task ? ` (${task})` : ""}`,
      data: { status, task },
    });
  };

  await say({
    type: "session",
    message: `Session 1 started — mission: ${MISSION} (memory: ${mode})`,
  });
  const task = (id: string) => TASKS.find((t) => t.id === id)!;

  // --- Research: T1 + T2 publish findings ---------------------------------
  const findings = new Map<string, MemoryRecord>();
  for (const t of [task("T1"), task("T2")]) {
    const store = memFor("researcher");
    await status("researcher", "working", t.id);
    const outcome = await claimTask(store, "researcher", t.id, t.title);
    if (outcome.outcome !== "claimed") throw new Error(`demo: researcher could not claim ${t.id}`);
    await record(outcome.claim);
    const text = await research("researcher", t.title);
    const finding = await writeFinding(store, "researcher", t.id, `Finding: ${t.title}`, text);
    findings.set(t.id, finding);
    await record(finding);
    await record(await completeClaim(store, outcome.claim, "researcher"));
    await status("researcher", "idle");
  }

  // --- Execute: T3 must reuse F1 via semantic search -----------------------
  {
    const t = task("T3");
    const store = memFor("executor");
    await status("executor", "working", t.id);
    const hits = await store.search("coffee subscription price band pricing", "executor", 5);
    let f1 = hits.find((h) => h.kind === "finding" && h.task_id === "T1");
    if (f1) {
      findingsReused++;
      await say({
        type: "reuse",
        agent: "executor",
        message:
          `REUSE: executor found researcher's finding ${f1.id} via memory_search and uses it ` +
          `directly — executor research calls for this fact: 0 (researcher already paid them).`,
        record: f1,
        data: { finding_id: f1.id, by: "executor", executor_research_calls: 0 },
      });
      await pushCounters();
    } else if (isolated) {
      // No shared memory: the finding exists, but in the RESEARCHER's private
      // store where the executor can never see it. The executor pays again.
      await say({
        type: "info",
        agent: "executor",
        message:
          `NO SHARED MEMORY: executor searched its own private store and found nothing — ` +
          `it pays its own research call for the pricing facts the researcher already derived.`,
      });
      const text = await research("executor", task("T1").title);
      f1 = await writeFinding(store, "executor", "T1", `Finding: ${task("T1").title}`, text);
      await record(f1);
    }
    if (!f1) throw new Error("demo: executor could not find the pricing finding in shared memory");
    const outcome = await claimTask(store, "executor", t.id, t.title);
    if (outcome.outcome !== "claimed") throw new Error("demo: executor could not claim T3");
    await record(outcome.claim);
    const draft = await llmByAgent.executor.complete(
      "You are the Execute agent. Draft from the shared finding, do not invent numbers.",
      `Draft the pricing section of the launch brief. Shared finding: ${f1.body.text}`,
    );
    const deliverable = await writeFinding(store, "executor", t.id, `Deliverable: ${t.title}`, draft, {
      reused_finding_id: f1.id,
    });
    await record(deliverable);
    await record(await completeClaim(store, outcome.claim, "executor"));
    await status("executor", "idle");
  }

  // --- Execute: T4 reuses F2 via a board scan ------------------------------
  {
    const t = task("T4");
    const store = memFor("executor");
    await status("executor", "working", t.id);
    const board = await store.getAll();
    let f2 = board.find((r) => r.kind === "finding" && r.task_id === "T2");
    if (f2) {
      findingsReused++;
      await say({
        type: "reuse",
        agent: "executor",
        message:
          `REUSE: executor picked researcher's finding ${f2.id} off the shared board ` +
          `(memory_get_all) — no new survey needed.`,
        record: f2,
        data: { finding_id: f2.id, by: "executor", executor_research_calls: 0 },
      });
      await pushCounters();
    } else if (isolated) {
      await say({
        type: "info",
        agent: "executor",
        message:
          `NO SHARED MEMORY: the packaging finding is not on executor's private board — ` +
          `it pays its own research call for facts the researcher already derived.`,
      });
      const text = await research("executor", task("T2").title);
      f2 = await writeFinding(store, "executor", "T2", `Finding: ${task("T2").title}`, text);
      await record(f2);
    }
    if (!f2) throw new Error("demo: executor could not find the packaging finding on the board");
    const outcome = await claimTask(store, "executor", t.id, t.title);
    if (outcome.outcome !== "claimed") throw new Error("demo: executor could not claim T4");
    await record(outcome.claim);
    const draft = await llmByAgent.executor.complete(
      "You are the Execute agent. Draft from the shared finding.",
      `Draft the welcome email. Shared finding: ${f2.body.text}`,
    );
    await record(await writeFinding(store, "executor", t.id, `Deliverable: ${t.title}`, draft, {
      reused_finding_id: f2.id,
    }));
    await record(await completeClaim(store, outcome.claim, "executor"));
    await status("executor", "idle");
  }

  // --- Collision on T5: two agents, one task, claim protocol decides -------
  if (isolated) {
    const t = COLLISION_TASK;
    const execStore = memFor("executor");
    const rivalStore = memFor(COLLISION_RIVAL);
    await say({
      type: "info",
      message:
        `Both executor and ${COLLISION_RIVAL} reach for ${t.id} ("${t.title}") in the same round — ` +
        `but there is no shared board: each scans only its own private store, sees the task as free, and claims it.`,
    });
    await status("executor", "working", t.id);
    await status(COLLISION_RIVAL, "working", t.id);
    const execOutcome = await claimTask(execStore, "executor", t.id, t.title);
    if (execOutcome.outcome !== "claimed") throw new Error("demo(isolated): executor should claim T5 in its own store");
    await record(execOutcome.claim);
    const rivalOutcome = await claimTask(rivalStore, COLLISION_RIVAL, t.id, t.title);
    if (rivalOutcome.outcome !== "claimed") throw new Error("demo(isolated): rival should claim T5 in its own store");
    await record(rivalOutcome.claim);
    duplicatedTasks++;
    await say({
      type: "duplication",
      agent: COLLISION_RIVAL,
      message:
        `DUPLICATED WORK: with no shared claim board, ${COLLISION_RIVAL} cannot see executor's ` +
        `claim on ${t.id} — both agents write the FAQ shipping answer. The team pays twice for one task.`,
      data: { task_id: t.id, duplicated_by: ["executor", COLLISION_RIVAL] },
    });
    await pushCounters();
    const execAnswer = await llmByAgent.executor.complete(
      "You are the Execute agent.",
      "Write the FAQ shipping answer for the coffee subscription.",
    );
    await record(await writeFinding(execStore, "executor", t.id, `Deliverable: ${t.title}`, execAnswer));
    await record(await completeClaim(execStore, execOutcome.claim, "executor"));
    await status("executor", "idle");
    const rivalAnswer = await llmByAgent[COLLISION_RIVAL].complete(
      "You are the Check agent.",
      "Write the FAQ shipping answer for the coffee subscription.",
    );
    await record(await writeFinding(rivalStore, COLLISION_RIVAL, t.id, `Deliverable: ${t.title}`, rivalAnswer));
    await record(await completeClaim(rivalStore, rivalOutcome.claim, COLLISION_RIVAL));
    await status(COLLISION_RIVAL, "idle");
  } else {
    const t = COLLISION_TASK;
    await say({
      type: "info",
      message:
        `Both executor and ${COLLISION_RIVAL} reach for ${t.id} ("${t.title}") in the same round — ` +
        `both scan the board before either claim lands.`,
    });
    await status("executor", "working", t.id);
    await status(COLLISION_RIVAL, "working", t.id);
    const boardForExecutor = await scanActiveClaims(mem, t.id);
    const boardForChecker = await scanActiveClaims(mem, t.id);
    if (boardForExecutor.length || boardForChecker.length) {
      throw new Error("demo: T5 board was not empty at the collision round");
    }
    const execClaim = await writeClaim(mem, "executor", t.id, t.title);
    await record(execClaim);
    const rivalClaim = await writeClaim(mem, COLLISION_RIVAL, t.id, t.title);
    await record(rivalClaim);
    const execVerdict = await verifyClaim(mem, execClaim, "executor", t.title);
    if (execVerdict.outcome !== "claimed") throw new Error("demo: executor should win the T5 race");
    const rivalVerdict = await verifyClaim(mem, rivalClaim, COLLISION_RIVAL, t.title);
    if (rivalVerdict.outcome !== "yielded") throw new Error("demo: rival should yield on T5");
    collisionsAvoided++;
    await record(rivalVerdict.own);
    await say({
      type: "collision",
      agent: COLLISION_RIVAL,
      message:
        `COLLISION AVOIDED: ${COLLISION_RIVAL} yields ${t.id} to executor (earlier claim on the ` +
        `shared board) and records the reason as a decision — no duplicated work.`,
      record: rivalVerdict.decision,
      data: { task_id: t.id, winner: "executor", yielded: COLLISION_RIVAL },
    });
    await pushCounters();
    await record(rivalVerdict.decision);
    await status(COLLISION_RIVAL, "idle");
    const answer = await llmByAgent.executor.complete(
      "You are the Execute agent.",
      "Write the FAQ shipping answer for the coffee subscription.",
    );
    await record(await writeFinding(mem, "executor", t.id, `Deliverable: ${t.title}`, answer));
    await record(await completeClaim(mem, execClaim, "executor"));
    await status("executor", "idle");
  }

  // --- Check: T6 verifies the pricing deliverable against the finding ------
  if (isolated) {
    const t = task("T6");
    const store = memFor("checker");
    await status("checker", "working", t.id);
    const outcome = await claimTask(store, "checker", t.id, t.title);
    if (outcome.outcome !== "claimed") throw new Error("demo(isolated): checker could not claim T6");
    await record(outcome.claim);
    const board = await store.getAll();
    const seesEvidence =
      board.some((r) => r.kind === "finding" && r.task_id === "T1" && r.agent === "researcher") &&
      board.some((r) => r.kind === "finding" && r.task_id === "T3");
    if (seesEvidence) throw new Error("demo(isolated): checker must NOT see other agents' records");
    await say({
      type: "info",
      agent: "checker",
      message:
        `NO SHARED MEMORY: checker cannot see the researcher's finding or the executor's draft — ` +
        `it pays its own research call and can only verify against facts it derived itself.`,
    });
    const ownFacts = await research("checker", task("T1").title);
    await record(
      await writeDecision(
        store,
        "checker",
        t.id,
        "Decision: verified against self-researched facts only",
        `Without shared memory there was no finding or draft to verify against, so the checker re-researched the pricing facts itself. Own research: ${ownFacts}`,
        { grounded_in: "own_research" },
      ),
    );
    await record(
      await writeLesson(
        store,
        "checker",
        t.id,
        "Lesson: private memory does not compound",
        "Verification done in isolation cannot check a teammate's evidence; the team paid for the same facts three times and still has no shared record of any of it.",
      ),
    );
    await record(await completeClaim(store, outcome.claim, "checker"));
    await status("checker", "done");
  } else {
    const t = task("T6");
    await status("checker", "working", t.id);
    const outcome = await claimTask(mem, "checker", t.id, t.title);
    if (outcome.outcome !== "claimed") throw new Error("demo: checker could not claim T6");
    await record(outcome.claim);
    const board = await mem.getAll();
    const f1 = board.find((r) => r.kind === "finding" && r.task_id === "T1");
    const deliverable = board.find(
      (r) => r.kind === "finding" && r.task_id === "T3" && r.body.title.startsWith("Deliverable"),
    );
    if (!f1 || !deliverable) throw new Error("demo: checker is missing records to verify against");
    const verdict = await llmByAgent.checker.complete(
      "You are the Check agent. Verify the draft against the finding.",
      `Check the pricing draft "${deliverable.body.text}" against the research finding "${f1.body.text}".`,
    );
    await record(
      await writeDecision(mem, "checker", t.id, "Decision: pricing section approved", verdict, {
        checked_deliverable_id: deliverable.id,
        against_finding_id: f1.id,
      }),
    );
    await record(
      await writeLesson(
        mem,
        "checker",
        t.id,
        "Lesson: cite the shared finding",
        "Pricing drafts must cite the shared finding id they are grounded in; verification took one board read because the finding was already in shared memory.",
      ),
    );
    await record(await completeClaim(mem, outcome.claim, "checker"));
    await status("checker", "done");
  }

  const counters1 = backendCounters();
  const researchCalls =
    researchCallsByAgent.researcher + researchCallsByAgent.executor + researchCallsByAgent.checker;
  await say({
    type: "counters",
    message:
      `Session 1 counters — reads ${counters1.reads} · writes ${counters1.writes} · ` +
      `searches ${counters1.searches} · collisions avoided ${collisionsAvoided} · findings reused ${findingsReused}` +
      (isolated ? ` · duplicated tasks ${duplicatedTasks} · research calls ${researchCalls}` : ""),
    data: { ...counters1, collisionsAvoided, findingsReused, duplicatedTasks, researchCalls },
  });

  // --- Session 2: a fresh team instance recalls everything ------------------
  let recalled: MemoryRecord[];
  if (isolated) {
    await say({
      type: "session",
      message: "Session 2 started — brand-new agent processes, each with its own private memory again.",
    });
    // A new team instance gets new private stores: empty by construction.
    if (!opts.emptyMemory) throw new Error("runDemo: isolated mode requires an emptyMemory factory");
    recalled = [];
    for (let i = 0; i < 3; i++) {
      recalled.push(...(await opts.emptyMemory().getAll()));
    }
    await say({
      type: "recall",
      message:
        `RECALL: the new session remembers 0 records — every agent's memory was private, so the ` +
        `findings, the decision and the lesson from session 1 are gone. The team starts from scratch.`,
      data: { recalled: [] },
    });
  } else {
    await say({ type: "session", message: "Session 2 started — brand-new agent processes, same datapack." });
    const mem2 = freshMemory();
    recalled = await mem2.getAll();
    await say({
      type: "recall",
      message:
        `RECALL: the new session reads the shared datapack and remembers all ${recalled.length} records ` +
        `(${recalled.filter((r) => r.kind === "finding").length} findings · ` +
        `${recalled.filter((r) => r.kind === "decision").length} decisions · ` +
        `${recalled.filter((r) => r.kind === "lesson").length} lessons · ` +
        `${recalled.filter((r) => r.kind === "claim").length} claims) — nothing was re-asked or re-researched.`,
      data: { recalled: recalled.map((r) => ({ id: r.id, kind: r.kind, task_id: r.task_id, agent: r.agent, status: r.status, title: r.body.title })) },
    });
  }

  return {
    mode,
    records: recalled,
    collisionsAvoided,
    findingsReused,
    duplicatedTasks,
    researchCallsByAgent: { ...researchCallsByAgent },
    researchCalls,
    recalledCount: recalled.length,
    searchesSpent: counters1.searches,
    reads: counters1.reads,
    writes: counters1.writes,
    llmCallsByAgent: {
      researcher: llmByAgent.researcher.calls,
      executor: llmByAgent.executor.calls,
      checker: llmByAgent.checker.calls,
    },
    backend: isolated
      ? (privateStores.values().next().value?.backendName ?? mem.backendName)
      : mem.backendName,
  };
}
