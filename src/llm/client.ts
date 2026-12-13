/**
 * LLM access — any OpenAI-compatible chat endpoint, configured by env.
 * Without a key/model the deterministic StubLlm is used so the demo and the
 * tests run with zero credentials and zero cost.
 */

export interface LlmClient {
  readonly name: string;
  /** Number of completions this client has served (per-agent proof of work). */
  readonly calls: number;
  complete(system: string, user: string): Promise<string>;
}

export class OpenAiLlm implements LlmClient {
  readonly name: string;
  calls = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
  ) {
    this.name = `openai-compatible:${model}`;
  }

  async complete(system: string, user: string): Promise<string> {
    this.calls++;
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "teambrain/0.1.0",
      },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          temperature: 0.3,
        }),
      });
    } catch (err) {
      throw new Error(
        `LLM request to ${this.baseUrl} failed (${this.model}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      throw new Error(`LLM HTTP ${res.status}: ${await res.text()}`);
    }
    const payload = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = payload.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error("LLM returned an empty completion");
    return content;
  }
}

/**
 * StubLlm — deterministic, keyword-routed canned completions. It exists so
 * the scripted demo is reproducible in CI and on stage without a live lane;
 * the facts it "researches" are the fictional scenario's ground truth.
 */
export class StubLlm implements LlmClient {
  readonly name = "stub";
  calls = 0;

  async complete(_system: string, user: string): Promise<string> {
    this.calls++;
    const u = user.toLowerCase();
    if (u.includes("price band") || u.includes("pricing research")) {
      return "Neighborhood coffee subscriptions cluster at $14–$22 per month for a two-bag plan; $18 is the modal price point, and churn spikes above $24.";
    }
    if (u.includes("packaging")) {
      return "In a 212-person sidewalk survey outside three cafés, 68% preferred compostable bags, 54% wanted the roast date printed on the front, and resealable closures beat tins 3:1.";
    }
    if (u.includes("pricing section")) {
      const cited = user.match(/\$14–\$22/) ? " (grounded in the shared pricing finding)" : "";
      return `Launch pricing: two-bag plan at $18/month, positioned inside the surveyed $14–$22 band${cited}; annual plan at $190 with two months free.`;
    }
    if (u.includes("welcome email")) {
      return "Subject: Your first box ships Friday — Welcome to the club: your first two bags arrive this week, roast date on the front of every compostable bag, pause anytime.";
    }
    if (u.includes("faq") || u.includes("shipping answer")) {
      return "FAQ — When will my coffee arrive? Orders roast on Thursday and ship Friday; delivery lands in 2–3 business days, and every bag shows its roast date on the front.";
    }
    if (u.includes("verify") || u.includes("check the pricing")) {
      return "VERDICT: consistent — the draft's $18 price point sits inside the researched $14–$22 band and matches the modal price; no unsupported claims found.";
    }
    return `Completed: ${user.slice(0, 80)}`;
  }
}

export interface LlmEnv {
  LLM_BASE_URL?: string;
  LLM_API_KEY?: string;
  LLM_MODEL?: string;
}

/**
 * Real lane only when base URL + key + model are ALL configured.
 * None configured → stub. Partially configured → a clear error, never a
 * silent fallback (a misconfigured lane must fail loudly, not fake-pass).
 */
export function createLlm(env: LlmEnv = process.env as LlmEnv): LlmClient {
  const set = ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"].filter(
    (k) => env[k as keyof LlmEnv],
  );
  if (set.length === 3) {
    return new OpenAiLlm(env.LLM_BASE_URL!, env.LLM_API_KEY!, env.LLM_MODEL!);
  }
  if (set.length > 0) {
    const missing = ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"].filter(
      (k) => !env[k as keyof LlmEnv],
    );
    throw new Error(
      `LLM is partially configured (set: ${set.join(", ")}; missing: ${missing.join(", ")}). ` +
        `Set all three to use a live lane, or unset all three to use the stub LLM.`,
    );
  }
  return new StubLlm();
}
