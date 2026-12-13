/** Agent roster + the scripted demo scenario (all fictional, no real data). */

export type AgentId = "researcher" | "executor" | "checker";

export interface AgentDef {
  id: AgentId;
  label: string;
  role: string;
}

export const AGENTS: AgentDef[] = [
  { id: "researcher", label: "Research", role: "Finds facts and publishes them as findings." },
  { id: "executor", label: "Execute", role: "Builds deliverables, reusing shared findings first." },
  { id: "checker", label: "Check", role: "Verifies work against findings; keeps decisions and lessons." },
];

export interface TaskDef {
  id: string;
  title: string;
  owner: AgentId;
}

export const TASKS: TaskDef[] = [
  { id: "T1", title: "Survey price bands for coffee subscriptions", owner: "researcher" },
  { id: "T2", title: "Survey packaging preferences", owner: "researcher" },
  { id: "T3", title: "Draft the pricing section of the launch brief", owner: "executor" },
  { id: "T4", title: "Draft the welcome email", owner: "executor" },
  { id: "T5", title: "Write the FAQ shipping answer", owner: "executor" },
  { id: "T6", title: "Verify the pricing section against the research", owner: "checker" },
];

/** T5 is the structural overlap: in the collision round both reach for it. */
export const COLLISION_TASK = TASKS.find((t) => t.id === "T5")!;
export const COLLISION_RIVAL: AgentId = "checker";

export const MISSION =
  "Prepare a launch brief for a fictional neighborhood coffee subscription.";
