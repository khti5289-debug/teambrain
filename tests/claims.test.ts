import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  LocalBackend,
  claimTask,
  completeClaim,
  fromEnvelope,
  scanActiveClaims,
  toEnvelope,
  verifyClaim,
  writeClaim,
  type TeamMemory,
} from "../src/meko/index.js";

async function freshMemory(): Promise<TeamMemory> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "teambrain-claims-"));
  return new LocalBackend(path.join(dir, "store.json"));
}

describe("envelope", () => {
  it("round-trips through text", () => {
    const text = toEnvelope({
      kind: "finding",
      task_id: "T1",
      status: "note",
      body: { title: "t", text: "body" },
      agent: "researcher",
      ts: 123,
    });
    const back = fromEnvelope("mem_1", text, 7);
    expect(back).toMatchObject({ id: "mem_1", kind: "finding", task_id: "T1", agent: "researcher", seq: 7 });
    expect(back?.body.text).toBe("body");
  });

  it("rejects foreign text", () => {
    expect(fromEnvelope("x", "just a plain memory", 1)).toBeNull();
    expect(fromEnvelope("x", "{not json", 1)).toBeNull();
  });
});

describe("claim protocol", () => {
  it("claims a free task and completes it", async () => {
    const mem = await freshMemory();
    const outcome = await claimTask(mem, "executor", "T1", "Do the thing");
    expect(outcome.outcome).toBe("claimed");
    if (outcome.outcome !== "claimed") throw new Error("unreachable");
    const done = await completeClaim(mem, outcome.claim, "executor");
    expect(done.status).toBe("done");
    expect(await scanActiveClaims(mem, "T1")).toHaveLength(0);
  });

  it("blocks a second agent without writing anything", async () => {
    const mem = await freshMemory();
    await claimTask(mem, "executor", "T1", "Do the thing");
    const before = (await mem.getAll()).length;
    const outcome = await claimTask(mem, "checker", "T1", "Do the thing");
    expect(outcome.outcome).toBe("blocked");
    if (outcome.outcome === "blocked") expect(outcome.holder.agent).toBe("executor");
    expect((await mem.getAll()).length).toBe(before);
  });

  it("resolves a race: earlier claim wins, loser yields with a decision record", async () => {
    const mem = await freshMemory();
    // Both agents scanned an empty board, then both wrote claims.
    const first = await writeClaim(mem, "executor", "T5", "Shared task");
    const second = await writeClaim(mem, "checker", "T5", "Shared task");
    const v1 = await verifyClaim(mem, first, "executor", "Shared task");
    expect(v1.outcome).toBe("claimed");
    const v2 = await verifyClaim(mem, second, "checker", "Shared task");
    expect(v2.outcome).toBe("yielded");
    if (v2.outcome !== "yielded") throw new Error("unreachable");
    expect(v2.own.status).toBe("superseded");
    expect(v2.decision.kind).toBe("decision");
    expect(v2.decision.body.yielded_to).toBe("executor");
    const active = await scanActiveClaims(mem, "T5");
    expect(active).toHaveLength(1);
    expect(active[0]!.agent).toBe("executor");
  });

  it("refuses claim transitions by a non-owner", async () => {
    const mem = await freshMemory();
    const outcome = await claimTask(mem, "executor", "T2", "Owned task");
    if (outcome.outcome !== "claimed") throw new Error("unreachable");
    await expect(completeClaim(mem, outcome.claim, "checker")).rejects.toThrow();
  });
});
