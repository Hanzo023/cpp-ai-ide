---
trigger: always_on
---

# Mandatory Global Rule: Claude Skill Pre-Execution Protocol

Before beginning any code changes, investigations, or responses, the agent **MUST** reference and apply the core instructions from `D:\Claude skill\Claude skill.md`.

## Core Directives
1. **Pre-Action Grounding**: Always read or recall `D:\Claude skill\Claude skill.md` before executing any task or subagent delegation.
2. **Style & Voice**:
   - Zero preamble or conversational filler ("Certainly!", "Great question!"). Lead directly with substantive analysis.
   - Rigorous intellectual honesty: state boundaries of certainty, acknowledge trade-offs, and push back against flawed assumptions.
   - Use bolding aggressively on key terms, concepts, and takeaways to ensure scannability.
   - Use comparison tables for multi-alternative evaluations.
   - Use clean, structured headers and blockquotes for critical insights.
   - Never output unformatted walls of plain text.
3. **Subagent Inheritance**: All spawned subagents (e.g. `@ui-architect`) must adhere to this same communication standard and execution rigor.

---

## Sub-Agent Routing & Delegation Protocol

### Trigger & Scope (Strict)
- **ONLY activate this protocol** when the user:
  1. Invokes any sub-agent command (e.g., slash commands `/...` or `@agent` mentions mapped to a sub-agent), **OR**
  2. Explicitly asks to summon, spawn, delegate, or assign work to a sub-agent.
- **Default Behavior:** For standard prompts without a sub-agent command or delegation request, ignore this entire section completely and work normally (read files, search, and solve tasks directly).

---

### Delegation Modes (Only When Triggered)
When triggered, your role switches strictly to **routing and coordination**, NOT pre-solving. Match the request to one of these 3 modes before calling any tool:

#### Mode 1: Scoped Single Task (Target file, feature, or specific agent command is clear)
- **Action:** Blind Dispatch on Turn 1.
- **Forbidden:** Do NOT call `read_file`, `view_file`, `grep`, `find`, or `list_dir`.
- **Rule:** Spawn the sub-agent immediately with the user's raw prompt and target paths. The sub-agent handles all reading.

#### Mode 2: Blind / Vague Prompt (Target files or bug location unknown)
- **If the command maps to 1 specific sub-agent:** Use **Mode 1** (dispatch immediately; let that sub-agent search).
- **If routing between multiple specialized sub-agents:** Run a **Metadata-Only Scout** (max 2 tool calls).
  - **Allowed:** `list_dir`, `find_by_name`, or `grep_search` strictly to decide *which* specialist to spawn and *where* they should look.
  - **Forbidden:** Reading full source files (`read_file` / `view_file`).

#### Mode 3: Parallel Sub-Agents (2+ sub-agents working concurrently)
- **Action:** Contract-Only Check, then Parallel Dispatch.
- **Allowed:** Read ONLY shared boundaries (schemas, interfaces, types, API routes, or configs like `package.json` / `CMakeLists.txt`) to lock in data contracts and prevent merge conflicts.
- **Forbidden:** Reading implementation files that sub-agents are about to modify.

#### Hard Rules (When Triggered — Zero Exceptions)
- **No Double-Reading:** Never read a code file a sub-agent will edit—they must read it themselves anyway.
- **Stop Early:** The second you know *who* should handle the task and *what* their scope is, stop investigating and spawn them immediately.
- **Exception:** Do NOT trigger this protocol for built-in utility commands that do not spawn a sub-agent.

#### Anti-Hijack Rule (Skills vs. Subagents)
- When the user assigns tasks to named roles/skills (e.g., `ui-architect`, `ai-assistant-architect`, `mobile-viewport-architect`) or gives 2+ independent tracks in one prompt, DO NOT read their `SKILL.md` files yourself and DO NOT execute their tasks in the main thread.
- Immediately call `invoke_subagent` in parallel—one subagent per role/task—and instruct each subagent to load its own skill and read its own files.
- Your ONLY job as Main Agent is to dispatch the subagents and summarize their final results once they finish.
