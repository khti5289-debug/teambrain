import { McpClient, HttpMcpTransport, type McpTransport } from "./mcp-client.js";
import {
  fromEnvelope,
  toEnvelope,
  toMetadata,
  type Counters,
  type MemoryRecord,
  type NewRecord,
  type TeamMemory,
} from "./types.js";

export const MEKO_MCP_URL = "https://mcp.mekodata.ai/mcp";
export const MEKO_REST_BASE = "https://api.mekodata.ai/api/v1";

export interface MekoBackendOptions {
  apiKey: string;
  datapackName?: string;
  datapackId?: string;
  mcpUrl?: string;
  /** Injectable for tests — defaults to HttpMcpTransport against mcpUrl. */
  transport?: McpTransport;
}

interface RawMemory {
  id: string;
  text: string;
}

/** Tolerantly pull a memory list out of a tool payload (shape varies by tool). */
function extractMemories(payload: unknown): { items: RawMemory[]; total: number | null } {
  const pick = (obj: Record<string, unknown>): RawMemory[] | null => {
    const arr = (obj.memories ?? obj.results ?? obj.items) as unknown;
    if (!Array.isArray(arr)) return null;
    return arr
      .map((entry) => {
        const e = entry as Record<string, unknown>;
        const id = String(e.id ?? e.memory_id ?? "");
        // Live server field names (verified 2026-12-12): memory_get_all
        // carries the text in `data`, memory_search in `memory`; the mock
        // and older shapes use `text`/`content`. Accept all of them.
        const text = String(e.text ?? e.content ?? e.data ?? e.memory ?? "");
        return id && text ? { id, text } : null;
      })
      .filter((x): x is RawMemory => x !== null);
  };
  if (Array.isArray(payload)) {
    return { items: pick({ memories: payload }) ?? [], total: payload.length };
  }
  if (payload && typeof payload === "object") {
    const obj = payload as Record<string, unknown>;
    const items = pick(obj);
    if (items) {
      const total = typeof obj.total === "number" ? obj.total : items.length;
      return { items, total };
    }
  }
  return { items: [], total: 0 };
}

/**
 * MekoBackend — TeamMemory over the real Meko MCP server.
 * Memory operations are MCP-only on Meko (REST has no memory endpoints);
 * datapack provisioning helpers live at the bottom of this file (REST).
 */
export class MekoBackend implements TeamMemory {
  readonly backendName = "meko";
  private readonly client: McpClient;
  private readonly apiKey: string;
  private readonly datapackName: string;
  private datapackId: string | null;
  private conversationId: string | null = null;
  private conversationPromise: Promise<string> | null = null;
  private readonly counts: Counters = { reads: 0, writes: 0, searches: 0 };

  constructor(opts: MekoBackendOptions) {
    this.apiKey = opts.apiKey;
    this.datapackName = opts.datapackName ?? "contextcon-team-memory";
    this.datapackId = opts.datapackId ?? null;
    const transport =
      opts.transport ??
      new HttpMcpTransport(opts.mcpUrl ?? MEKO_MCP_URL, opts.apiKey);
    this.client = new McpClient(transport);
  }

  /**
   * The hosted server requires a `conversation_id` on (almost) every tool
   * call — the schema marks it optional, but omitting it returns a
   * `conversation_id_required` soft error (verified live 2026-12-06).
   * One conversation is created lazily per backend instance (one agent-team
   * session) and reused for every call; memory records still carry their
   * own writer agent_id, which is what update permissions check.
   */
  private async ensureConversation(): Promise<string> {
    if (this.conversationId) return this.conversationId;
    if (!this.conversationPromise) {
      this.conversationPromise = (async () => {
        const args: Record<string, unknown> = {
          title: "TeamBrain agent session",
          agent_id: "teambrain",
        };
        if (this.datapackId) args.datapack_id = this.datapackId;
        const payload = (await this.client.callTool("conversation_create", args)) as {
          conversation_id?: string;
          id?: string;
          conversation?: { id?: string; conversation_id?: string };
        } | null;
        const id = String(
          payload?.conversation_id ??
            payload?.id ??
            payload?.conversation?.conversation_id ??
            payload?.conversation?.id ??
            "",
        );
        if (!id) throw new Error("meko: conversation_create returned no conversation id");
        this.conversationId = id;
        return id;
      })();
    }
    return this.conversationPromise;
  }

  async resolveDatapackId(): Promise<string> {
    if (this.datapackId) return this.datapackId;
    const conversation_id = await this.ensureConversation();
    const payload = (await this.client.callTool("datapack_list", { conversation_id })) as {
      datapacks?: { id: string; name: string }[];
    } | null;
    const list = payload?.datapacks ?? [];
    const found = list.find((d) => d.name === this.datapackName) ?? list[0];
    if (!found) {
      throw new Error(
        `meko: no datapack named "${this.datapackName}" — provision it first (see README)`,
      );
    }
    this.datapackId = found.id;
    return found.id;
  }

  async add(rec: NewRecord, agentId: string): Promise<MemoryRecord> {
    const datapack_id = await this.resolveDatapackId();
    const conversation_id = await this.ensureConversation();
    const ts = Date.now();
    const payload = (await this.client.callTool("memory_add", {
      text: toEnvelope({ ...rec, agent: agentId, ts }),
      agent_id: agentId,
      datapack_id,
      conversation_id,
      // Live server validates metadata as a JSON string (schema: "Optional
      // JSON string of arbitrary metadata", verified 2026-12-12); the mock
      // accepted the raw object. Nothing reads metadata back — the record
      // envelope lives in `text` — so serializing loses nothing.
      metadata: JSON.stringify(toMetadata(rec)),
    })) as {
      memory_id?: string;
      id?: string;
      results?: { id?: string }[];
    } | null;
    this.counts.writes++;
    // Live server returns a mem0-style result list
    // ({results: [{id, memory, event: "ADD"}]}, verified 2026-12-12);
    // the mock returns a flat memory_id/id.
    const id = String(
      payload?.memory_id ?? payload?.id ?? payload?.results?.[0]?.id ?? "",
    );
    if (!id) throw new Error("meko: memory_add returned no memory id");
    return { ...rec, id, agent: agentId, ts, seq: 0 };
  }

  async getAll(opts?: { limit?: number }): Promise<MemoryRecord[]> {
    const datapack_id = await this.resolveDatapackId();
    const conversation_id = await this.ensureConversation();
    this.counts.reads++;
    const pageSize = 100;
    const all: RawMemory[] = [];
    let page = 1;
    let totalPages = 1;
    do {
      const payload = await this.client.callTool("memory_get_all", {
        datapack_id,
        conversation_id,
        page,
        page_size: pageSize,
      });
      const { items } = extractMemories(payload);
      all.push(...items);
      const tp = (payload as { total_pages?: number } | null)?.total_pages;
      totalPages = typeof tp === "number" ? tp : 1;
      page++;
    } while (page <= totalPages);
    // Listing is newest → oldest; seq grows with age so "earliest" compares work.
    const total = all.length;
    const out: MemoryRecord[] = [];
    all.forEach((raw, idx) => {
      const rec = fromEnvelope(raw.id, raw.text, total - idx);
      if (rec) out.push(rec);
    });
    return opts?.limit ? out.slice(0, opts.limit) : out;
  }

  async getById(id: string): Promise<MemoryRecord | null> {
    const datapack_id = await this.resolveDatapackId();
    const conversation_id = await this.ensureConversation();
    this.counts.reads++;
    try {
      const payload = (await this.client.callTool("memory_get_by_id", {
        memory_id: id,
        datapack_id,
        conversation_id,
      })) as { text?: string; memory?: string } | null;
      // Live server returns the text under `memory` (verified 2026-12-12).
      const text = payload?.text ?? payload?.memory;
      if (!text) return null;
      return fromEnvelope(id, text, 0);
    } catch {
      return null;
    }
  }

  async update(id: string, rec: NewRecord, agentId: string): Promise<MemoryRecord> {
    const datapack_id = await this.resolveDatapackId();
    const conversation_id = await this.ensureConversation();
    const existing = await this.getById(id);
    const ts = existing?.ts ?? Date.now();
    await this.client.callTool("memory_update", {
      memory_id: id,
      text: toEnvelope({ ...rec, agent: agentId, ts }),
      agent_id: agentId,
      datapack_id,
      conversation_id,
    });
    this.counts.writes++;
    return { ...rec, id, agent: agentId, ts, seq: existing?.seq ?? 0 };
  }

  async search(query: string, agentId: string, limit = 10): Promise<MemoryRecord[]> {
    const datapack_id = await this.resolveDatapackId();
    const conversation_id = await this.ensureConversation();
    this.counts.searches++;
    const payload = await this.client.callTool("memory_search", {
      query,
      agent_id: agentId,
      datapack_id,
      conversation_id,
      limit,
    });
    const { items } = extractMemories(payload);
    const out: MemoryRecord[] = [];
    items.forEach((raw, idx) => {
      const rec = fromEnvelope(raw.id, raw.text, items.length - idx);
      if (rec) out.push(rec);
    });
    return out;
  }

  counters(): Counters {
    return { ...this.counts };
  }
}

/**
 * Datapack provisioning over the REST API (the one job REST is for).
 * Lists datapacks; creates the named one when missing. Owner-only operation.
 */
export async function provisionDatapack(
  apiKey: string,
  name: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ id: string; name: string; created: boolean }> {
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "User-Agent": "teambrain/0.1.0",
    "Content-Type": "application/json",
  };
  const listRes = await fetchFn(`${MEKO_REST_BASE}/datapacks`, { headers });
  if (!listRes.ok) throw new Error(`meko REST list datapacks: HTTP ${listRes.status}`);
  const listPayload = (await listRes.json()) as
    | { datapacks?: { id: string; name: string }[] }
    | { id: string; name: string }[];
  const existing = Array.isArray(listPayload)
    ? listPayload
    : (listPayload.datapacks ?? []);
  const found = existing.find((d) => d.name === name);
  if (found) return { ...found, created: false };
  const createRes = await fetchFn(`${MEKO_REST_BASE}/datapacks`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name }),
  });
  if (!createRes.ok) throw new Error(`meko REST create datapack: HTTP ${createRes.status}`);
  const created = (await createRes.json()) as { id: string; name: string };
  return { ...created, created: true };
}
