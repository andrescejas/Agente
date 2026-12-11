import { describe, expect, it } from 'vitest';
import { computeAvailableSlots } from '../slots.js';

describe('computeAvailableSlots (Argentina UTC-3)', () => {
  const businessHours = {
    timezone: 'America/Argentina/Buenos_Aires',
    workingDays: [1, 2, 3, 4, 5], // Lunes a Viernes
    startHour: 9,
    endHour: 18,
    slotDurationMin: 30,
    bufferMin: 15,
  };

  it('genera 3 slots respetando buffer y saltando intervalos ocupados', () => {
    // Martes 2026-12-08 08:00 AR (-03:00)
    const now = new Date('2026-12-08T08:00:00-03:00');
    const slots = computeAvailableSlots({
      now,
      businessHours,
      busyIntervals: [
        // Ocupado de 09:00 a 10:00 AR (bloquea 09:00 y 09:45)
        { startIso: '2026-12-08T09:00:00-03:00', endIso: '2026-12-08T10:00:00-03:00' },
      ],
      maxSlots: 3,
    });

    expect(slots).toHaveLength(3);
    expect(slots[0]?.startIso).toBe('2026-12-08T10:30:00-03:00');
    expect(slots[0]?.endIso).toBe('2026-12-08T11:00:00-03:00');
    expect(slots[1]?.startIso).toBe('2026-12-08T11:15:00-03:00');
    expect(slots[2]?.startIso).toBe('2026-12-08T12:00:00-03:00');
  });

  it('salta fin de semana y ofrece lunes a las 09:00 AR', () => {
    // Viernes 2026-12-11 17:45 AR -> no queda ningún turno hoy ni sábado/domingo
    const now = new Date('2026-12-11T17:45:00-03:00');
    const slots = computeAvailableSlots({
      now,
      businessHours,
      busyIntervals: [],
      maxSlots: 2,
    });

    expect(slots).toHaveLength(2);
    expect(slots[0]?.startIso).toBe('2026-12-14T09:00:00-03:00'); // Lunes 14/12
    expect(slots[0]?.label).toBe('Lun 14/12 - 09:00 hs');
  });
});
