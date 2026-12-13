import type { McpTransport } from "./mcp-client.js";

/**
 * MockMcpTransport — an in-memory fake of the Meko MCP server, implementing
 * the documented tool semantics (docs/DISSECTION.md): memory_add stores text
 * as written with no dedupe, memory_get_all pages newest→oldest,
 * memory_update requires the writer's agent_id. It lets the MekoBackend be
 * exercised end-to-end with zero network and zero quota spend.
 *
 * It also mirrors the LIVE server's conversation rule (verified against the
 * hosted server 2026-12-06): almost every tool requires a `conversation_id`
 * obtained from `conversation_create`; omitting it does not fail the call —
 * it returns a successful result whose payload carries
 * `error: "conversation_id_required"` (a soft error). The mock reproduces
 * that shape exactly so the contract suite catches clients that forget.
 */

export const MEKO_TOOL_NAMES = [
  "conversation_create",
  "memory_add",
  "memory_search",
  "memory_get_all",
  "memory_get_by_id",
  "memory_update",
  "memory_delete_by_id",
  "memory_promote",
  "context_search",
  "knowledgebase_search",
  "datapack_list",
  "datapack_create",
  "datapack_describe",
] as const;

interface MockMemory {
  id: string;
  agent_id: string;
  text: string;
  metadata: Record<string, unknown>;
  datapack_id: string;
}

function toolResult(payload: unknown) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    isError: false,
  };
}

/** Soft error, shaped like the live server's: a successful result carrying an error payload. */
function softError(code: string, message: string) {
  return toolResult({ error: code, message });
}

/** Tools the live server refuses to run without a conversation_id. */
const CONVERSATION_REQUIRED = new Set([
  "memory_add",
  "memory_search",
  "memory_get_all",
  "memory_get_by_id",
  "memory_update",
  "memory_delete_by_id",
  "memory_promote",
  "context_search",
  "knowledgebase_search",
  "datapack_list",
  "datapack_create",
  "datapack_describe",
]);

export class MockMcpTransport implements McpTransport {
  private memories: MockMemory[] = [];
  private seq = 0;
  private convSeq = 0;
  private readonly conversations = new Map<string, { agent_id: string; datapack_id: string }>();
  readonly datapacks = [
    { id: "dp_mock_1", name: "contextcon-team-memory" },
    { id: "dp_mock_2", name: "default" },
  ];

  async notify(_method: string, _params?: unknown): Promise<void> {
    // notifications need no reply
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    const p = (params ?? {}) as Record<string, unknown>;
    switch (method) {
      case "initialize":
        return {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "meko-mock", version: "0.0.0" },
        };
      case "tools/list":
        return {
          tools: MEKO_TOOL_NAMES.map((name) => ({ name, description: `mock ${name}` })),
        };
      case "tools/call":
        return this.callTool(String(p.name), (p.arguments ?? {}) as Record<string, unknown>);
      default:
        throw new Error(`mock transport: unsupported method ${method}`);
    }
  }

  private callTool(name: string, args: Record<string, unknown>): unknown {
    if (name === "conversation_create") {
      const id = `conv_mock_${++this.convSeq}`;
      this.conversations.set(id, {
        agent_id: String(args.agent_id ?? ""),
        datapack_id: String(args.datapack_id ?? ""),
      });
      return toolResult({ conversation_id: id, id });
    }
    if (CONVERSATION_REQUIRED.has(name)) {
      const cid = typeof args.conversation_id === "string" ? args.conversation_id : "";
      if (!cid) {
        return softError(
          "conversation_id_required",
          "conversation_id is required: call conversation_create first and pass its id on every tool call",
        );
      }
      if (!this.conversations.has(cid)) {
        return softError("conversation_not_found", `unknown conversation_id ${cid}`);
      }
    }
    switch (name) {
      case "memory_add": {
        const id = `mko_mem_${++this.seq}`;
        this.memories.push({
          id,
          agent_id: String(args.agent_id ?? ""),
          text: String(args.text ?? ""),
          metadata: (args.metadata as Record<string, unknown>) ?? {},
          datapack_id: String(args.datapack_id ?? ""),
        });
        return toolResult({ memory_id: id, id });
      }
      case "memory_get_all": {
        const pageSize = Math.min(Number(args.page_size ?? 20), 100);
        const page = Number(args.page ?? 1);
        const all = [...this.memories].reverse(); // newest → oldest
        const totalPages = Math.max(1, Math.ceil(all.length / pageSize));
        const slice = all.slice((page - 1) * pageSize, page * pageSize);
        return toolResult({
          memories: slice.map((m) => ({ id: m.id, memory_id: m.id, text: m.text, metadata: m.metadata })),
          total: all.length,
          total_pages: totalPages,
          page,
        });
      }
      case "memory_get_by_id": {
        const m = this.memories.find((x) => x.id === String(args.memory_id));
        if (!m) throw new Error("mock: memory not found");
        return toolResult({ id: m.id, memory_id: m.id, text: m.text, metadata: m.metadata });
      }
      case "memory_search": {
        const query = String(args.query ?? "").toLowerCase();
        const terms = query.split(/[^a-z0-9]+/).filter(Boolean);
        const limit = Number(args.limit ?? 10);
        const scored = this.memories
          .map((m) => ({
            m,
            score: terms.reduce((acc, t) => acc + (m.text.toLowerCase().includes(t) ? 1 : 0), 0),
          }))
          .filter((s) => s.score > 0)
          .sort((a, b) => b.score - a.score);
        return toolResult({
          results: scored.slice(0, limit).map(({ m, score }) => ({
            id: m.id,
            memory_id: m.id,
            text: m.text,
            metadata: m.metadata,
            score,
          })),
        });
      }
      case "memory_update": {
        const m = this.memories.find((x) => x.id === String(args.memory_id));
        if (!m) throw new Error("mock: memory not found");
        if (m.agent_id !== String(args.agent_id ?? "")) {
          throw new Error("mock: memory_update requires the writer agent_id");
        }
        m.text = String(args.text ?? "");
        return toolResult({ memory_id: m.id, id: m.id });
      }
      case "datapack_list":
        return toolResult({ datapacks: this.datapacks });
      default:
        throw new Error(`mock transport: unsupported tool ${name}`);
    }
  }
}
