/* TeamBrain demo console — renders the shared-memory event stream live. */
const AGENTS = [
  { id: "researcher", label: "Research", monogram: "R", role: "Finds facts and publishes them as findings." },
  { id: "executor", label: "Execute", monogram: "E", role: "Builds deliverables, reusing shared findings first." },
  { id: "checker", label: "Check", monogram: "C", role: "Verifies work against findings; keeps decisions and lessons." },
];
const TASK_TITLES = {
  T1: "Survey price bands for coffee subscriptions",
  T2: "Survey packaging preferences",
  T3: "Draft the pricing section of the launch brief",
  T4: "Draft the welcome email",
  T5: "Write the FAQ shipping answer",
  T6: "Verify the pricing section against the research",
};

const streamEl = document.getElementById("stream");
const cardsEl = document.getElementById("agentCards");
const runBtn = document.getElementById("runBtn");
const abBtn = document.getElementById("abBtn");
const abResultsEl = document.getElementById("abResults");
const abBodyEl = document.getElementById("abBody");
const abVerdictEl = document.getElementById("abVerdict");
const badgeDot = document.getElementById("badgeDot");
const badgeLabel = document.getElementById("badgeLabel");
const badgeLlm = document.getElementById("badgeLlm");
const seenRecordIds = new Set();
let counters = { reads: 0, writes: 0, searches: 0, collisionsAvoided: 0, findingsReused: 0 };

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function renderCards(state) {
  cardsEl.innerHTML = AGENTS.map((a) => {
    const s = state?.[a.id] ?? { status: "idle", task: null };
    const taskTitle = s.task ? TASK_TITLES[s.task] ?? s.task : "";
    return `<article class="agent-card">
      <div class="agent-head">
        <span class="monogram">${a.monogram}</span>
        <h3 class="agent-name">${a.label}</h3>
        <span class="status-dot ${esc(s.status)}" aria-hidden="true"></span>
      </div>
      <p class="agent-role">${a.role}</p>
      <div class="agent-status"><span class="micro-label">${esc(s.status)}${s.task ? ` · ${esc(s.task)}` : ""}</span></div>
      <div class="agent-task" title="${esc(taskTitle)}">${esc(taskTitle)}</div>
    </article>`;
  }).join("");
}

function renderBadge(state) {
  if (!state) return;
  if (state.backend === "meko") {
    badgeDot.className = "badge-dot live";
    badgeLabel.textContent = "Meko live";
  } else {
    badgeDot.className = "badge-dot";
    badgeLabel.textContent = "Local demo data";
  }
  badgeLlm.textContent = state.llm ? `llm: ${state.llm}` : "";
}

/* --- A/B panel -------------------------------------------------------------
   Rows are computed from the two RunSummary objects the server returns;
   nothing here is hard-coded. dir: "lower" = smaller is better,
   "higher" = bigger is better, "flat" = report the delta without judging. */
const AB_ROWS = [
  { label: "LLM research calls", get: (s) => s.researchCalls, dir: "lower" },
  { label: "LLM calls (total)", get: (s) => Object.values(s.llmCallsByAgent).reduce((a, b) => a + b, 0), dir: "lower" },
  { label: "Memory reads", get: (s) => s.reads, dir: "flat" },
  { label: "Memory writes", get: (s) => s.writes, dir: "flat" },
  { label: "Memory searches spent", get: (s) => s.searchesSpent, dir: "lower" },
  { label: "Findings reused", get: (s) => s.findingsReused, dir: "higher" },
  { label: "Collisions avoided", get: (s) => s.collisionsAvoided, dir: "higher" },
  { label: "Tasks duplicated", get: (s) => s.duplicatedTasks, dir: "lower" },
  { label: "Records recalled by session 2", get: (s) => s.recalledCount, dir: "higher" },
];

function renderAb(result) {
  const { shared, isolated } = result;
  abBodyEl.innerHTML = AB_ROWS.map((r) => {
    const sv = r.get(shared);
    const iv = r.get(isolated);
    const d = iv - sv;
    let cls = "flat";
    if (d !== 0 && r.dir !== "flat") {
      const sharedBetter = r.dir === "lower" ? d > 0 : d < 0;
      cls = sharedBetter ? "good" : "warn";
    }
    const dText = d === 0 ? "0" : d > 0 ? `+${d}` : `${d}`;
    return `<tr><td>${esc(r.label)}</td><td class="num">${sv}</td><td class="num">${iv}</td><td class="num delta ${cls}">${dText}</td></tr>`;
  }).join("");
  abVerdictEl.textContent =
    `Without shared memory the team paid ${isolated.researchCalls} research calls instead of ` +
    `${shared.researchCalls}, duplicated ${isolated.duplicatedTasks} task, and session 2 recalled ` +
    `${isolated.recalledCount} of the ${shared.recalledCount} records the shared team remembered.`;
  abResultsEl.hidden = false;
}

abBtn.addEventListener("click", async () => {
  abBtn.disabled = true;
  abBtn.textContent = "Running both modes…";
  try {
    const res = await fetch("/api/ab", { method: "POST" });
    if (!res.ok) throw new Error(`A/B failed (${res.status})`);
    renderAb(await res.json());
    abBtn.textContent = "Run A/B again";
  } catch {
    abBtn.textContent = "A/B failed — try again";
  } finally {
    abBtn.disabled = false;
  }
});

function renderCounters() {
  document.querySelectorAll("[data-counter]").forEach((el) => {
    const key = el.getAttribute("data-counter");
    el.textContent = String(counters[key] ?? 0);
  });
}

function dropEmptyState() {
  document.getElementById("emptyState")?.remove();
}

function appendRow(html) {
  dropEmptyState();
  const div = document.createElement("div");
  div.innerHTML = html;
  streamEl.appendChild(div.firstElementChild);
  window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
}

function recordRow(rec) {
  const time = new Date(rec.ts).toLocaleTimeString([], { hour12: false });
  return `<article class="row kind-${esc(rec.kind)}">
    <div class="row-head">
      <span class="chip kind-${esc(rec.kind)}">${esc(rec.kind)}</span>
      <span class="row-title">${esc(rec.body.title)}</span>
      <span class="row-status">${esc(rec.status)}</span>
    </div>
    <p class="row-body">${esc(rec.body.text)}</p>
    <div class="row-meta">${esc(rec.agent)}${rec.task_id ? ` · ${esc(rec.task_id)}` : ""} · ${time} · ${esc(rec.id)}</div>
  </article>`;
}

function handleEvent(e) {
  if (e.type === "agent") {
    fetch("/api/state").then((r) => r.json()).then((s) => renderCards(s.agents)).catch(() => {});
    return;
  }
  if (e.type === "counters") {
    counters = { ...counters, ...e.data };
    renderCounters();
    return;
  }
  if (e.type === "record" && e.record) {
    if (seenRecordIds.has(e.record.id + e.record.status)) return;
    seenRecordIds.add(e.record.id + e.record.status);
    appendRow(recordRow(e.record));
    return;
  }
  if (e.type === "reuse") {
    counters.findingsReused++;
    renderCounters();
    appendRow(`<article class="row banner-reuse">
      <div class="row-head"><span class="chip reuse">Reused</span><span class="row-title">No re-research needed</span></div>
      <p class="row-body">${esc(e.message)}</p>
    </article>`);
    return;
  }
  if (e.type === "collision") {
    counters.collisionsAvoided++;
    renderCounters();
    appendRow(`<article class="row banner-collision flash">
      <div class="row-head"><span class="chip alert">Collision avoided</span><span class="row-title">Claim protocol resolved a race</span></div>
      <p class="row-body">${esc(e.message)}</p>
    </article>`);
    return;
  }
  if (e.type === "duplication") {
    appendRow(`<article class="row banner-duplication">
      <div class="row-head"><span class="chip dup">Duplicated work</span><span class="row-title">No shared board — the task got done twice</span></div>
      <p class="row-body">${esc(e.message)}</p>
    </article>`);
    return;
  }
  if (e.type === "recall") {
    const recalled = e.data?.recalled ?? [];
    const items = recalled
      .map((r) => `<li>${esc(r.kind)} · ${esc(r.task_id ?? "—")} · ${esc(r.agent)} · ${esc(r.status)} · ${esc(r.title)}</li>`)
      .join("");
    const title = recalled.length > 0 ? "The team remembers everything" : "The team remembers nothing";
    appendRow(`<article class="row banner-recall">
      <div class="row-head"><span class="chip recall">Remember everything</span><span class="row-title">${esc(title)}</span></div>
      <p class="row-body">${esc(e.message)}</p>
      <ul class="recall-list">${items}</ul>
    </article>`);
    runBtn.disabled = false;
    runBtn.textContent = "Run it again";
    return;
  }
  if (e.type === "session" || e.type === "info") {
    appendRow(`<div class="row divider">${esc(e.message)}</div>`);
    if (e.message.startsWith("Run complete") || e.message.startsWith("Run failed")) {
      runBtn.disabled = false;
      runBtn.textContent = "Run it again";
    }
  }
}

runBtn.addEventListener("click", async () => {
  runBtn.disabled = true;
  runBtn.textContent = "Running…";
  streamEl.innerHTML = "";
  seenRecordIds.clear();
  counters = { reads: 0, writes: 0, searches: 0, collisionsAvoided: 0, findingsReused: 0 };
  renderCounters();
  const res = await fetch("/api/run", { method: "POST" });
  if (!res.ok && res.status !== 409) {
    runBtn.disabled = false;
    runBtn.textContent = "Run the demo";
  }
});

async function init() {
  renderCards(null);
  renderCounters();
  try {
    const s = await (await fetch("/api/state")).json();
    renderCards(s.agents);
    renderBadge(s);
    if (s.ab) renderAb(s.ab);
    counters = { ...counters, ...s.counters };
    renderCounters();
    // Events are NOT replayed from state: the SSE endpoint sends the full
    // backlog on connect, and record rows are deduped by id+status.
    if (s.running) {
      runBtn.disabled = true;
      runBtn.textContent = "Running…";
    }
  } catch { /* server not up yet */ }
  const es = new EventSource("/api/events");
  es.onmessage = (msg) => {
    try { handleEvent(JSON.parse(msg.data)); } catch { /* ignore malformed */ }
  };
}

init();
