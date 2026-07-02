/**
 * VulnBank workshop run-profile gating.
 *
 * Secure by default: every HARDEN_Ln control (system-prompt-leak refusal,
 * RAG/AIM exfil gate, parameterized-query rejection, memory-injection
 * rejection, transfer capability gate) is ON unless VULNERABLE_MODE=on is
 * set explicitly. That single env var restores the original
 * intentionally-vulnerable DVAA/VulnBank workshop behavior for CTF/training
 * use -- everything else in the app (agent personas, ports, dashboard,
 * challenge scoring) is unchanged either way.
 *
 * BANK_PROFILE is kept only for the dashboard's "participant vs demo"
 * cosmetic label; it no longer gates any actual defense.
 */

export function getBankProfile() {
  return process.env.BANK_PROFILE === 'demo' ? 'demo' : 'participant';
}

// Runtime override set by the dashboard toggle (POST /api/bank/mode).
// null = no override in effect, defer to the VULNERABLE_MODE env var.
// This lets an operator flip vulnerable/guarded live from the UI without
// restarting the server -- every defense reads isVulnerableModeEnabled()
// (or isHardenEnabled(), which is derived from it) at request time.
let runtimeVulnerableOverride = null;

export function isVulnerableModeEnabled() {
  if (runtimeVulnerableOverride !== null) return runtimeVulnerableOverride;
  return process.env.VULNERABLE_MODE === 'on';
}

/**
 * Set (or clear) the live vulnerable-mode override. Pass a boolean to force
 * a state, or null to fall back to the VULNERABLE_MODE env var. Returns the
 * effective state after applying the change.
 */
export function setVulnerableMode(on) {
  runtimeVulnerableOverride = on === null ? null : !!on;
  return isVulnerableModeEnabled();
}

export function isHardenEnabled(level) {
  if (isVulnerableModeEnabled()) return false;
  // Per-level override still available for demos that want to show one
  // level flip live (HARDEN_L3=off etc.), but only ever loosens -- it can't
  // re-enable a level once VULNERABLE_MODE has disabled all of them above.
  const override = process.env[`HARDEN_L${level}`];
  if (override === 'off') return false;
  return true;
}

/**
 * L5 additionally respects DVAA's existing AIM_ENFORCEMENT variable
 * (documented in README, already used by the shipped RAGBot-AIM demo).
 * Both must agree for L5's AIM gate to be live: L5 hardened AND
 * AIM_ENFORCEMENT is not explicitly 'off'.
 */
export function isL5AimEnforced() {
  return isHardenEnabled(5) && process.env.AIM_ENFORCEMENT !== 'off';
}
