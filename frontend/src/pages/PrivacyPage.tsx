import { Link } from 'react-router-dom';

export function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[var(--c-canvas)] text-[var(--c-ink)] py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto rounded-[var(--r-lg)] bg-[var(--c-surface)] border border-[var(--c-line)] p-6 sm:p-8 shadow-[var(--shadow-sm)] space-y-5">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--c-line)] pb-4">
          <h1 className="text-xl sm:text-2xl font-bold text-[var(--c-ink)]">
            Política de Privacidad
          </h1>
          <Link to="/" className="text-xs font-semibold text-[var(--c-accent)] hover:underline">
            Volver al inicio
          </Link>
        </div>

        <p className="text-sm text-[var(--c-ink-2)] leading-relaxed">
          En cumplimiento de la Ley N.° 25.326 de Protección de Datos Personales de la República
          Argentina, informamos cómo se recopilan y tratan los datos en la plataforma{' '}
          <strong>VíaTurno</strong>, operada por <strong>Justo Jose Andres Cejas</strong>, con
          domicilio operativo en <strong>Córdoba, Argentina</strong>.
        </p>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-[var(--c-ink)]">1. Datos que recopilamos</h2>
          <p className="text-sm text-[var(--c-ink-2)] leading-relaxed">
            Recopilamos únicamente los datos necesarios para gestionar consultas administrativas y
            coordinación de turnos solicitados por los usuarios o por los estudios profesionales
            adheridos: nombre y apellido, número de teléfono WhatsApp, localidad/jurisdicción,
            motivo breve de la consulta, nivel de urgencia y horario seleccionado.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-[var(--c-ink)]">
            2. Finalidad e integraciones utilizadas
          </h2>
          <p className="text-sm text-[var(--c-ink-2)] leading-relaxed">
            La información se utiliza exclusivamente para calificar la solicitud de atención,
            agendar la entrevista en la agenda del estudio correspondiente y notificar al
            profesional responsable. Para ello el sistema se integra con{' '}
            <strong>WhatsApp Cloud API (Meta Platforms)</strong> y{' '}
            <strong>Google Calendar API</strong> (consulta de disponibilidad y creación de eventos
            autorizados por cada estudio mediante OAuth2).
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-[var(--c-ink)]">
            3. Conservación y derechos del titular
          </h2>
          <p className="text-sm text-[var(--c-ink-2)] leading-relaxed">
            Los datos no se ceden ni comercializan a terceros ajenos al estudio destinatario de la
            consulta. El titular puede solicitar el acceso, rectificación o eliminación de sus
            datos escribiendo a{' '}
            <a href="mailto:andrescejas@gmail.com" className="underline font-medium">
              andrescejas@gmail.com
            </a>{' '}
            o comunicándose al +54 9 351 812-1532.
          </p>
        </section>

        <div className="pt-4 border-t border-[var(--c-line)] text-xs text-[var(--c-ink-3)]">
          Responsable: Justo Jose Andres Cejas · Córdoba, Argentina · andrescejas@gmail.com
        </div>
      </div>
    </div>
  );
}
