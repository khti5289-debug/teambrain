import { describe, expect, it } from "vitest";
import type { TeamMemory } from "../src/meko/index.js";

/**
 * The adapter contract: every backend must behave identically here.
 * The same suite runs against LocalBackend and against MekoBackend
 * (over a mock MCP transport), so the Meko path is contract-proven
 * before any live key exists.
 */
export function teamMemoryContract(name: string, make: () => Promise<TeamMemory>) {
  describe(`TeamMemory contract — ${name}`, () => {
    it("adds and reads back a record with its envelope intact", async () => {
      const mem = await make();
      const rec = await mem.add(
        { kind: "finding", task_id: "T1", status: "note", body: { title: "F", text: "fact one" } },
        "researcher",
      );
      expect(rec.id).toBeTruthy();
      expect(rec.agent).toBe("researcher");
      const back = await mem.getById(rec.id);
      expect(back?.body.text).toBe("fact one");
      expect(back?.kind).toBe("finding");
    });

    it("lists newest → oldest", async () => {
      const mem = await make();
      const a = await mem.add(
        { kind: "finding", task_id: "T1", status: "note", body: { title: "A", text: "first" } },
        "researcher",
      );
      const b = await mem.add(
        { kind: "finding", task_id: "T2", status: "note", body: { title: "B", text: "second" } },
        "researcher",
      );
      const all = await mem.getAll();
      expect(all.map((r) => r.id)).toEqual([b.id, a.id]);
    });

    it("stores duplicate text twice (no dedupe, like Meko)", async () => {
      const mem = await make();
      const rec = { kind: "lesson", task_id: null, status: "note", body: { title: "L", text: "same" } } as const;
      await mem.add(rec, "checker");
      await mem.add(rec, "checker");
      expect((await mem.getAll()).length).toBe(2);
    });

    it("lets the writer update, refuses anyone else", async () => {
      const mem = await make();
      const rec = await mem.add(
        { kind: "claim", task_id: "T9", status: "held", body: { title: "C", text: "held" } },
        "executor",
      );
      const updated = await mem.update(rec.id, { ...rec, status: "done" }, "executor");
      expect(updated.status).toBe("done");
      await expect(mem.update(rec.id, { ...rec, status: "held" }, "checker")).rejects.toThrow();
    });

    it("searches by content and counts the search", async () => {
      const mem = await make();
      await mem.add(
        { kind: "finding", task_id: "T1", status: "note", body: { title: "Pricing", text: "the price band is $14 to $22" } },
        "researcher",
      );
      const hits = await mem.search("price band", "executor");
      expect(hits.length).toBe(1);
      expect(mem.counters().searches).toBe(1);
    });

    it("counts reads and writes", async () => {
      const mem = await make();
      await mem.add(
        { kind: "decision", task_id: null, status: "note", body: { title: "D", text: "decided" } },
        "checker",
      );
      await mem.getAll();
      const c = mem.counters();
      expect(c.writes).toBe(1);
      expect(c.reads).toBeGreaterThanOrEqual(1);
    });
  });
}
