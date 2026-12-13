/**
 * Headless demo: `npm run demo`
 * Runs the full TeamBrain loop and prints the shared-memory event log.
 * Default: LocalBackend on a fresh store + stub LLM (no credentials, $0).
 * Set MEKO_API_KEY (+ LLM_* for a live lane) to run against real Meko.
 * Flags: --keep (reuse the existing local store instead of wiping it)
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { LocalBackend, MekoBackend, type TeamMemory } from "../src/meko/index.js";
import { createLlm } from "../src/llm/client.js";
import { runDemo, type RunEvent } from "../src/agents/runner.js";

const STORE = path.resolve(process.cwd(), "data", "demo-store.json");
const keep = process.argv.includes("--keep");

function makeMemory(): TeamMemory {
  if (process.env.MEKO_API_KEY) {
    return new MekoBackend({
      apiKey: process.env.MEKO_API_KEY,
      datapackName: process.env.MEKO_DATAPACK_NAME ?? "contextcon-team-memory",
      datapackId: process.env.MEKO_DATAPACK_ID,
    });
  }
  return new LocalBackend(STORE);
}

function printEvent(e: RunEvent): void {
  const tag = e.type.toUpperCase().padEnd(9);
  const who = e.agent ? `[${e.agent}] ` : "";
  console.log(`${tag} ${who}${e.message}`);
  if (e.type === "recall" && e.data?.recalled) {
    for (const r of e.data.recalled as { kind: string; task_id: string | null; agent: string; status: string; title: string }[]) {
      console.log(`          · ${r.kind.padEnd(8)} ${r.task_id ?? "—"} · ${r.agent} · ${r.status} · ${r.title}`);
    }
  }
}

async function main(): Promise<void> {
  if (!process.env.MEKO_API_KEY && !keep) {
    await fs.rm(STORE, { force: true });
  }
  const llm = createLlm();
  console.log(`backend: ${process.env.MEKO_API_KEY ? "meko" : "local"} · llm: ${llm.name}`);
  const summary = await runDemo({
    memory: makeMemory(),
    freshMemory: makeMemory,
    llm,
    emit: printEvent,
  });
  console.log("\n=== SUMMARY ===");
  console.log(`records in shared memory : ${summary.records.length}`);
  console.log(`collisions avoided       : ${summary.collisionsAvoided}`);
  console.log(`findings reused          : ${summary.findingsReused}`);
  console.log(`research calls (llm)     : ${summary.researchCalls} ${JSON.stringify(summary.researchCallsByAgent)}`);
  console.log(`duplicated tasks         : ${summary.duplicatedTasks}`);
  console.log(`memory reads / writes    : ${summary.reads} / ${summary.writes}`);
  console.log(`memory searches spent    : ${summary.searchesSpent}`);
  console.log(`llm calls by agent       : ${JSON.stringify(summary.llmCallsByAgent)}`);
}

main().catch((err: unknown) => {
  console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
