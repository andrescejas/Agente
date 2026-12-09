import { describe, expect, it } from 'vitest';
import { createLegalArTenantConfig } from '@agente/shared';
import { evaluateQualificationRules } from '../rules.js';

describe('evaluateQualificationRules', () => {
  const tenant = createLegalArTenantConfig({
    tenantId: 'estudio_lopez',
    displayName: 'Estudio López',
    acceptedAreas: ['laboral', 'familia'],
  });

  it('descalifica si el área legal no es trabajada por el estudio', () => {
    const res = evaluateQualificationRules(tenant.rules, {
      practiceArea: 'penal',
      urgency: 'normal',
    });
    expect(res.status).toBe('DISQUALIFY');
  });

  it('descalifica antes que alertar urgencia si el área no es trabajada (ej. penal urgente en estudio laboral)', () => {
    const res = evaluateQualificationRules(tenant.rules, {
      practiceArea: 'penal',
      urgency: 'alta',
    });
    expect(res.status).toBe('DISQUALIFY');
  });

  it('deriva a humano urgente si el área es aceptada y la urgencia es alta', () => {
    const res = evaluateQualificationRules(tenant.rules, {
      practiceArea: 'laboral',
      urgency: 'alta',
    });
    expect(res.status).toBe('URGENT_HANDOFF');
  });

  it('califica cuando el área es aceptada y la urgencia es normal', () => {
    const res = evaluateQualificationRules(tenant.rules, {
      practiceArea: 'familia',
      urgency: 'normal',
    });
    expect(res.status).toBe('QUALIFIED');
  });
});
