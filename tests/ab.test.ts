import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LocalBackend } from "../src/meko/index.js";
import { StubLlm } from "../src/llm/client.js";
import { runDemo, type MemoryMode, type RunSummary } from "../src/agents/runner.js";

/**
 * The A/B harness: the same scenario on the same runner, once with a
 * shared datapack and once with a private empty store per agent. The
 * assertions are the submission's core measurement, so they are exact.
 */
async function runMode(mode: MemoryMode): Promise<RunSummary> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `teambrain-ab-test-${mode}-`));
  try {
    const sharedFile = path.join(dir, "shared.json");
    let n = 0;
    return await runDemo({
      memory: new LocalBackend(sharedFile),
      freshMemory: () => new LocalBackend(sharedFile),
      emptyMemory: () => new LocalBackend(path.join(dir, `private-${++n}.json`)),
      llm: new StubLlm(),
      emit: () => {},
      mode,
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

describe("A/B: shared memory vs isolated private stores", () => {
  it("shared mode keeps the slice-1 numbers and pays research once", async () => {
    const s = await runMode("shared");
    expect(s.mode).toBe("shared");
    expect([s.reads, s.writes, s.searchesSpent]).toEqual([16, 22, 1]);
    expect(s.collisionsAvoided).toBe(1);
    expect(s.findingsReused).toBe(2);
    expect(s.duplicatedTasks).toBe(0);
    expect(s.researchCalls).toBe(2);
    expect(s.researchCallsByAgent).toEqual({ researcher: 2, executor: 0, checker: 0 });
    expect(s.recalledCount).toBe(15);
  });

  it("isolated mode re-pays research, duplicates the collided task, forgets everything", async () => {
    const s = await runMode("isolated");
    expect(s.mode).toBe("isolated");
    expect(s.findingsReused).toBe(0);
    expect(s.collisionsAvoided).toBe(0);
    expect(s.duplicatedTasks).toBe(1);
    expect(s.researchCalls).toBe(5);
    expect(s.researchCallsByAgent).toEqual({ researcher: 2, executor: 2, checker: 1 });
    expect(s.recalledCount).toBe(0);
    expect(s.records).toEqual([]);
  });
});
