import { describe, expect, it } from "vitest";
import { McpClient, MockMcpTransport, MEKO_TOOL_NAMES } from "../src/meko/index.js";
import { createLlm, OpenAiLlm, StubLlm } from "../src/llm/client.js";

describe("MCP smoke probe (mocked transport)", () => {
  it("initialize + tools/list returns the five required tools", async () => {
    const client = new McpClient(new MockMcpTransport());
    await client.initialize();
    const names = (await client.listTools()).map((t) => t.name);
    for (const required of ["memory_add", "memory_search", "memory_get_all", "memory_update", "datapack_list"]) {
      expect(names).toContain(required);
    }
    expect(names.length).toBe(MEKO_TOOL_NAMES.length);
  });
});

describe("createLlm", () => {
  it("falls back to the stub when nothing is configured", () => {
    expect(createLlm({})).toBeInstanceOf(StubLlm);
  });

  it("fails loudly on partial configuration", () => {
    expect(() => createLlm({ LLM_BASE_URL: "http://localhost:1/v1" })).toThrow(/partially configured/);
  });

  it("builds the OpenAI-compatible client when fully configured", () => {
    const llm = createLlm({
      LLM_BASE_URL: "http://localhost:1/v1",
      LLM_API_KEY: "k",
      LLM_MODEL: "m",
    });
    expect(llm).toBeInstanceOf(OpenAiLlm);
  });

  it("stub answers deterministically", async () => {
    const stub = new StubLlm();
    const a = await stub.complete("s", "Survey price bands for coffee subscriptions");
    const b = await stub.complete("s", "Survey price bands for coffee subscriptions");
    expect(a).toBe(b);
    expect(a).toContain("$14");
  });
});
