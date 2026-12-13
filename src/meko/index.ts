import path from "node:path";
import { LocalBackend } from "./local.js";
import { MekoBackend } from "./meko.js";
import type { TeamMemory } from "./types.js";

export * from "./types.js";
export * from "./claims.js";
export { LocalBackend } from "./local.js";
export { MekoBackend, provisionDatapack, MEKO_MCP_URL, MEKO_REST_BASE } from "./meko.js";
export { McpClient, HttpMcpTransport, softErrorOf, type McpTransport } from "./mcp-client.js";
export { MockMcpTransport, MEKO_TOOL_NAMES } from "./mock-transport.js";

export interface EnvLike {
  MEKO_API_KEY?: string;
  MEKO_DATAPACK_NAME?: string;
  MEKO_DATAPACK_ID?: string;
  MEKO_MCP_URL?: string;
  TEAM_MEMORY_FILE?: string;
}

/**
 * Backend selection: a Meko key activates the real MekoBackend; without one
 * everything runs on LocalBackend. Agents cannot tell the difference — that
 * is the point of the adapter.
 */
export function createTeamMemory(env: EnvLike = process.env as EnvLike): TeamMemory {
  if (env.MEKO_API_KEY) {
    return new MekoBackend({
      apiKey: env.MEKO_API_KEY,
      datapackName: env.MEKO_DATAPACK_NAME ?? "contextcon-team-memory",
      datapackId: env.MEKO_DATAPACK_ID,
      mcpUrl: env.MEKO_MCP_URL,
    });
  }
  const file =
    env.TEAM_MEMORY_FILE ?? path.resolve(process.cwd(), "data", "teambrain-local.json");
  return new LocalBackend(file);
}
