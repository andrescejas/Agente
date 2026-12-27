import { Link } from 'react-router-dom';

export function TermsPage() {
  return (
    <div className="min-h-screen bg-[var(--c-canvas)] text-[var(--c-ink)] py-10 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto rounded-[var(--r-lg)] bg-[var(--c-surface)] border border-[var(--c-line)] p-6 sm:p-8 shadow-[var(--shadow-sm)] space-y-5">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--c-line)] pb-4">
          <h1 className="text-xl sm:text-2xl font-bold text-[var(--c-ink)]">
            Términos y Condiciones de Uso
          </h1>
          <Link to="/" className="text-xs font-semibold text-[var(--c-accent)] hover:underline">
            Volver al inicio
          </Link>
        </div>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-[var(--c-ink)]">1. Objeto del servicio</h2>
          <p className="text-sm text-[var(--c-ink-2)] leading-relaxed">
            <strong>VíaTurno</strong>, operado por <strong>Justo Jose Andres Cejas</strong> (Córdoba,
            Argentina), es una herramienta de software de automatización administrativa para
            recepción de mensajes, triaje inicial y coordinación de turnos en Google Calendar vía
            WhatsApp.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-[var(--c-ink)]">
            2. Alcance profesional y reservas
          </h2>
          <p className="text-sm text-[var(--c-ink-2)] leading-relaxed">
            El asistente virtual no brinda asesoramiento jurídico, médico ni técnico, ni garantiza
            resultados sobre casos o consultas. Cuando un estudio opera en modalidad de pre-reserva,
            la fecha elegida queda sujeta a confirmación final por parte del profesional.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-[var(--c-ink)]">3. Contacto</h2>
          <p className="text-sm text-[var(--c-ink-2)] leading-relaxed">
            Por consultas comerciales, soporte o reclamos relacionados con el servicio, comunicarse
            con <strong>Justo Jose Andres Cejas</strong> a{' '}
            <a href="mailto:andrescejas@gmail.com" className="underline font-medium">
              andrescejas@gmail.com
            </a>{' '}
            o al teléfono +54 9 351 812-1532.
          </p>
        </section>
      </div>
    </div>
  );
}
