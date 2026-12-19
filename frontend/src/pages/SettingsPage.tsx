import { LEGAL_PRACTICE_AREAS_AR } from '@agente/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import {
  Button,
  ErrorBanner,
  Input,
  Pill,
  Select,
  SkeletonBlock,
  Textarea,
  Toast,
} from '../components/ui';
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

const AREA_LABELS: Record<string, string> = {
  laboral: 'Laboral',
  familia: 'Familia',
  civil: 'Civil',
  penal: 'Penal',
  sucesiones: 'Sucesiones',
  accidentes: 'Accidentes',
  comercial: 'Comercial',
  otro: 'Otro',
};

export function SettingsPage() {
  const qc = useQueryClient();
  const tenantQuery = useQuery({
    queryKey: ['tenant'],
    queryFn: panelApi.getTenant,
  });

  const [displayName, setDisplayName] = useState('');
  const [tone, setTone] = useState('');
  const [pricingPolicyMessage, setPricingPolicyMessage] = useState('');
  const [welcomeIntro, setWelcomeIntro] = useState('');
  const [bookingMode, setBookingMode] = useState<'direct' | 'pre_booking'>('pre_booking');
  const [urgentAlertContact, setUrgentAlertContact] = useState('');
  const [acceptedAreas, setAcceptedAreas] = useState<string[]>([]);
  const [startHour, setStartHour] = useState(9);
  const [endHour, setEndHour] = useState(18);
  const [workingDays, setWorkingDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [slotDurationMin, setSlotDurationMin] = useState(30);
  const [bufferMin, setBufferMin] = useState(15);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'danger' } | null>(null);
  const [connectingCal, setConnectingCal] = useState(false);

  useEffect(() => {
    const t = tenantQuery.data?.tenant;
    if (!t) return;
    setDisplayName(t.displayName);
    setTone(t.tone);
    setPricingPolicyMessage(t.pricingPolicyMessage ?? '');
    setWelcomeIntro(t.welcomeIntro ?? '');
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
      setToast({ message: 'Configuración guardada correctamente.', tone: 'success' });
      void qc.invalidateQueries({ queryKey: ['tenant'] });
    },
    onError: () => {
      setToast({
        message: 'No pudimos guardar los cambios. Revisá los datos e intentá nuevamente.',
        tone: 'danger',
      });
    },
  });

  async function handleConnectCalendar() {
    setConnectingCal(true);
    try {
      const { authUrl } = await panelApi.getCalendarAuthUrl();
      window.location.href = authUrl;
    } catch {
      setConnectingCal(false);
      setToast({
        message: 'No pudimos iniciar la conexión con Google Calendar. Intentá en unos segundos.',
        tone: 'danger',
      });
    }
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
      welcomeIntro: welcomeIntro.trim(),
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

  if (tenantQuery.isLoading) {
    return (
      <div className="max-w-3xl space-y-5">
        <div className="space-y-2">
          <SkeletonBlock className="h-6 w-56" />
          <SkeletonBlock className="h-4 w-80" />
        </div>
        <div className="rounded-[var(--r-lg)] border border-[var(--c-line)] bg-[var(--c-surface)] p-5 space-y-3">
          <SkeletonBlock className="h-5 w-40" />
          <SkeletonBlock className="h-4 w-64" />
        </div>
        <div className="rounded-[var(--r-lg)] border border-[var(--c-line)] bg-[var(--c-surface)] p-5 space-y-4">
          <SkeletonBlock className="h-10 w-full" />
          <SkeletonBlock className="h-10 w-full" />
          <SkeletonBlock className="h-24 w-full" />
        </div>
      </div>
    );
  }

  if (tenantQuery.error) {
    return (
      <div className="max-w-3xl">
        <ErrorBanner
          message="No pudimos cargar la configuración del estudio. Verificá tu conexión e intentá nuevamente."
          onRetry={() => void tenantQuery.refetch()}
        />
      </div>
    );
  }

  const calendarConnected = tenantQuery.data?.calendarConnected ?? false;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[var(--c-ink)] tracking-tight">Configuración del Estudio</h1>
        <p className="text-sm text-[var(--c-ink-3)] mt-0.5">
          Ajustá cómo atiende, filtra y agenda el asistente. Los avisos legales y límites de seguridad permanecen protegidos.
        </p>
      </div>

      {/* Integración Google Calendar */}
      <section className="rounded-[var(--r-lg)] border border-[var(--c-line)] bg-[var(--c-surface)] p-5 shadow-[var(--shadow-xs)] flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-bold text-[var(--c-ink)]">Google Calendar</h2>
            <Pill tone={calendarConnected ? 'success' : 'warning'}>
              {calendarConnected ? 'Conectado' : 'Pendiente de conexión'}
            </Pill>
          </div>
          <p className="text-sm text-[var(--c-ink-3)]">
            {calendarConnected
              ? 'El asistente consulta tu disponibilidad real y carga las citas automáticamente.'
              : 'Conectá tu cuenta de Google para ofrecer horarios reales en WhatsApp.'}
          </p>
        </div>
        <Button
          variant={calendarConnected ? 'secondary' : 'primary'}
          size="sm"
          disabled={connectingCal}
          onClick={() => void handleConnectCalendar()}
        >
          {connectingCal
            ? 'Redirigiendo...'
            : calendarConnected
              ? 'Reconectar Calendar'
              : 'Conectar Google Calendar'}
        </Button>
      </section>

      {/* Formulario principal */}
      <form
        onSubmit={handleSubmit}
        className="rounded-[var(--r-lg)] border border-[var(--c-line)] bg-[var(--c-surface)] p-5 sm:p-6 shadow-[var(--shadow-xs)] space-y-6"
      >
        {/* Bloque 1: Identidad */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-[var(--c-ink)] border-b border-[var(--c-line)] pb-2">
            Identidad y alertas
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="cfg-name"
                className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
              >
                Nombre del estudio
              </label>
              <Input
                id="cfg-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </div>

            <div>
              <label
                htmlFor="cfg-alert"
                className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
              >
                WhatsApp para alertas (urgencias y citas)
              </label>
              <Input
                id="cfg-alert"
                value={urgentAlertContact}
                onChange={(e) => setUrgentAlertContact(e.target.value)}
                placeholder="+549351XXXXXXXX"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="cfg-tone"
              className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
            >
              Tono de atención
            </label>
            <Input
              id="cfg-tone"
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              required
            />
          </div>

          <div>
            <label
              htmlFor="cfg-intro"
              className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
            >
              Presentación inicial en el primer mensaje (opcional)
            </label>
            <Textarea
              id="cfg-intro"
              value={welcomeIntro}
              onChange={(e) => setWelcomeIntro(e.target.value)}
              rows={2}
              maxLength={400}
              placeholder="Ej.: Atendemos presencial en Av. Colón 500 (Córdoba) y virtual por videollamada. Dejalo vacío si preferís no mostrar dirección o valor al inicio."
            />
            <p className="mt-1 text-xs text-[var(--c-ink-3)]">
              Si lo completás, se envía una sola vez al comenzar la charla (ideal para dirección, modalidad presencial/virtual o valor fijo de consulta).
            </p>
          </div>

          <div>
            <label
              htmlFor="cfg-pricing"
              className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
            >
              Respuesta sobre honorarios / costos (cuando el cliente pregunta precios)
            </label>
            <Textarea
              id="cfg-pricing"
              value={pricingPolicyMessage}
              onChange={(e) => setPricingPolicyMessage(e.target.value)}
              rows={2}
              maxLength={400}
            />
          </div>
        </div>

        {/* Bloque 2: Áreas legales */}
        <div className="space-y-3">
          <div className="border-b border-[var(--c-line)] pb-2">
            <h2 className="text-base font-bold text-[var(--c-ink)]">Áreas legales aceptadas</h2>
            <p className="text-sm text-[var(--c-ink-3)] mt-0.5">
              Las consultas de áreas sin tildar se descartan cortésmente de forma automática.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {LEGAL_PRACTICE_AREAS_AR.map((area) => {
              const checked = acceptedAreas.includes(area);
              return (
                <label
                  key={area}
                  className={`flex items-center gap-2 px-3 py-2.5 rounded-[var(--r-md)] border text-sm font-semibold cursor-pointer transition ${
                    checked
                      ? 'border-[var(--c-accent)] bg-[var(--c-accent-soft)] text-[var(--c-accent-ink)]'
                      : 'border-[var(--c-line-control)] bg-[var(--c-surface)] text-[var(--c-ink-2)] hover:bg-[var(--c-surface-alt)]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleArea(area)}
                    className="accent-[var(--c-accent)] h-3.5 w-3.5"
                  />
                  <span>{AREA_LABELS[area] ?? area}</span>
                </label>
              );
            })}
          </div>
          {acceptedAreas.length === 0 && (
            <p className="text-xs font-medium text-[var(--c-danger)]">
              Seleccioná al menos un área para guardar la configuración.
            </p>
          )}
        </div>

        {/* Bloque 3: Agenda */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-[var(--c-ink)] border-b border-[var(--c-line)] pb-2">
            Reglas de agenda
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
            <div className="sm:col-span-6">
              <label
                htmlFor="cfg-mode"
                className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
              >
                Modo de agendamiento
              </label>
              <Select
                id="cfg-mode"
                value={bookingMode}
                onChange={(e) => setBookingMode(e.target.value as 'direct' | 'pre_booking')}
              >
                <option value="pre_booking">Pre-reserva (a confirmar por el estudio)</option>
                <option value="direct">Reserva directa automática</option>
              </Select>
            </div>
            <div className="sm:col-span-3">
              <label
                htmlFor="cfg-start"
                className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
              >
                Hora inicio (AR)
              </label>
              <Input
                id="cfg-start"
                type="number"
                min={0}
                max={23}
                value={startHour}
                onChange={(e) => setStartHour(Number(e.target.value))}
              />
            </div>
            <div className="sm:col-span-3">
              <label
                htmlFor="cfg-end"
                className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
              >
                Hora fin (AR)
              </label>
              <Input
                id="cfg-end"
                type="number"
                min={1}
                max={24}
                value={endHour}
                onChange={(e) => setEndHour(Number(e.target.value))}
              />
            </div>
          </div>

          <div>
            <span className="block text-sm font-semibold text-[var(--c-ink-2)] mb-2">
              Días laborales de atención
            </span>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((d) => {
                const checked = workingDays.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleDay(d.id)}
                    className={`px-3.5 py-1.5 rounded-[var(--r-md)] border text-sm font-semibold transition ${
                      checked
                        ? 'border-[var(--c-accent)] bg-[var(--c-accent-soft)] text-[var(--c-accent-ink)]'
                        : 'border-[var(--c-line-control)] bg-[var(--c-surface)] text-[var(--c-ink-2)] hover:bg-[var(--c-surface-alt)]'
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
            {workingDays.length === 0 && (
              <p className="mt-1.5 text-xs font-medium text-[var(--c-danger)]">
                Elegí al menos un día laboral.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="cfg-duration"
                className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
              >
                Duración de cada reunión
              </label>
              <Select
                id="cfg-duration"
                value={slotDurationMin}
                onChange={(e) => setSlotDurationMin(Number(e.target.value))}
              >
                <option value={15}>15 minutos</option>
                <option value={30}>30 minutos</option>
                <option value={45}>45 minutos</option>
                <option value={60}>60 minutos</option>
                <option value={90}>90 minutos</option>
              </Select>
            </div>
            <div>
              <label
                htmlFor="cfg-buffer"
                className="block text-sm font-semibold text-[var(--c-ink-2)] mb-1.5"
              >
                Pausa entre reuniones (colchón)
              </label>
              <Select
                id="cfg-buffer"
                value={bufferMin}
                onChange={(e) => setBufferMin(Number(e.target.value))}
              >
                <option value={0}>Sin pausa (0 min)</option>
                <option value={10}>10 minutos</option>
                <option value={15}>15 minutos</option>
                <option value={30}>30 minutos</option>
              </Select>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end pt-2 border-t border-[var(--c-line)]">
          <Button
            type="submit"
            disabled={saveMutation.isPending || acceptedAreas.length === 0 || workingDays.length === 0}
          >
            {saveMutation.isPending ? 'Guardando...' : 'Guardar cambios'}
          </Button>
        </div>
      </form>

      {toast && (
        <Toast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} />
      )}
    </div>
  );
}
