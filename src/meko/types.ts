/**
 * TeamMemory — the ONE interface every agent talks to.
 *
 * Meko has no typed collections and no claim primitive (see docs/DISSECTION.md),
 * so the four record kinds are structured memory records: the memory `text`
 * carries a JSON envelope and `metadata` mirrors kind/task_id for filtering.
 * This file is the single source of truth for that envelope — the adapter,
 * the agents, the server and the UI all import from here.
 */

export type RecordKind = "claim" | "finding" | "decision" | "lesson";

/** Claim lifecycle: held → done | released | superseded. Other kinds use "note". */
export type RecordStatus = "held" | "done" | "released" | "superseded" | "note";

export interface RecordBody {
  /** Short human-readable title shown in the event stream. */
  title: string;
  /** Full text of the record (finding content, decision rationale, lesson...). */
  text: string;
  /** Optional structured extras (e.g. { reused_finding_id } on a deliverable). */
  [key: string]: unknown;
}

export interface NewRecord {
  kind: RecordKind;
  task_id: string | null;
  status: RecordStatus;
  body: RecordBody;
}

export interface MemoryRecord extends NewRecord {
  /** Backend-assigned memory id. */
  id: string;
  /** agent_id of the writer. Only the writer may update the record. */
  agent: string;
  /** Epoch milliseconds when the record was written. */
  ts: number;
  /** Monotonic insertion order within the backend (tie-breaks equal ts). */
  seq: number;
}

export interface Counters {
  reads: number;
  writes: number;
  searches: number;
}

export interface TeamMemory {
  /** Store a new record. `agentId` becomes the record's writer identity. */
  add(rec: NewRecord, agentId: string): Promise<MemoryRecord>;
  /**
   * List records newest → oldest. Board scans and the event stream read
   * through this (mirrors Meko `memory_get_all`, which is unmetered).
   */
  getAll(opts?: { limit?: number }): Promise<MemoryRecord[]>;
  getById(id: string): Promise<MemoryRecord | null>;
  /**
   * Replace a record (status transitions). Throws if `agentId` is not the
   * original writer — mirrors Meko `memory_update` semantics.
   */
  update(id: string, rec: NewRecord, agentId: string): Promise<MemoryRecord>;
  /**
   * Semantic search (Meko `memory_search`). Metered on Meko's free tier —
   * spend sparingly; every call is counted in `counters().searches`.
   */
  search(query: string, agentId: string, limit?: number): Promise<MemoryRecord[]>;
  counters(): Counters;
  /** Human-readable backend name for logs/UI. */
  readonly backendName: string;
}

/** Serialize a record into the envelope stored as Meko memory `text`. */
export function toEnvelope(rec: NewRecord & { agent: string; ts: number }): string {
  return JSON.stringify({
    kind: rec.kind,
    task_id: rec.task_id,
    agent: rec.agent,
    status: rec.status,
    ts: rec.ts,
    body: rec.body,
  });
}

/** Parse an envelope back out of a memory `text`. Returns null for foreign text. */
export function fromEnvelope(
  id: string,
  text: string,
  seq: number,
): MemoryRecord | null {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !["claim", "finding", "decision", "lesson"].includes(String(parsed.kind)) ||
      typeof parsed.body !== "object" ||
      parsed.body === null
    ) {
      return null;
    }
    return {
      id,
      kind: parsed.kind as RecordKind,
      task_id: (parsed.task_id as string | null) ?? null,
      agent: String(parsed.agent ?? ""),
      status: (parsed.status as RecordStatus) ?? "note",
      ts: Number(parsed.ts ?? 0),
      seq,
      body: parsed.body as RecordBody,
    };
  } catch {
    return null;
  }
}

/** Metadata mirror sent alongside the envelope (Meko metadata filtering). */
export function toMetadata(rec: NewRecord): Record<string, string> {
  return {
    kind: rec.kind,
    task_id: rec.task_id ?? "",
  };
}
