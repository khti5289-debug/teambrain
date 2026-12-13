import { describe, expect, it } from "vitest";
import {
  McpClient,
  MekoBackend,
  MockMcpTransport,
  softErrorOf,
  type McpTransport,
} from "../src/meko/index.js";

/**
 * Item E — the live server's conversation rule (verified against the hosted
 * Meko server 2026-12-06): almost every tool requires a conversation_id
 * from conversation_create, and omitting it returns a SOFT error (a
 * successful result whose payload carries `error`), not a failed call.
 * These tests pin all three layers: client, mock, backend.
 */

interface RecordedCall {
  name: string;
  args: Record<string, unknown>;
}

/** Wraps a transport and records every tools/call (name + arguments). */
class RecordingTransport implements McpTransport {
  readonly calls: RecordedCall[] = [];
  constructor(private readonly inner: McpTransport) {}
  async notify(method: string, params?: unknown): Promise<void> {
    return this.inner.notify(method, params);
  }
  async request(method: string, params?: unknown): Promise<unknown> {
    if (method === "tools/call") {
      const p = (params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
      this.calls.push({ name: String(p.name), args: p.arguments ?? {} });
    }
    return this.inner.request(method, params);
  }
}

describe("MekoBackend conversation discipline", () => {
  it("creates ONE conversation lazily and sends its id on every tool call", async () => {
    const transport = new RecordingTransport(new MockMcpTransport());
    // No datapackId preset: datapack_list must carry a conversation_id too.
    const mem = new MekoBackend({ apiKey: "x", transport });
    const rec = await mem.add(
      { kind: "finding", task_id: "T1", status: "note", body: { title: "F", text: "fact" } },
      "researcher",
    );
    await mem.getAll();
    await mem.search("fact", "executor");
    await mem.getById(rec.id);
    await mem.update(rec.id, { ...rec, status: "done" }, "researcher");

    const creates = transport.calls.filter((c) => c.name === "conversation_create");
    expect(creates).toHaveLength(1);
    const cid = transport.calls.find((c) => c.name !== "conversation_create")?.args.conversation_id;
    expect(typeof cid).toBe("string");
    expect(String(cid)).toMatch(/^conv_mock_/);
    for (const call of transport.calls) {
      if (call.name === "conversation_create") continue;
      expect(call.args.conversation_id, `tool ${call.name} must carry conversation_id`).toBe(cid);
    }
    const toolsUsed = new Set(transport.calls.map((c) => c.name));
    for (const expected of ["datapack_list", "memory_add", "memory_get_all", "memory_search", "memory_get_by_id", "memory_update"]) {
      expect(toolsUsed.has(expected), `expected a ${expected} call`).toBe(true);
    }
  });
});

describe("mock transport enforces the live conversation rule", () => {
  it("returns a conversation_id_required soft error, surfaced by the client as a throw", async () => {
    const client = new McpClient(new MockMcpTransport());
    await expect(
      client.callTool("memory_add", { text: "x", agent_id: "a", datapack_id: "dp_mock_1" }),
    ).rejects.toThrow(/conversation_id_required/);
    await expect(client.callTool("datapack_list", {})).rejects.toThrow(/conversation_id_required/);
  });

  it("rejects an unknown conversation_id", async () => {
    const client = new McpClient(new MockMcpTransport());
    await expect(
      client.callTool("memory_get_all", { datapack_id: "dp_mock_1", conversation_id: "conv_nope" }),
    ).rejects.toThrow(/conversation_not_found/);
  });

  it("accepts calls once a conversation exists", async () => {
    const client = new McpClient(new MockMcpTransport());
    const created = (await client.callTool("conversation_create", {
      title: "t",
      agent_id: "teambrain",
    })) as { conversation_id: string };
    expect(created.conversation_id).toMatch(/^conv_mock_/);
    const list = (await client.callTool("datapack_list", {
      conversation_id: created.conversation_id,
    })) as { datapacks: unknown[] };
    expect(list.datapacks.length).toBeGreaterThan(0);
  });
});

describe("softErrorOf", () => {
  it("reads string and object error payloads, ignores clean payloads", () => {
    expect(softErrorOf({ error: "conversation_id_required" })).toBe("conversation_id_required");
    expect(softErrorOf({ error: { code: "quota", message: "slow down" } })).toBe("slow down");
    expect(softErrorOf({ error: { code: "quota" } })).toBe("quota");
    expect(softErrorOf({ error: null })).toBeNull();
    expect(softErrorOf({ memories: [] })).toBeNull();
    expect(softErrorOf(null)).toBeNull();
    expect(softErrorOf("error")).toBeNull();
  });

  it("callTool throws on a successful result carrying an error payload", async () => {
    const fake: McpTransport = {
      async notify() {},
      async request(method: string) {
        if (method === "initialize") return { protocolVersion: "2025-03-26" };
        return {
          content: [{ type: "text", text: JSON.stringify({ error: "conversation_id_required" }) }],
          isError: false,
        };
      },
    };
    const client = new McpClient(fake);
    await expect(client.callTool("memory_add", {})).rejects.toThrow(
      /soft-error: conversation_id_required/,
    );
  });
});
