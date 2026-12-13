/**
 * Demo server — `npm run server`
 * Serves the mission-control UI and streams the demo run's events live (SSE).
 * Defaults to LocalBackend + stub LLM so it runs anywhere with zero setup;
 * set MEKO_API_KEY (and LLM_*) to run the same UI against live Meko.
 */
import { createServer, type ServerResponse } from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LocalBackend, MekoBackend, type TeamMemory } from "../meko/index.js";
import { createLlm } from "../llm/client.js";
import { runDemo, type RunEvent, type RunSummary } from "../agents/runner.js";
import { AGENTS, type AgentId } from "../agents/scenario.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const UI_DIR = path.join(ROOT, "ui");
const STORE = path.join(ROOT, "data", "server-store.json");
const PORT = Number(process.env.PORT ?? 4173);

/** Honest badge data for the UI: which backend and which LLM lane are live. */
const BACKEND_NAME = process.env.MEKO_API_KEY ? "meko" : "local";
let LLM_NAME = "unconfigured";
try {
  LLM_NAME = createLlm().name;
} catch {
  LLM_NAME = "misconfigured";
}

interface AgentState {
  status: string;
  task: string | null;
}

const agentState: Record<AgentId, AgentState> = {
  researcher: { status: "idle", task: null },
  executor: { status: "idle", task: null },
  checker: { status: "idle", task: null },
};
let events: RunEvent[] = [];
let counters: Record<string, number> = {
  reads: 0, writes: 0, searches: 0, collisionsAvoided: 0, findingsReused: 0,
};
let running = false;
let abRunning = false;
let abResult: { shared: RunSummary; isolated: RunSummary } | null = null;
const sseClients = new Set<ServerResponse>();

function broadcast(e: RunEvent): void {
  events.push(e);
  const line = `data: ${JSON.stringify(e)}\n\n`;
  for (const res of sseClients) res.write(line);
}

async function handleEvent(e: RunEvent): Promise<void> {
  if (e.type === "agent" && e.agent) {
    agentState[e.agent] = {
      status: String(e.data?.status ?? "idle"),
      task: (e.data?.task as string | null) ?? null,
    };
  }
  if (e.type === "counters" && e.data) {
    counters = {
      reads: Number(e.data.reads ?? 0),
      writes: Number(e.data.writes ?? 0),
      searches: Number(e.data.searches ?? 0),
      collisionsAvoided: Number(e.data.collisionsAvoided ?? 0),
      findingsReused: Number(e.data.findingsReused ?? 0),
    };
  }
  broadcast(e);
}

function makeMemory(): TeamMemory {
  if (process.env.MEKO_API_KEY) {
    return new MekoBackend({
      apiKey: process.env.MEKO_API_KEY,
      datapackName: process.env.MEKO_DATAPACK_NAME ?? "contextcon-team-memory",
      datapackId: process.env.MEKO_DATAPACK_ID,
      mcpUrl: process.env.MEKO_MCP_URL,
    });
  }
  return new LocalBackend(STORE);
}

async function startRun(): Promise<boolean> {
  if (running) return false;
  running = true;
  events = [];
  counters = { reads: 0, writes: 0, searches: 0, collisionsAvoided: 0, findingsReused: 0 };
  for (const a of AGENTS) agentState[a.id] = { status: "idle", task: null };
  if (!process.env.MEKO_API_KEY) await fs.rm(STORE, { force: true });
  try {
    const llm = createLlm();
    await runDemo({
      memory: makeMemory(),
      freshMemory: makeMemory,
      llm,
      emit: handleEvent,
      paceMs: 420,
    });
    broadcast({ type: "info", ts: Date.now(), message: "Run complete." });
  } catch (err) {
    broadcast({
      type: "info",
      ts: Date.now(),
      message: `Run failed: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    running = false;
  }
  return true;
}

/**
 * The A/B comparison always runs on throwaway LocalBackend stores — never
 * on Meko — so clicking it in the UI cannot burn the free tier's lifetime
 * memory meters. Both modes use the same runner and the same LLM lane.
 */
async function runAb(): Promise<{ shared: RunSummary; isolated: RunSummary }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "teambrain-server-ab-"));
  try {
    const sharedFile = path.join(dir, "shared.json");
    let n = 0;
    const factories = {
      freshMemory: () => new LocalBackend(sharedFile),
      emptyMemory: () => new LocalBackend(path.join(dir, `private-${++n}.json`)),
      llm: createLlm(),
      emit: () => {},
    };
    const shared = await runDemo({ ...factories, memory: new LocalBackend(sharedFile), mode: "shared" });
    const isolated = await runDemo({ ...factories, memory: new LocalBackend(sharedFile), mode: "isolated" });
    return { shared, isolated };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  try {
    if (url.pathname === "/api/run" && req.method === "POST") {
      if (running) {
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ started: false }));
        return;
      }
      void startRun(); // long-running: streams over SSE, never blocks this response
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ started: true }));
      return;
    }
    if (url.pathname === "/api/ab" && req.method === "POST") {
      if (abRunning) {
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "ab_running" }));
        return;
      }
      abRunning = true;
      try {
        abResult = await runAb();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(abResult));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      } finally {
        abRunning = false;
      }
      return;
    }
    if (url.pathname === "/api/state") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          agents: agentState,
          counters,
          running,
          events,
          backend: BACKEND_NAME,
          llm: LLM_NAME,
          ab: abResult,
        }),
      );
      return;
    }
    if (url.pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      for (const e of events) res.write(`data: ${JSON.stringify(e)}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }
    const file =
      url.pathname === "/"
        ? path.join(UI_DIR, "index.html")
        : path.join(UI_DIR, path.basename(url.pathname));
    const data = await fs.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  }
});

server.listen(PORT, () => {
  console.log(`TeamBrain demo console → http://localhost:${PORT}`);
});
