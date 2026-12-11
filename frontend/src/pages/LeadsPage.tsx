import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { panelApi } from '../lib/api';

const STATE_BADGE: Record<string, string> = {
  INTAKE: 'bg-sky-900/60 text-sky-300 border-sky-700',
  OFFERING_SLOTS: 'bg-indigo-900/60 text-indigo-300 border-indigo-700',
  BOOKED: 'bg-emerald-900/60 text-emerald-300 border-emerald-700',
  DISQUALIFIED: 'bg-slate-800 text-slate-400 border-slate-700',
  HANDOFF_HUMAN: 'bg-amber-900/60 text-amber-300 border-amber-700',
};

export function LeadsPage() {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);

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
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      if (selectedId) {
        void qc.invalidateQueries({ queryKey: ['conversation-messages', selectedId] });
      }
    },
  });

  const resetMutation = useMutation({
    mutationFn: (id: string) => panelApi.resetConversation(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      if (selectedId) {
        void qc.invalidateQueries({ queryKey: ['conversation-messages', selectedId] });
      }
    },
  });

  const conversations = convsQuery.data?.conversations ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">Leads y Conversaciones</h1>
          <p className="text-xs text-slate-400">
            Consultas entrantes filtradas por el asistente virtual.
          </p>
        </div>
        <button
          onClick={() => void convsQuery.refetch()}
          className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium"
        >
          Actualizar
        </button>
      </div>

      {convsQuery.isLoading && <p className="text-sm text-slate-400">Cargando leads...</p>}
      {convsQuery.error && (
        <p className="text-sm text-rose-400">
          Error al cargar leads: {(convsQuery.error as Error).message}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Lista de conversaciones */}
        <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-slate-900 overflow-hidden">
          {conversations.length === 0 ? (
            <p className="p-6 text-sm text-slate-400">Todavía no hay conversaciones registradas.</p>
          ) : (
            <ul className="divide-y divide-slate-800">
              {conversations.map((c) => {
                const name = String(c.collectedData.fullName ?? c.contactPhoneE164);
                const area = c.collectedData.practiceArea
                  ? String(c.collectedData.practiceArea)
                  : 'Sin clasificar';
                const active = selectedId === c.conversationId;
                return (
                  <li key={c.conversationId}>
                    <button
                      onClick={() => setSelectedId(c.conversationId)}
                      className={`w-full text-left p-3.5 transition ${
                        active ? 'bg-slate-800' : 'hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-white truncate">{name}</span>
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded border font-semibold ${
                            STATE_BADGE[c.fsmState] ?? 'bg-slate-800 text-slate-300 border-slate-700'
                          }`}
                        >
                          {c.fsmState}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1 text-xs text-slate-400">
                        <span>
                          {c.contactPhoneE164} · <strong className="text-slate-300">{area}</strong>
                        </span>
                        <span className={c.mode === 'BOT' ? 'text-emerald-400' : 'text-amber-400'}>
                          {c.mode === 'BOT' ? 'Bot activo' : c.mode}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Detalle del lead seleccionado */}
        <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-4">
          {!selectedId ? (
            <p className="text-sm text-slate-400">
              Seleccioná una conversación de la izquierda para ver la ficha y el historial.
            </p>
          ) : detailQuery.isLoading ? (
            <p className="text-sm text-slate-400">Cargando detalle...</p>
          ) : detailQuery.data ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
                <div>
                  <h2 className="font-bold text-base text-white">
                    {String(
                      detailQuery.data.conversation.collectedData.fullName ??
                        detailQuery.data.conversation.contactPhoneE164,
                    )}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {detailQuery.data.conversation.contactPhoneE164} · Estado:{' '}
                    <strong className="text-slate-200">{detailQuery.data.conversation.fsmState}</strong>
                  </p>
                </div>
                <button
                  disabled={toggleModeMutation.isPending || resetMutation.isPending}
                  onClick={() => {
                    const conv = detailQuery.data!.conversation;
                    if (conv.mode === 'BOT') {
                      toggleModeMutation.mutate({
                        id: conv.conversationId,
                        nextMode: 'HUMAN',
                      });
                    } else {
                      const ok = window.confirm(
                        '¿Reanudar el bot para una nueva consulta? Se limpiarán los datos del caso anterior (el historial de mensajes se conserva).',
                      );
                      if (ok) {
                        resetMutation.mutate(conv.conversationId);
                      }
                    }
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                    detailQuery.data.conversation.mode === 'BOT'
                      ? 'bg-amber-600 hover:bg-amber-500 text-white'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  }`}
                >
                  {detailQuery.data.conversation.mode === 'BOT'
                    ? toggleModeMutation.isPending
                      ? 'Pausando...'
                      : 'Pausar bot (Tomar chat)'
                    : resetMutation.isPending
                      ? 'Reanudando...'
                      : 'Reanudar bot (nueva consulta)'}
                </button>
              </div>

              {(toggleModeMutation.error || resetMutation.error) && (
                <p className="text-xs text-rose-400 bg-rose-950/50 border border-rose-800 rounded-lg px-3 py-2">
                  Error al actualizar el bot:{' '}
                  {((toggleModeMutation.error ?? resetMutation.error) as Error).message}
                </p>
              )}

              {/* Ficha extraída */}
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 text-xs space-y-1">
                <p className="font-semibold text-slate-300 uppercase tracking-wide text-[11px]">
                  Datos extraídos del caso
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                  {Object.entries(detailQuery.data.conversation.collectedData).map(([k, v]) => (
                    <div key={k}>
                      <span className="text-slate-400">{k}:</span>{' '}
                      <span className="text-slate-100 font-medium">{String(v ?? '-')}</span>
                    </div>
                  ))}
                </div>
                {detailQuery.data.conversation.bookedSlot && (
                  <p className="pt-2 text-emerald-400 font-semibold">
                    Cita: {detailQuery.data.conversation.bookedSlot.label}
                  </p>
                )}
              </div>

              {/* Historial de mensajes */}
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {detailQuery.data.messages.map((m) => (
                  <div
                    key={m.messageId}
                    className={`rounded-lg px-3 py-2 text-xs whitespace-pre-wrap max-w-[85%] ${
                      m.direction === 'IN'
                        ? 'bg-slate-800 text-slate-100 mr-auto'
                        : 'bg-sky-900/60 border border-sky-800 text-sky-100 ml-auto'
                    }`}
                  >
                    <p className="text-[10px] text-slate-400 mb-0.5">{m.sender}</p>
                    {m.content}
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
