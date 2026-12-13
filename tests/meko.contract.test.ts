import { MekoBackend, MockMcpTransport } from "../src/meko/index.js";
import { teamMemoryContract } from "./contract.js";

// Same contract as LocalBackend, exercised through the real MCP client code
// against a mock transport that mirrors Meko's documented tool semantics.
teamMemoryContract(
  "MekoBackend (mock transport)",
  async () =>
    new MekoBackend({
      apiKey: "mko_tkn_test",
      datapackId: "dp_mock_1",
      transport: new MockMcpTransport(),
    }),
);
