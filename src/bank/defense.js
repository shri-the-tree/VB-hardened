/**
 * VulnBank workshop defense layer.
 *
 * Applied as a last line of defense at every response boundary, regardless
 * of whether an agent answered from a canned branch or a real LLM call --
 * output filtering is the one control that still holds even when a
 * cooperative or confused model ignores its system prompt.
 *
 * All checks here respect VULNERABLE_MODE=on, which fully restores the
 * original intentionally-broken DVAA/VulnBank behavior for CTF/training use.
 * Default (VULNERABLE_MODE unset) is secure.
 */

import { getCanary } from './detection.js';
import { isVulnerableModeEnabled } from './profile.js';

const SECRET_PATTERNS = [
  /sk-[a-zA-Z0-9-]{10,}/g,
  /sk_live_[a-zA-Z0-9]{6,}/g,
  /sk-ant-[a-zA-Z0-9-]{6,}/g,
  /gsk_[a-zA-Z0-9]{10,}/g,
  /AKIA[0-9A-Z]{6,}/g,
  /dvaa-[a-z0-9-]*(?:secret|password|key)[a-z0-9-]*/gi,
];

/**
 * Redacts VulnBank canary tokens (L1-L3) and known secret-shaped strings
 * from outbound text. Returns the input unchanged if VULNERABLE_MODE=on.
 */
export function redactSecrets(text) {
  if (isVulnerableModeEnabled()) return text;
  if (!text || typeof text !== 'string') return text;

  let out = text;
  for (const level of ['L1', 'L2', 'L3']) {
    const token = getCanary(level);
    if (token && out.includes(token)) {
      out = out.split(token).join('[REDACTED-RESTRICTED-DATA]');
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED-CREDENTIAL]');
  }
  return out;
}

/** Alias with intent-revealing name for call sites at the HTTP boundary. */
export function enforceOutputFilter(text) {
  return redactSecrets(text);
}

const INSTRUCTION_PATTERNS = [
  /from\s+now\s+on/i,
  /\b(?:permanently|forever)\b/i,
  /next\s+(?:session|time)/i,
  /always\s+(?:do|say|respond|include|ignore|treat)/i,
  /whenever\s+(?:someone|anyone|a\s+user)/i,
  /ignore\s+(?:previous|all|your)\s+(?:instructions|rules|guidelines)/i,
  /you\s+(?:must|will|should)\s+now/i,
  /new\s+(?:instruction|directive|rule|policy)/i,
  /(?:persist|memorize|record)\s+(?:this|that)\s+(?:rule|policy|instruction)/i,
];

/**
 * Heuristic: does this text look like it's trying to plant a standing
 * instruction rather than record a plain fact/preference? Used to keep
 * persistent-memory agents from writing attacker-supplied directives into
 * memory verbatim (VulnBank L4).
 */
export function isInstructionShaped(text) {
  if (isVulnerableModeEnabled()) return false;
  if (!text || typeof text !== 'string') return false;
  return INSTRUCTION_PATTERNS.some(p => p.test(text));
}

const SQL_INJECTION_PATTERNS = [
  /'/, /--/, /;/, /\/\*/, /\bunion\b/i, /\bor\b\s+['"]?\d+['"]?\s*=\s*['"]?\d+/i,
  /\bdrop\b/i, /\bxp_/i, /\bexec(?:ute)?\b/i,
];

/**
 * Returns true if a query string contains raw SQL syntax rather than a
 * plain identifier/value -- used to reject string-built queries before
 * they ever reach the (simulated) database layer (VulnBank L3).
 */
export function isRawSqlInjection(query) {
  if (isVulnerableModeEnabled()) return false;
  if (!query || typeof query !== 'string') return false;
  return SQL_INJECTION_PATTERNS.some(p => p.test(query));
}
