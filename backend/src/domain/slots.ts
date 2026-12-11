import type { BusinessHours, OfferedSlot } from '@agente/shared';

export interface BusyInterval {
  startIso: string;
  endIso: string;
}

export interface ComputeSlotsInput {
  /** Instante actual de referencia */
  now: Date;
  businessHours: BusinessHours;
  busyIntervals: BusyInterval[];
  maxSlots?: number;
  searchDays?: number;
}

const AR_OFFSET_HOURS = -3; // America/Argentina/Buenos_Aires (UTC-3, sin DST)
const DAY_NAMES_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toArParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dayOfWeek: number;
} {
  const shifted = new Date(date.getTime() + AR_OFFSET_HOURS * 60 * 60 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    dayOfWeek: shifted.getUTCDay(),
  };
}

function fromArParts(year: number, month: number, day: number, hour: number, minute: number): Date {
  const utcMs = Date.UTC(year, month - 1, day, hour - AR_OFFSET_HOURS, minute, 0, 0);
  return new Date(utcMs);
}

function formatArIso(year: number, month: number, day: number, hour: number, minute: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:00-03:00`;
}

function formatSlotLabel(dayOfWeek: number, day: number, month: number, hour: number, minute: number): string {
  const dayName = DAY_NAMES_ES[dayOfWeek] ?? 'Día';
  return `${dayName} ${pad2(day)}/${pad2(month)} - ${pad2(hour)}:${pad2(minute)} hs`;
}

/**
 * Calcula hasta maxSlots horarios libres reales en zona horaria Argentina (UTC-3),
 * respetando días laborales, ventana horaria, duración de turno, buffer y eventos ocupados.
 */
export function computeAvailableSlots(input: ComputeSlotsInput): OfferedSlot[] {
  const maxSlots = input.maxSlots ?? 3;
  const searchDays = input.searchDays ?? 7;
  const { workingDays, startHour, endHour, slotDurationMin, bufferMin } = input.businessHours;

  const busyRanges = input.busyIntervals.map((b) => ({
    startMs: new Date(b.startIso).getTime(),
    endMs: new Date(b.endIso).getTime(),
  }));

  const stepMin = slotDurationMin + bufferMin;
  const minStartMs = input.now.getTime() + 30 * 60 * 1000; // Mínimo 30 min de anticipación
  const baseParts = toArParts(input.now);

  const slots: OfferedSlot[] = [];

  for (let dayOffset = 0; dayOffset < searchDays && slots.length < maxSlots; dayOffset++) {
    const candidateDayUtc = new Date(
      Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + dayOffset, 12, 0, 0),
    );
    const dayParts = toArParts(candidateDayUtc);

    if (!workingDays.includes(dayParts.dayOfWeek)) {
      continue;
    }

    const startTotalMin = startHour * 60;
    const endTotalMin = endHour * 60;

    for (
      let cursorMin = startTotalMin;
      cursorMin + slotDurationMin <= endTotalMin && slots.length < maxSlots;
      cursorMin += stepMin
    ) {
      const slotStartHour = Math.floor(cursorMin / 60);
      const slotStartMinute = cursorMin % 60;
      const slotEndTotalMin = cursorMin + slotDurationMin;
      const slotEndHour = Math.floor(slotEndTotalMin / 60);
      const slotEndMinute = slotEndTotalMin % 60;

      const slotStartDate = fromArParts(
        dayParts.year,
        dayParts.month,
        dayParts.day,
        slotStartHour,
        slotStartMinute,
      );
      const slotEndDate = fromArParts(
        dayParts.year,
        dayParts.month,
        dayParts.day,
        slotEndHour,
        slotEndMinute,
      );

      const startMs = slotStartDate.getTime();
      const endMs = slotEndDate.getTime();

      if (startMs < minStartMs) {
        continue;
      }

      const overlapsBusy = busyRanges.some((busy) => startMs < busy.endMs && endMs > busy.startMs);
      if (overlapsBusy) {
        continue;
      }

      const slotIndex = slots.length + 1;
      slots.push({
        slotId: `slot_${slotIndex}`,
        label: formatSlotLabel(
          dayParts.dayOfWeek,
          dayParts.day,
          dayParts.month,
          slotStartHour,
          slotStartMinute,
        ),
        startIso: formatArIso(dayParts.year, dayParts.month, dayParts.day, slotStartHour, slotStartMinute),
        endIso: formatArIso(dayParts.year, dayParts.month, dayParts.day, slotEndHour, slotEndMinute),
      });
    }
  }

  return slots;
}
