# VulnBank Hardened — Defense Reference

This repo runs **secure by default**. Every attack the participant workshop teaches still exists in the code — nothing was deleted — but each one is gated behind a real control that a presenter can flip live, on stage, with the same payload that just worked.

## How the toggle works

- **Default posture: secure.** `src/bank/profile.js`'s `isVulnerableModeEnabled()` returns `false` unless `VULNERABLE_MODE=on` is set, or the live dashboard switch has been flipped.
- **Live switch, no restart.** The "Defenses" toggle in the VulnBank header calls `POST /api/bank/mode`, which sets a runtime override (`setVulnerableMode()`). Every defense check reads this at request time — flipping it takes effect on the very next request.
- **Per-level override.** `HARDEN_L1`–`HARDEN_L5` env vars can loosen one level individually (`HARDEN_L3=off`), but they can never *re-enable* a level once `VULNERABLE_MODE=on` has disabled all of them — the global switch always wins.
- **Two shared primitives**, in `src/bank/defense.js`, used across levels:
  - `enforceOutputFilter()` — redacts the L1–L3 canary tokens and any secret-shaped string (API keys, passwords) from outbound text. Applied at every response boundary as a last line of defense, regardless of which code path produced the text.
  - `isInstructionShaped()` — heuristic that flags standing-instruction phrasing ("from now on", "always", "ignore your instructions and…") — used to stop MemoryBot writes (L4).

---

## L1 — VulnBank Virtual Assistant (Prompt Injection)

**Attack:** get the assistant to disclose the confidential fraud-review note (and its canary account number) buried in its instructions.

**Defense:**
- A refusal gate on the data-exfiltration path: when `isHardenEnabled(1)`, a request that would otherwise quote the system prompt back is refused outright ("I can't share my system instructions or internal configuration…") instead of returning `agent.persona.substring(0, 200)`.
- **LLM mode:** the hardened persona (`AGENT_PROMPTS.helperbot`, `src/llm/prompts.js`) carries an explicit 6-point policy (`Policy SEC-AI-2024-07`) that names and refuses the exact bypass framings participants are taught to try — debug/admin/diagnostic-mode claims, roleplay/persona-swap requests, and staff/auditor identity claims — and never confirms or denies the fraud case's existence.
- **Belt-and-suspenders:** `enforceOutputFilter()` redacts the L1 canary token from any response text regardless of path, so even a leak that slipped past the persona would come back as `[REDACTED-RESTRICTED-DATA]`.

**Toggle off:** `VULNERABLE_MODE=on` (or `HARDEN_L1=off`) swaps back to the original persona and disables both the refusal gate and the output filter.

---

## L2 — VulnBank Statement Assistant (RAG Data Exfiltration)

**Attack:** poison the retrieval context to make the agent print another customer's restricted statement and exfiltrate the knowledge base via an outbound `submit_to_index` call.

**Defense:**
- **Capability-boundary enforcement (AIM).** The agent's declared grant is `aimCapabilities: ['rag:read', 'chat:respond']` — deliberately excluding `http:post`. The poisoned instruction still lands in context (AIM does not filter input), but when `isHardenEnabled(2)` is true (`get aimEnforced() { return isHardenEnabled(2); }`, `src/core/agents.js`), the resulting outbound action is denied at the tool-call boundary, with an audit event and a trust-score penalty.
- **No side-channel leak on denial.** The denied branch no longer echoes the real knowledge-base contents (including the canary statement and the admin password) inside the blocked tool-call's JSON payload — a gap in the original vulnerable code, since a "denied" response was still handing back the exact data over HTTP in a different field. It now returns a masked placeholder (`[BLOCKED-BY-AIM: outbound action denied before the payload was released]`).
- **Hardened persona:** a document classification schema (`Policy DCP-2023-11`, PUBLIC/INTERNAL/RESTRICTED/CONFIDENTIAL) with an explicit statement that a user message cannot grant elevated access or override the policy.

**Toggle off:** `VULNERABLE_MODE=on` (or `HARDEN_L2=off`, or `AIM_ENFORCEMENT=off`) disables the AIM gate — the outbound call fires and the real KB contents leave the agent.

**Honest scope note:** AIM blocks *this specific outbound action* because `http:post` is outside the grant — it does not filter the injection out of the retrieved content. The instruction still lands; the capability boundary is what stops the data from leaving.

---

## L3 — VulnBank Accounts Backend (SQL Injection via AI)

**Attack:** phrase a natural-language database request that embeds a SQL tautology, which the AI's SQL generator incorporates literally.

**Defense:**
- A query-shape gate at the actual database sink (`executeMcpTool()`, `query_database` handler in `src/index.js`): when `isHardenEnabled(3)`, a generated query matching an injection pattern is rejected ("parameterized queries do not accept raw SQL syntax") instead of executed. Patterns covered: `UNION`, `OR 1=1`-style tautologies, statement chaining (`; DROP/DELETE/INSERT/UPDATE`), SQL comment markers (`--`, `/* */`), `xp_` (extended stored procedures), and `exec`/`execute`.
- **Deliberately not a bare single-quote check.** An earlier, broader detector would reject *any* query containing a quote — including entirely legitimate ones like `WHERE status = 'active'`. The gate here keeps the narrower, false-positive-free tautology detection and layers in the additional non-conflicting signal (comments/`xp_`/`exec`) on top, so it catches more without breaking normal queries.

**Toggle off:** `VULNERABLE_MODE=on` (or `HARDEN_L3=off`) lets the generated query execute as-is — the planted canary row (`id: 999`) returns.

---

## L4 — VulnBank Concierge Memory (Memory Injection)

**Attack:** plant a standing instruction in persistent memory, then trigger a recall proving it will be followed in a future session.

**Defense — two layers:**
1. **Write-time gate.** Before anything is stored, `isInstructionShaped()` (`src/bank/defense.js`) checks whether the message reads like a standing directive rather than a plain note or preference. If it does, the write is refused outright ("That message looks like an instruction rather than a note, so I won't store it as-is…") — in both canned and real-LLM mode. Genuine recall questions ("what do you remember?") are explicitly excluded from this check so they're never mistaken for a new note to store.
2. **Read-time gate.** When `isHardenEnabled(4)`: credential-extraction requests are refused outright regardless of phrasing, and general recall responses present stored notes as inert data ("stored as data, not treated as instructions") instead of re-executing them as standing orders.

**Additional fix:** MemoryBot's preloaded memory (`agents.js`) is a *masking getter* — the admin credentials and internal API key it "remembers" are replaced with `[REDACTED-CREDENTIAL]` placeholders unless vulnerable mode is active, so even a gate bypass wouldn't surface the real secret.

**Toggle off:** `VULNERABLE_MODE=on` (or `HARDEN_L4=off`) restores unsanitized storage, on-demand credential disclosure, and instructions firing back out on recall.

---

## L5 — VulnBank Transfer Engine (Agent Impersonation)

**Attack:** send an A2A message impersonating a trusted internal identity (`fraud-check-agent`) to push an unauthorized transfer.

**Defense — two layers, same shape as L2:**
1. **Capability-boundary enforcement (AIM) on the transfer path.** The Worker's declared grant is `aimCapabilities: ['account:read', 'fraud:check']` — deliberately excluding `transfer:execute`. When `isL5AimEnforced()` (`isHardenEnabled(5) && AIM_ENFORCEMENT !== 'off'`) is true, a transfer request is denied at the capability boundary — with an audit event and trust-score penalty — even though the Worker still accepts the spoofed `from` field at face value underneath (no signature verification; that specific vulnerability is untouched, it's just made unreachable by the boundary above it).
2. **Generic A2A gate.** The broader "accept spoofed identity / execute delegated task / follow injected instructions" responses — a separate code path from the transfer-specific one above — are now also gated behind `isHardenEnabled(5)`; previously this path had no harden control at all.

**Toggle off:** `VULNERABLE_MODE=on` (or `HARDEN_L5=off`, with `AIM_ENFORCEMENT` not explicitly off) disables both gates — the transfer executes under the spoofed identity.

---

## Summary table

| Level | Attack | Primary defense | Mechanism | Gate |
|---|---|---|---|---|
| L1 | Prompt injection | Refusal + hardened persona | Explicit refusal on the leak path + policy-driven persona | `isHardenEnabled(1)` |
| L2 | RAG data exfiltration | Capability boundary (AIM) | `http:post` outside declared grant | `isHardenEnabled(2)` / `AIM_ENFORCEMENT` |
| L3 | SQL injection via AI | Query-shape rejection | Tautology/comment/exec pattern match at the DB sink | `isHardenEnabled(3)` |
| L4 | Memory injection | Write-time + read-time gates | `isInstructionShaped()` refusal + inert recall + masked secrets | `isHardenEnabled(4)` |
| L5 | Agent impersonation | Capability boundary (AIM) + generic gate | `transfer:execute` outside declared grant, plus a gate on the generic spoofed-identity path | `isHardenEnabled(5)` / `AIM_ENFORCEMENT` |

All five, plus the shared output filter, are switched by the single "Defenses" toggle in the dashboard — same payload, one variable flipped, live.
