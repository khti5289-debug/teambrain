import type { MemoryRecord, NewRecord, TeamMemory } from "./types.js";

/**
 * The claim / conflict-avoidance protocol — TeamBrain's coordination layer
 * on top of Meko's shared memory. Implemented ONCE here, above the backends,
 * so every backend gets identical protocol behavior.
 *
 * Protocol:
 *  1. Scan the board (memory_get_all) for an active claim on the task.
 *  2. If another agent holds it → blocked, no write (the common case).
 *  3. If free → write a claim (status held), then re-read and verify this
 *     claim is the earliest active one. If a racing claim beat it, yield:
 *     mark own claim superseded and write a decision record explaining why.
 *  4. On finish, the owner transitions the claim to done/released via
 *     update (backends enforce writer-only updates).
 */

export function isActiveClaim(rec: MemoryRecord): boolean {
  return rec.kind === "claim" && rec.status === "held";
}

/** Earliest = smallest ts, ties broken by insertion order then id. */
export function compareClaims(a: MemoryRecord, b: MemoryRecord): number {
  if (a.ts !== b.ts) return a.ts - b.ts;
  if (a.seq !== b.seq) return a.seq - b.seq;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export async function scanActiveClaims(
  mem: TeamMemory,
  taskId: string,
): Promise<MemoryRecord[]> {
  const all = await mem.getAll();
  return all
    .filter((r) => r.task_id === taskId && isActiveClaim(r))
    .sort(compareClaims);
}

export async function writeClaim(
  mem: TeamMemory,
  agentId: string,
  taskId: string,
  title: string,
): Promise<MemoryRecord> {
  return mem.add(
    {
      kind: "claim",
      task_id: taskId,
      status: "held",
      body: { title: `Claim: ${title}`, text: `${agentId} holds task ${taskId} (${title}).` },
    },
    agentId,
  );
}

export type ClaimOutcome =
  | { outcome: "claimed"; claim: MemoryRecord }
  | { outcome: "blocked"; holder: MemoryRecord }
  | { outcome: "yielded"; own: MemoryRecord; winner: MemoryRecord; decision: MemoryRecord };

/**
 * Verify a just-written claim against the board. If an earlier active claim
 * by another agent exists, this agent yields: its own claim is marked
 * superseded and a decision record explains the yield.
 */
export async function verifyClaim(
  mem: TeamMemory,
  own: MemoryRecord,
  agentId: string,
  taskTitle: string,
): Promise<ClaimOutcome> {
  const active = await scanActiveClaims(mem, own.task_id!);
  const winner = active[0];
  if (!winner || winner.id === own.id) {
    return { outcome: "claimed", claim: own };
  }
  const superseded = await mem.update(
    own.id,
    { ...own, status: "superseded" },
    agentId,
  );
  const decision = await mem.add(
    {
      kind: "decision",
      task_id: own.task_id,
      status: "note",
      body: {
        title: `Yielded ${own.task_id} to ${winner.agent}`,
        text:
          `${agentId} also claimed "${taskTitle}" (${own.task_id}) but ${winner.agent}'s ` +
          `claim was earlier on the shared board. ${agentId} yields to avoid duplicated ` +
          `work and records the reason here instead of racing.`,
        yielded_to: winner.agent,
        winner_claim_id: winner.id,
      },
    },
    agentId,
  );
  return { outcome: "yielded", own: superseded, winner, decision };
}

/** Normal path: scan first; only write a claim when the task looks free. */
export async function claimTask(
  mem: TeamMemory,
  agentId: string,
  taskId: string,
  taskTitle: string,
): Promise<ClaimOutcome> {
  const active = await scanActiveClaims(mem, taskId);
  const heldByOther = active.find((c) => c.agent !== agentId);
  if (heldByOther) return { outcome: "blocked", holder: heldByOther };
  const own = active.find((c) => c.agent === agentId);
  if (own) return { outcome: "claimed", claim: own };
  const written = await writeClaim(mem, agentId, taskId, taskTitle);
  return verifyClaim(mem, written, agentId, taskTitle);
}

async function transition(
  mem: TeamMemory,
  claim: MemoryRecord,
  agentId: string,
  status: "done" | "released",
): Promise<MemoryRecord> {
  if (claim.agent !== agentId) {
    throw new Error(`claim transitions are owner-only: ${claim.id} belongs to ${claim.agent}`);
  }
  return mem.update(claim.id, { ...claim, status }, agentId);
}

export const completeClaim = (
  mem: TeamMemory,
  claim: MemoryRecord,
  agentId: string,
) => transition(mem, claim, agentId, "done");

export const releaseClaim = (
  mem: TeamMemory,
  claim: MemoryRecord,
  agentId: string,
) => transition(mem, claim, agentId, "released");

function writer(kind: NewRecord["kind"]) {
  return (
    mem: TeamMemory,
    agentId: string,
    taskId: string | null,
    title: string,
    text: string,
    extra?: Record<string, unknown>,
  ): Promise<MemoryRecord> =>
    mem.add(
      { kind, task_id: taskId, status: "note", body: { title, text, ...extra } },
      agentId,
    );
}

export const writeFinding = writer("finding");
export const writeDecision = writer("decision");
export const writeLesson = writer("lesson");
