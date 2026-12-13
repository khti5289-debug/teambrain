/**
 * Minimal MCP client (streamable HTTP JSON-RPC) — the transport is isolated
 * in one class so tests can swap in a mock and the hosted endpoint's exact
 * handshake quirks only ever touch this file.
 */

export interface McpTransport {
  request(method: string, params?: unknown): Promise<unknown>;
  notify(method: string, params?: unknown): Promise<void>;
}

type FetchFn = typeof fetch;

export class HttpMcpTransport implements McpTransport {
  private nextId = 1;
  private sessionId: string | null = null;

  constructor(
    private readonly url: string,
    private readonly apiKey: string,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  private async post(payload: unknown, isNotification: boolean): Promise<unknown> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      // Meko's WAF rejects requests without a User-Agent.
      "User-Agent": "teambrain/0.1.0",
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (this.sessionId) headers["Mcp-Session-Id"] = this.sessionId;
    const res = await this.fetchFn(this.url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    if (isNotification) return null;
    if (!res.ok) {
      throw new Error(`MCP HTTP ${res.status}: ${await res.text()}`);
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream")) {
      const text = await res.text();
      // Take the last JSON-RPC message in the stream.
      const messages = text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .filter(Boolean);
      const last = messages[messages.length - 1];
      return last ? JSON.parse(last) : null;
    }
    return res.json();
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++;
    const reply = (await this.post(
      { jsonrpc: "2.0", id, method, params },
      false,
    )) as { result?: unknown; error?: { message?: string } } | null;
    if (reply?.error) {
      throw new Error(`MCP ${method} error: ${reply.error.message ?? JSON.stringify(reply.error)}`);
    }
    return reply?.result ?? null;
  }

  async notify(method: string, params?: unknown): Promise<void> {
    await this.post({ jsonrpc: "2.0", method, params }, true);
  }
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

/**
 * The hosted Meko server reports some failures as a SOFT error: the HTTP
 * exchange and the JSON-RPC call both succeed, the tool result is not
 * flagged isError, but the payload itself carries an `error` field (live
 * example: `conversation_id_required` when a call omits conversation_id).
 * A payload like that is a real error and must never be read as data.
 * Returns the error message when the payload carries one, else null.
 */
export function softErrorOf(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const err = (payload as Record<string, unknown>).error;
  if (typeof err === "string" && err) return err;
  if (err && typeof err === "object") {
    const e = err as Record<string, unknown>;
    if (e.message) return String(e.message);
    if (e.code) return String(e.code);
    return JSON.stringify(e);
  }
  return null;
}

export class McpClient {
  private initialized = false;

  constructor(private readonly transport: McpTransport) {}

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.transport.request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "teambrain", version: "0.1.0" },
    });
    await this.transport.notify("notifications/initialized", {});
    this.initialized = true;
  }

  async listTools(): Promise<McpTool[]> {
    await this.initialize();
    const result = (await this.transport.request("tools/list", {})) as {
      tools?: McpTool[];
    } | null;
    return result?.tools ?? [];
  }

  /** Call a tool and return its parsed payload (text content, JSON-decoded when possible). */
  async callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    await this.initialize();
    const result = (await this.transport.request("tools/call", {
      name,
      arguments: args,
    })) as {
      content?: { type: string; text?: string }[];
      isError?: boolean;
    } | null;
    if (!result) return null;
    if (result.isError) {
      const msg = result.content?.map((c) => c.text ?? "").join(" ") ?? "unknown tool error";
      throw new Error(`MCP tool ${name} failed: ${msg}`);
    }
    const textPart = result.content?.find((c) => c.type === "text")?.text;
    if (textPart == null) return result;
    let payload: unknown;
    try {
      payload = JSON.parse(textPart);
    } catch {
      return textPart;
    }
    const soft = softErrorOf(payload);
    if (soft) throw new Error(`MCP tool ${name} soft-error: ${soft}`);
    return payload;
  }
}
