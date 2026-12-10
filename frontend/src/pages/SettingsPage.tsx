import { LEGAL_PRACTICE_AREAS_AR } from '@agente/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { panelApi } from '../lib/api';

const WEEKDAYS = [
  { id: 1, label: 'Lun' },
  { id: 2, label: 'Mar' },
  { id: 3, label: 'Mié' },
  { id: 4, label: 'Jue' },
  { id: 5, label: 'Vie' },
  { id: 6, label: 'Sáb' },
  { id: 0, label: 'Dom' },
] as const;

export function SettingsPage() {
  const qc = useQueryClient();
  const tenantQuery = useQuery({
    queryKey: ['tenant'],
    queryFn: panelApi.getTenant,
  });

  const [displayName, setDisplayName] = useState('');
  const [tone, setTone] = useState('');
  const [pricingPolicyMessage, setPricingPolicyMessage] = useState('');
  const [bookingMode, setBookingMode] = useState<'direct' | 'pre_booking'>('pre_booking');
  const [urgentAlertContact, setUrgentAlertContact] = useState('');
  const [acceptedAreas, setAcceptedAreas] = useState<string[]>([]);
  const [startHour, setStartHour] = useState(9);
  const [endHour, setEndHour] = useState(18);
  const [workingDays, setWorkingDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [slotDurationMin, setSlotDurationMin] = useState(30);
  const [bufferMin, setBufferMin] = useState(15);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    const t = tenantQuery.data?.tenant;
    if (!t) return;
    setDisplayName(t.displayName);
    setTone(t.tone);
    setPricingPolicyMessage(t.pricingPolicyMessage ?? '');
    setBookingMode(t.bookingMode);
    setUrgentAlertContact(t.urgentAlertContact ?? '');
    setStartHour(t.businessHours.startHour);
    setEndHour(t.businessHours.endHour);
    setWorkingDays(t.businessHours.workingDays ?? [1, 2, 3, 4, 5]);
    setSlotDurationMin(t.businessHours.slotDurationMin ?? 30);
    setBufferMin(t.businessHours.bufferMin ?? 15);
    const areaRule = t.rules.find((r) => r.id === 'accepted_practice_areas');
    if (areaRule && Array.isArray(areaRule.value)) {
      setAcceptedAreas(areaRule.value);
    }
  }, [tenantQuery.data]);

  const saveMutation = useMutation({
    mutationFn: panelApi.patchTenant,
    onSuccess: () => {
      setSavedMsg('Configuración guardada correctamente.');
      void qc.invalidateQueries({ queryKey: ['tenant'] });
      setTimeout(() => setSavedMsg(null), 3000);
    },
  });

  async function handleConnectCalendar() {
    const { authUrl } = await panelApi.getCalendarAuthUrl();
    window.location.href = authUrl;
  }

  function toggleArea(area: string) {
    setAcceptedAreas((prev) =>
      prev.includes(area) ? prev.filter((a) => a !== area) : [...prev, area],
    );
  }

  function toggleDay(dayId: number) {
    setWorkingDays((prev) =>
      prev.includes(dayId) ? prev.filter((d) => d !== dayId) : [...prev, dayId],
    );
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const current = tenantQuery.data?.tenant;
    if (!current || acceptedAreas.length === 0 || workingDays.length === 0) return;

    saveMutation.mutate({
      displayName: displayName.trim(),
      tone: tone.trim(),
      pricingPolicyMessage: pricingPolicyMessage.trim() || undefined,
      bookingMode,
      urgentAlertContact: urgentAlertContact.trim() || undefined,
      acceptedAreas,
      businessHours: {
        ...current.businessHours,
        workingDays,
        startHour,
        endHour,
        slotDurationMin,
        bufferMin,
      },
    });
  }

  if (tenantQuery.isLoading) return <p className="text-sm text-slate-400">Cargando configuración...</p>;
  if (tenantQuery.error) {
    return (
      <p className="text-sm text-rose-400">
        Error: {(tenantQuery.error as Error).message}
      </p>
    );
  }

  const calendarConnected = tenantQuery.data?.calendarConnected ?? false;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-white">Configuración del Estudio</h1>
        <p className="text-xs text-slate-400">
          Parámetros operativos del asistente virtual (los guardrails legales de seguridad están protegidos).
        </p>
      </div>

      {/* Conexión Google Calendar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white">Google Calendar</h2>
          <p className="text-xs text-slate-400">
            Estado:{' '}
            <strong className={calendarConnected ? 'text-emerald-400' : 'text-amber-400'}>
              {calendarConnected ? 'Conectado' : 'Pendiente de conexión'}
            </strong>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleConnectCalendar()}
          className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white"
        >
          {calendarConnected ? 'Reconectar Google Calendar' : 'Conectar Google Calendar'}
        </button>
      </div>

      {/* Formulario de reglas del estudio */}
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-5"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Nombre del estudio
            </label>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              WhatsApp para alertas urgentes (E.164)
            </label>
            <input
              value={urgentAlertContact}
              onChange={(e) => setUrgentAlertContact(e.target.value)}
              placeholder="+54911XXXXXXXX"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1">
            Tono de atención
          </label>
          <input
            value={tone}
            onChange={(e) => setTone(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1">
            Respuesta sobre costos / honorarios (cuando el cliente pregunta precios)
          </label>
          <textarea
            value={pricingPolicyMessage}
            onChange={(e) => setPricingPolicyMessage(e.target.value)}
            rows={2}
            maxLength={400}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-2">
            Áreas legales que trabaja el estudio (las demás se descartan cortésmente)
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {LEGAL_PRACTICE_AREAS_AR.map((area) => {
              const checked = acceptedAreas.includes(area);
              return (
                <label
                  key={area}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer capitalize ${
                    checked
                      ? 'border-sky-500 bg-sky-950/50 text-white'
                      : 'border-slate-700 bg-slate-950 text-slate-400'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleArea(area)}
                    className="accent-sky-500"
                  />
                  {area}
                </label>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Modo de agendamiento
            </label>
            <select
              value={bookingMode}
              onChange={(e) => setBookingMode(e.target.value as 'direct' | 'pre_booking')}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="pre_booking">Pre-reserva (a confirmar)</option>
              <option value="direct">Reserva directa automática</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Hora inicio (AR)
            </label>
            <input
              type="number"
              min={0}
              max={23}
              value={startHour}
              onChange={(e) => setStartHour(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Hora fin (AR)
            </label>
            <input
              type="number"
              min={1}
              max={24}
              value={endHour}
              onChange={(e) => setEndHour(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-2">
            Días laborales de atención
          </label>
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map((d) => {
              const checked = workingDays.includes(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => toggleDay(d.id)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                    checked
                      ? 'border-sky-500 bg-sky-950/60 text-white'
                      : 'border-slate-700 bg-slate-950 text-slate-400'
                  }`}
                >
                  {d.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Duración de cada reunión
            </label>
            <select
              value={slotDurationMin}
              onChange={(e) => setSlotDurationMin(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value={15}>15 minutos</option>
              <option value={30}>30 minutos</option>
              <option value={45}>45 minutos</option>
              <option value={60}>60 minutos</option>
              <option value={90}>90 minutos</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Pausa entre reuniones (colchón)
            </label>
            <select
              value={bufferMin}
              onChange={(e) => setBufferMin(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value={0}>Sin pausa (0 min)</option>
              <option value={10}>10 minutos</option>
              <option value={15}>15 minutos</option>
              <option value={30}>30 minutos</option>
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-emerald-400">{savedMsg ?? ''}</span>
          <button
            type="submit"
            disabled={saveMutation.isPending || acceptedAreas.length === 0 || workingDays.length === 0}
            className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-sm font-semibold text-white"
          >
            {saveMutation.isPending ? 'Guardando...' : 'Guardar cambios'}
          </button>
        </div>
      </form>
    </div>
  );
}
