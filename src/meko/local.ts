import { promises as fs } from "node:fs";
import path from "node:path";
import {
  fromEnvelope,
  toEnvelope,
  type Counters,
  type MemoryRecord,
  type NewRecord,
  type TeamMemory,
} from "./types.js";

interface StoredRecord {
  id: string;
  agent_id: string;
  text: string;
  metadata: Record<string, string>;
}

interface StoreFile {
  seq: number;
  records: StoredRecord[];
}

/**
 * LocalBackend — a JSON-file stand-in with the same semantics as the Meko
 * backend: newest→oldest listing, writer-only updates, no dedupe on add.
 * Used for all dev/test runs so the lifetime Meko free-tier meters are
 * never burned on trials.
 */
export class LocalBackend implements TeamMemory {
  readonly backendName = "local";
  private readonly file: string;
  private store: StoreFile = { seq: 0, records: [] };
  private loaded = false;
  private readonly counts: Counters = { reads: 0, writes: 0, searches: 0 };

  constructor(file: string) {
    this.file = file;
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(this.file, "utf8");
      this.store = JSON.parse(raw) as StoreFile;
    } catch {
      this.store = { seq: 0, records: [] };
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(this.store, null, 2), "utf8");
  }

  private toRecord(stored: StoredRecord, seq: number): MemoryRecord | null {
    return fromEnvelope(stored.id, stored.text, seq);
  }

  async add(rec: NewRecord, agentId: string): Promise<MemoryRecord> {
    await this.load();
    const ts = Date.now();
    const seq = ++this.store.seq;
    const stored: StoredRecord = {
      id: `mem_${seq}`,
      agent_id: agentId,
      text: toEnvelope({ ...rec, agent: agentId, ts }),
      metadata: { kind: rec.kind, task_id: rec.task_id ?? "" },
    };
    this.store.records.push(stored);
    await this.persist();
    this.counts.writes++;
    const out = this.toRecord(stored, seq);
    if (!out) throw new Error("local backend: envelope round-trip failed");
    return out;
  }

  async getAll(opts?: { limit?: number }): Promise<MemoryRecord[]> {
    await this.load();
    this.counts.reads++;
    const out: MemoryRecord[] = [];
    // newest → oldest, mirroring memory_get_all paging order
    for (let i = this.store.records.length - 1; i >= 0; i--) {
      const stored = this.store.records[i]!;
      const rec = this.toRecord(stored, i + 1);
      if (rec) out.push(rec);
      if (opts?.limit && out.length >= opts.limit) break;
    }
    return out;
  }

  async getById(id: string): Promise<MemoryRecord | null> {
    await this.load();
    this.counts.reads++;
    const idx = this.store.records.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    return this.toRecord(this.store.records[idx]!, idx + 1);
  }

  async update(id: string, rec: NewRecord, agentId: string): Promise<MemoryRecord> {
    await this.load();
    const idx = this.store.records.findIndex((r) => r.id === id);
    if (idx < 0) throw new Error(`local backend: no such record ${id}`);
    const stored = this.store.records[idx]!;
    if (stored.agent_id !== agentId) {
      throw new Error(
        `local backend: memory_update requires the writer agent_id (${stored.agent_id}), got ${agentId}`,
      );
    }
    const prev = this.toRecord(stored, idx + 1);
    const ts = prev?.ts ?? Date.now();
    stored.text = toEnvelope({ ...rec, agent: agentId, ts });
    stored.metadata = { kind: rec.kind, task_id: rec.task_id ?? "" };
    await this.persist();
    this.counts.writes++;
    const out = this.toRecord(stored, idx + 1);
    if (!out) throw new Error("local backend: envelope round-trip failed");
    return out;
  }

  async search(query: string, _agentId: string, limit = 10): Promise<MemoryRecord[]> {
    await this.load();
    this.counts.searches++;
    // Local stand-in for semantic search: keyword overlap scoring.
    // The Meko backend performs the real semantic+keyword ranking.
    const terms = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const scored: { rec: MemoryRecord; score: number }[] = [];
    for (let i = 0; i < this.store.records.length; i++) {
      const rec = this.toRecord(this.store.records[i]!, i + 1);
      if (!rec) continue;
      const hay = `${rec.kind} ${rec.task_id ?? ""} ${rec.body.title} ${rec.body.text}`.toLowerCase();
      const score = terms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
      if (score > 0) scored.push({ rec, score });
    }
    scored.sort((a, b) => b.score - a.score || b.rec.seq - a.rec.seq);
    return scored.slice(0, limit).map((s) => s.rec);
  }

  counters(): Counters {
    return { ...this.counts };
  }
}
