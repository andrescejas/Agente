import type { CollectedData, QualificationRule } from '@agente/shared';

export type QualificationEvaluation =
  | { status: 'QUALIFIED' }
  | { status: 'DISQUALIFY'; ruleId: string; reason: string }
  | { status: 'URGENT_HANDOFF'; ruleId: string; reason: string };

function matchesRule(rule: QualificationRule, fieldValue: string | boolean | null | undefined): boolean {
  if (fieldValue === undefined || fieldValue === null || fieldValue === '') {
    return false;
  }

  switch (rule.operator) {
    case 'equals':
      return String(fieldValue).toLowerCase() === String(rule.value).toLowerCase();
    case 'is_true':
      return fieldValue === true;
    case 'in': {
      if (!Array.isArray(rule.value)) return false;
      const normalized = String(fieldValue).toLowerCase();
      return rule.value.some((v) => v.toLowerCase() === normalized);
    }
    case 'not_in': {
      if (!Array.isArray(rule.value)) return false;
      const normalized = String(fieldValue).toLowerCase();
      return !rule.value.some((v) => v.toLowerCase() === normalized);
    }
  }
}

/**
 * Evalúa las reglas declarativas del tenant en el orden definido.
 * Si una regla no tiene el campo aún presente en collectedData, se omite.
 */
export function evaluateQualificationRules(
  rules: QualificationRule[],
  collectedData: CollectedData,
): QualificationEvaluation {
  for (const rule of rules) {
    const val = collectedData[rule.field];
    if (matchesRule(rule, val)) {
      return {
        status: rule.outcome,
        ruleId: rule.id,
        reason: rule.reason,
      };
    }
  }
  return { status: 'QUALIFIED' };
}
