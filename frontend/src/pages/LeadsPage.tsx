import type { Conversation, Message } from '@agente/shared';
import { LEGAL_PRACTICE_AREAS_AR } from '@agente/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  ActionMenu,
  Button,
  EmptyState,
  ErrorBanner,
  Input,
  KpiCard,
  Pill,
  Select,
  SkeletonBlock,
  Toast,
  type PillTone,
} from '../components/ui';
import { panelApi } from '../lib/api';

const STATE_META: Record<string, { label: string; tone: PillTone }> = {
  INTAKE: { label: 'En recepción', tone: 'info' },
  EVALUATING: { label: 'Evaluando', tone: 'info' },
  OFFERING_SLOTS: { label: 'Ofreciendo horarios', tone: 'accent' },
  BOOKED: { label: 'Cita agendada', tone: 'success' },
  HANDOFF_HUMAN: { label: 'Requiere atención', tone: 'warning' },
  CANCELLED: { label: 'Cancelada', tone: 'neutral' },
  DISQUALIFIED: { label: 'Descartada', tone: 'neutral' },
};

const FIELD_LABELS: Record<string, string> = {
  fullName: 'Nombre y apellido',
  practiceArea: 'Área legal',
  jurisdiction: 'Localidad / Jurisdicción',
  urgency: 'Urgencia',
  summary: 'Resumen del caso',
};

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

const SENDER_LABELS: Record<Message['sender'], string> = {
  LEAD: 'Cliente',
  BOT: 'Asistente',
  HUMAN: 'Estudio',
};

function formatDateTimeAr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function formatMessageContent(msg: Message): string {
  if (/^\[AUDIO:[^\]]+\]$/.test(msg.content.trim())) {
    return 'Nota de voz recibida';
  }
  const btnMatch = /^\[BUTTON:[^\]]+\]\s*(.*)$/.exec(msg.content.trim());
  if (btnMatch) {
    return btnMatch[1] ? `Horario elegido: ${btnMatch[1]}` : 'Botón seleccionado';
  }
  return msg.content;
}

function toWaUrl(phoneE164: string): string {
  const digits = phoneE164.replace(/\D/g, '');
  return `https://wa.me/${digits}`;
}

function needsAttention(c: Conversation): boolean {
  return c.fsmState === 'HANDOFF_HUMAN' || c.mode === 'HUMAN';
}

export function LeadsPage() {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<string>('ALL');
  const [areaFilter, setAreaFilter] = useState<string>('ALL');
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'danger' } | null>(null);

  const convsQuery = useQuery({
    queryKey: ['conversations'],
    queryFn: panelApi.listConversations,
    refetchInterval: 15_000,
  });

  const detailQuery = useQuery({
    queryKey: ['conversation-messages', selectedId],
    queryFn: () => panelApi.getConversationMessages(selectedId!),
    enabled: Boolean(selectedId),
  });

  const toggleModeMutation = useMutation({
    mutationFn: ({ id, nextMode }: { id: string; nextMode: 'BOT' | 'HUMAN' }) =>
      panelApi.setConversationMode(id, nextMode),
    onSuccess: (_, vars) => {
      setToast({
        message:
          vars.nextMode === 'HUMAN'
            ? 'Asistente pausado. Podés atender esta consulta manualmente.'
            : 'Asistente reactivado.',
        tone: 'success',
      });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      if (selectedId) {
        void qc.invalidateQueries({ queryKey: ['conversation-messages', selectedId] });
      }
    },
    onError: () => {
      setToast({
        message: 'No pudimos actualizar el estado del asistente. Intentá nuevamente.',
        tone: 'danger',
      });
    },
  });

  const resetMutation = useMutation({
    mutationFn: (id: string) => panelApi.resetConversation(id),
    onSuccess: () => {
      setToast({
        message: 'Consulta reiniciada. El asistente quedó listo para un nuevo caso.',
        tone: 'success',
      });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      if (selectedId) {
        void qc.invalidateQueries({ queryKey: ['conversation-messages', selectedId] });
      }
    },
    onError: () => {
      setToast({
        message: 'No pudimos reiniciar la consulta. Intentá nuevamente.',
        tone: 'danger',
      });
    },
  });

  const conversations = convsQuery.data?.conversations ?? [];

  const kpis = useMemo(() => {
    const total = conversations.length;
    const booked = conversations.filter((c) => c.fsmState === 'BOOKED').length;
    const attention = conversations.filter(needsAttention).length;
    return { total, booked, attention };
  }, [conversations]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter((c) => {
      if (stateFilter === 'ATTENTION' && !needsAttention(c)) return false;
      if (stateFilter !== 'ALL' && stateFilter !== 'ATTENTION' && c.fsmState !== stateFilter) {
        return false;
      }
      if (areaFilter !== 'ALL') {
        const area = String(c.collectedData.practiceArea ?? '').toLowerCase();
        if (area !== areaFilter) return false;
      }
      if (q) {
        const haystack = [
          c.contactPhoneE164,
          String(c.collectedData.fullName ?? ''),
          String(c.collectedData.practiceArea ?? ''),
          String(c.collectedData.jurisdiction ?? ''),
          String(c.collectedData.summary ?? ''),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [conversations, search, stateFilter, areaFilter]);

  const hasActiveFilters = search.trim() !== '' || stateFilter !== 'ALL' || areaFilter !== 'ALL';

  function clearFilters() {
    setSearch('');
    setStateFilter('ALL');
    setAreaFilter('ALL');
  }

  async function copyPhone(phone: string) {
    try {
      await navigator.clipboard.writeText(phone);
      setToast({ message: 'Teléfono copiado al portapapeles.', tone: 'success' });
    } catch {
      setToast({ message: 'No pudimos copiar el teléfono.', tone: 'danger' });
    }
  }

  function handleResetWithConfirm(conversationId: string) {
    const ok = window.confirm(
      '¿Reiniciar esta consulta? Se limpiarán los datos del caso actual y el asistente quedará activo para una consulta nueva (el historial de mensajes se conserva).',
    );
    if (ok) {
      resetMutation.mutate(conversationId);
    }
  }

  const activeDetail = detailQuery.data?.conversation ?? null;

  return (
    <div className="space-y-5">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--c-ink)] tracking-tight">Consultas y Agenda</h1>
          <p className="text-sm text-[var(--c-ink-3)] mt-0.5">
            Leads recibidos por WhatsApp, filtrados y listos para seguimiento.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={convsQuery.isFetching}
          onClick={() => void convsQuery.refetch()}
        >
          {convsQuery.isFetching ? 'Actualizando...' : 'Actualizar'}
        </Button>
      </div>

      {/* 3 Tarjetas KPI accionables (máximo 1 destacada para alertas/pendientes) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <KpiCard
          label="Consultas totales"
          value={convsQuery.isLoading ? '—' : kpis.total}
          hint="Todas las conversaciones activas y cerradas"
          active={stateFilter === 'ALL'}
          onClick={() => setStateFilter('ALL')}
        />
        <KpiCard
          label="Citas agendadas"
          value={convsQuery.isLoading ? '—' : kpis.booked}
          hint="Turnos cargados en Google Calendar"
          active={stateFilter === 'BOOKED'}
          onClick={() => setStateFilter((prev) => (prev === 'BOOKED' ? 'ALL' : 'BOOKED'))}
        />
        <KpiCard
          label="Requieren atención"
          value={convsQuery.isLoading ? '—' : kpis.attention}
          hint="Urgencias o chats pausados para seguimiento"
          highlight={kpis.attention > 0}
          active={stateFilter === 'ATTENTION'}
          onClick={() => setStateFilter((prev) => (prev === 'ATTENTION' ? 'ALL' : 'ATTENTION'))}
        />
      </div>

      {/* Barra de filtros sin truncar */}
      <div className="rounded-[var(--r-lg)] border border-[var(--c-line)] bg-[var(--c-surface)] p-3.5 shadow-[var(--shadow-xs)] flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[220px]">
          <label htmlFor="leads-search" className="sr-only">
            Buscar consultas
          </label>
          <Input
            id="leads-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscá por nombre, teléfono, localidad o motivo..."
          />
        </div>

        <div className="min-w-[210px]">
          <label htmlFor="leads-state" className="sr-only">
            Filtrar por estado
          </label>
          <Select
            id="leads-state"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
          >
            <option value="ALL">Todos los estados</option>
            <option value="ATTENTION">Requiere atención</option>
            <option value="INTAKE">En recepción</option>
            <option value="OFFERING_SLOTS">Ofreciendo horarios</option>
            <option value="BOOKED">Cita agendada</option>
            <option value="CANCELLED">Cancelada</option>
            <option value="DISQUALIFIED">Descartada</option>
          </Select>
        </div>

        <div className="min-w-[190px]">
          <label htmlFor="leads-area" className="sr-only">
            Filtrar por área legal
          </label>
          <Select
            id="leads-area"
            value={areaFilter}
            onChange={(e) => setAreaFilter(e.target.value)}
          >
            <option value="ALL">Todas las áreas</option>
            {LEGAL_PRACTICE_AREAS_AR.map((area) => (
              <option key={area} value={area}>
                {AREA_LABELS[area] ?? area}
              </option>
            ))}
          </Select>
        </div>

        {hasActiveFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            Limpiar filtros
          </Button>
        )}
      </div>

      {/* Estado de error global */}
      {convsQuery.error && (
        <ErrorBanner
          message="No pudimos cargar las consultas en este momento. Verificá tu conexión e intentá nuevamente."
          onRetry={() => void convsQuery.refetch()}
        />
      )}

      {/* Master-Detail (responsive mobile: alterna lista y detalle sin enterrar la ficha) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Lista de consultas */}
        <section
          className={`lg:col-span-5 rounded-[var(--r-lg)] border border-[var(--c-line)] bg-[var(--c-surface)] shadow-[var(--shadow-xs)] overflow-hidden ${
            selectedId ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="px-4 py-2.5 bg-[var(--c-surface-alt)] border-b border-[var(--c-line)] flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[var(--c-ink-3)]">
            <span>Consultas ({filtered.length})</span>
            <span>Última actividad</span>
          </div>

          {convsQuery.isLoading ? (
            <div className="p-4 space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="space-y-2 pb-3 border-b border-[var(--c-line)] last:border-0">
                  <SkeletonBlock className="h-4 w-2/3" />
                  <SkeletonBlock className="h-3 w-1/2" />
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            hasActiveFilters ? (
              <EmptyState
                title="Sin resultados para estos filtros"
                description="Probá cambiar el estado, el área o limpiar la búsqueda."
                action={
                  <Button variant="secondary" size="sm" onClick={clearFilters}>
                    Limpiar filtros
                  </Button>
                }
              />
            ) : (
              <EmptyState
                title="Todavía no hay consultas registradas"
                description="Cuando un cliente escriba al WhatsApp del estudio, su ficha y conversación aparecerán acá automáticamente."
              />
            )
          ) : (
            <ul className="divide-y divide-[var(--c-line)]">
              {filtered.map((c) => {
                const name = String(c.collectedData.fullName ?? c.contactPhoneE164);
                const rawArea = c.collectedData.practiceArea
                  ? String(c.collectedData.practiceArea)
                  : '';
                const areaLabel = rawArea ? (AREA_LABELS[rawArea] ?? rawArea) : 'Sin clasificar';
                const stateInfo = STATE_META[c.fsmState] ?? {
                  label: c.fsmState,
                  tone: 'neutral' as PillTone,
                };
                const active = selectedId === c.conversationId;
                const isAttention = needsAttention(c);

                return (
                  <li key={c.conversationId}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(c.conversationId)}
                      className={`w-full text-left px-4 py-3.5 transition focus:outline-none focus:bg-[var(--c-accent-soft)]/50 ${
                        active
                          ? 'bg-[var(--c-accent-soft)]/60 border-l-4 border-l-[var(--c-accent)]'
                          : 'hover:bg-[var(--c-surface-alt)]/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-[var(--c-ink)] truncate">
                          {name}
                        </span>
                        <Pill tone={stateInfo.tone}>{stateInfo.label}</Pill>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2 text-sm text-[var(--c-ink-3)]">
                        <span className="truncate">
                          {c.contactPhoneE164} ·{' '}
                          <strong className="font-semibold text-[var(--c-ink-2)]">
                            {areaLabel}
                          </strong>
                        </span>
                        <span className="shrink-0 text-xs tabular-nums">
                          {formatDateTimeAr(c.updatedAtIso)}
                        </span>
                      </div>

                      {isAttention && (
                        <p className="mt-1 text-xs font-semibold text-[var(--c-warning)]">
                          Asistente pausado — pendiente de seguimiento
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Detalle de la consulta seleccionada */}
        <section
          className={`lg:col-span-7 rounded-[var(--r-lg)] border border-[var(--c-line)] bg-[var(--c-surface)] p-4 sm:p-5 shadow-[var(--shadow-xs)] space-y-4 ${
            selectedId ? 'block' : 'hidden lg:block'
          }`}
        >
          {!selectedId ? (
            <EmptyState
              title="Seleccioná una consulta"
              description="Elegí un contacto de la lista para revisar la ficha del caso, la cita y el historial de WhatsApp."
            />
          ) : detailQuery.isLoading ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-2 flex-1">
                  <SkeletonBlock className="h-5 w-48" />
                  <SkeletonBlock className="h-3.5 w-64" />
                </div>
                <SkeletonBlock className="h-9 w-36" />
              </div>
              <SkeletonBlock className="h-28 w-full" />
              <SkeletonBlock className="h-44 w-full" />
            </div>
          ) : detailQuery.error ? (
            <ErrorBanner
              message="No pudimos cargar el detalle de esta conversación."
              onRetry={() => void detailQuery.refetch()}
            />
          ) : activeDetail ? (
            <>
              {/* Botón volver en mobile */}
              <div className="lg:hidden">
                <Button variant="ghost" size="sm" onClick={() => setSelectedId(null)}>
                  ← Volver a consultas
                </Button>
              </div>

              {/* Encabezado de detalle sin metadatos duplicados + 1 acción primaria + menú ••• */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-[var(--c-line)]">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-bold text-base text-[var(--c-ink)] truncate">
                      {String(activeDetail.collectedData.fullName ?? activeDetail.contactPhoneE164)}
                    </h2>
                    <Pill tone={(STATE_META[activeDetail.fsmState] ?? { tone: 'neutral' }).tone}>
                      {(STATE_META[activeDetail.fsmState] ?? { label: activeDetail.fsmState }).label}
                    </Pill>
                  </div>
                  <p className="text-sm text-[var(--c-ink-3)]">
                    {activeDetail.contactPhoneE164} · Actualizado{' '}
                    {formatDateTimeAr(activeDetail.updatedAtIso)}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {activeDetail.mode === 'BOT' ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={toggleModeMutation.isPending}
                      onClick={() =>
                        toggleModeMutation.mutate({
                          id: activeDetail.conversationId,
                          nextMode: 'HUMAN',
                        })
                      }
                    >
                      {toggleModeMutation.isPending ? 'Pausando...' : 'Pausar asistente'}
                    </Button>
                  ) : activeDetail.mode === 'HUMAN' ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={resetMutation.isPending}
                      onClick={() => handleResetWithConfirm(activeDetail.conversationId)}
                    >
                      {resetMutation.isPending ? 'Reanudando...' : 'Reanudar asistente'}
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() =>
                        window.open(
                          toWaUrl(activeDetail.contactPhoneE164),
                          '_blank',
                          'noopener,noreferrer',
                        )
                      }
                    >
                      Abrir en WhatsApp
                    </Button>
                  )}

                  <ActionMenu
                    ariaLabel="Más acciones de la consulta"
                    items={[
                      {
                        label: 'Abrir en WhatsApp',
                        onClick: () =>
                          window.open(
                            toWaUrl(activeDetail.contactPhoneE164),
                            '_blank',
                            'noopener,noreferrer',
                          ),
                      },
                      {
                        label: 'Copiar teléfono',
                        onClick: () => void copyPhone(activeDetail.contactPhoneE164),
                      },
                      {
                        label: 'Reiniciar consulta (borrar ficha)',
                        danger: true,
                        dividerBefore: true,
                        disabled: resetMutation.isPending,
                        onClick: () => handleResetWithConfirm(activeDetail.conversationId),
                      },
                    ]}
                  />
                </div>
              </div>

              {/* Ficha estructurada del caso */}
              <div className="rounded-[var(--r-md)] bg-[var(--c-canvas)] border border-[var(--c-line)] p-4 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wide text-[var(--c-ink-3)]">
                  Ficha extraída del caso
                </p>

                {Object.keys(activeDetail.collectedData).length === 0 ? (
                  <p className="text-sm text-[var(--c-ink-3)]">
                    Todavía no se extrajeron datos del caso.
                  </p>
                ) : (
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2.5 text-sm">
                    {Object.entries(activeDetail.collectedData).map(([k, v]) => {
                      const label = FIELD_LABELS[k] ?? k;
                      const formattedVal =
                        k === 'practiceArea' && typeof v === 'string'
                          ? (AREA_LABELS[v] ?? v)
                          : String(v ?? '—');
                      return (
                        <div key={k} className="min-w-0">
                          <dt className="text-xs text-[var(--c-ink-3)] font-medium">{label}</dt>
                          <dd className="text-[var(--c-ink)] font-semibold break-words mt-0.5">
                            {formattedVal}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                )}

                {activeDetail.bookedSlot && (
                  <div className="pt-2.5 border-t border-[var(--c-line)] flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="font-semibold text-[var(--c-success)]">
                      Cita registrada: {activeDetail.bookedSlot.label}
                    </span>
                    <Pill tone="success">Google Calendar</Pill>
                  </div>
                )}
              </div>

              {/* Historial de mensajes */}
              <div className="space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wide text-[var(--c-ink-3)]">
                  Historial de conversación
                </p>
                <div className="space-y-2.5 max-h-[440px] overflow-y-auto pr-1">
                  {detailQuery.data!.messages.length === 0 ? (
                    <p className="text-sm text-[var(--c-ink-3)]">Sin mensajes registrados.</p>
                  ) : (
                    detailQuery.data!.messages.map((m) => {
                      const isInbound = m.direction === 'IN';
                      return (
                        <div
                          key={m.messageId}
                          className={`rounded-[var(--r-md)] px-4 py-2.5 text-sm whitespace-pre-wrap max-w-[88%] border ${
                            isInbound
                              ? 'bg-[var(--c-surface-alt)] border-[var(--c-line)] text-[var(--c-ink)] mr-auto'
                              : 'bg-[var(--c-accent-soft)] border-[var(--c-accent)]/30 text-[var(--c-ink)] ml-auto'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3 mb-1 text-xs text-[var(--c-ink-3)] font-semibold">
                            <span>{SENDER_LABELS[m.sender] ?? m.sender}</span>
                            <span className="tabular-nums font-medium">{formatDateTimeAr(m.createdAtIso)}</span>
                          </div>
                          <p className="leading-relaxed text-[var(--c-ink)]">
                            {formatMessageContent(m)}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </>
          ) : null}
        </section>
      </div>

      {toast && (
        <Toast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} />
      )}
    </div>
  );
}
