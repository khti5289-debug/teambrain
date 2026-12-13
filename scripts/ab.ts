/**
 * A/B measurement: `npm run ab`
 * Runs the SAME scenario twice on LocalBackend — once with one shared
 * datapack (the TeamBrain design) and once with a private empty store per
 * agent (no shared memory) — then prints the comparison and writes it to
 * ab-results.json. These are the numbers docs/METRICS.md quotes; they are
 * measured, never estimated. Memory is always local here: A/B iterations
 * must not burn Meko's lifetime free-tier meters.
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalBackend } from "../src/meko/index.js";
import { createLlm } from "../src/llm/client.js";
import { runDemo, type MemoryMode, type RunSummary } from "../src/agents/runner.js";

async function runMode(mode: MemoryMode): Promise<RunSummary> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `teambrain-ab-${mode}-`));
  try {
    const sharedFile = path.join(dir, "shared.json");
    let n = 0;
    return await runDemo({
      memory: new LocalBackend(sharedFile),
      freshMemory: () => new LocalBackend(sharedFile),
      emptyMemory: () => new LocalBackend(path.join(dir, `private-${++n}.json`)),
      llm: createLlm(),
      emit: () => {},
      mode,
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function row(label: string, shared: number, isolated: number): string {
  const delta = isolated - shared;
  const d = delta === 0 ? "0" : delta > 0 ? `+${delta}` : `${delta}`;
  return `${label.padEnd(34)} ${String(shared).padStart(7)} ${String(isolated).padStart(9)} ${d.padStart(7)}`;
}

async function main(): Promise<void> {
  const shared = await runMode("shared");
  const isolated = await runMode("isolated");
  const totalCalls = (s: RunSummary) =>
    Object.values(s.llmCallsByAgent).reduce((a, b) => a + b, 0);

  console.log(`\nA/B — same scenario, same agents, same LLM (${createLlm().name})`);
  console.log(`${"metric".padEnd(34)} ${"shared".padStart(7)} ${"isolated".padStart(9)} ${"delta".padStart(7)}`);
  console.log("-".repeat(62));
  console.log(row("LLM research calls", shared.researchCalls, isolated.researchCalls));
  console.log(row("LLM calls (total)", totalCalls(shared), totalCalls(isolated)));
  console.log(row("memory reads", shared.reads, isolated.reads));
  console.log(row("memory writes", shared.writes, isolated.writes));
  console.log(row("memory searches spent", shared.searchesSpent, isolated.searchesSpent));
  console.log(row("findings reused", shared.findingsReused, isolated.findingsReused));
  console.log(row("collisions avoided", shared.collisionsAvoided, isolated.collisionsAvoided));
  console.log(row("tasks duplicated", shared.duplicatedTasks, isolated.duplicatedTasks));
  console.log(row("records recalled by session 2", shared.recalledCount, isolated.recalledCount));
  console.log(
    `\nresearch calls by agent — shared ${JSON.stringify(shared.researchCallsByAgent)} · isolated ${JSON.stringify(isolated.researchCallsByAgent)}`,
  );

  const out = { generated_at: new Date().toISOString(), shared, isolated };
  const file = path.resolve(process.cwd(), "ab-results.json");
  await fs.writeFile(file, JSON.stringify(out, null, 2), "utf8");
  console.log(`wrote ${file}`);
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
