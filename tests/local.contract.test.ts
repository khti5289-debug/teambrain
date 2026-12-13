import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LocalBackend } from "../src/meko/index.js";
import { teamMemoryContract } from "./contract.js";

teamMemoryContract("LocalBackend", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "teambrain-test-"));
  return new LocalBackend(path.join(dir, "store.json"));
});
