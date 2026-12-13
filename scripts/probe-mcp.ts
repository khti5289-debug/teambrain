/**
 * MCP smoke probe: ONE initialize + tools/list round-trip through the
 * MekoBackend's transport (mock by default; set MEKO_API_KEY to probe the
 * live server). PASS = the tool list contains the five tools TeamBrain needs.
 * Run: npm run probe
 */
import { McpClient, MockMcpTransport, HttpMcpTransport, MEKO_MCP_URL } from "../src/meko/index.js";

const REQUIRED = ["memory_add", "memory_search", "memory_get_all", "memory_update", "datapack_list"];

const transport = process.env.MEKO_API_KEY
  ? new HttpMcpTransport(MEKO_MCP_URL, process.env.MEKO_API_KEY)
  : new MockMcpTransport();

const client = new McpClient(transport);
await client.initialize();
const tools = await client.listTools();
const names = tools.map((t) => t.name);
console.log(`transport: ${process.env.MEKO_API_KEY ? "live Meko MCP" : "mock"}`);
console.log(`tools/list returned ${names.length} tools: ${names.join(", ")}`);
const missing = REQUIRED.filter((r) => !names.includes(r));
if (missing.length) {
  console.log(`PROBE: FAIL — missing ${missing.join(", ")}`);
  process.exit(1);
}
console.log("PROBE: PASS — initialize + tools/list OK, all 5 required tools present");
