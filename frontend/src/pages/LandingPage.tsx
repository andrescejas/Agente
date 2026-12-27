import { Link } from 'react-router-dom';

const BUSINESS_DATA = {
  owner: 'Justo Jose Andres Cejas',
  product: 'VíaTurno',
  email: 'andrescejas@gmail.com',
  phoneDisplay: '+54 9 351 812-1532',
  phoneWa: '5493518121532',
  location: 'Córdoba, Argentina',
};

const STEPS = [
  {
    num: '01',
    title: 'Recepción 24/7 por WhatsApp',
    desc: 'Atiende consultas iniciales por texto o nota de voz en segundos, con aviso de confidencialidad Ley 25.326 desde el primer mensaje.',
  },
  {
    num: '02',
    title: 'Calificación y detección de urgencias',
    desc: 'Recopila área legal, localidad, urgencia y resumen del caso. Descarta especialidades que el estudio no trabaja y alerta ante urgencias reales.',
  },
  {
    num: '03',
    title: 'Agenda directa en Google Calendar',
    desc: 'Consulta disponibilidad real en tiempo real, ofrece horarios con botones en WhatsApp y crea la cita o pre-reserva en el calendario del estudio.',
  },
];

export function LandingPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[var(--c-canvas)] text-[var(--c-ink)]">
      {/* Header público */}
      <header className="bg-[#0F2922] text-white border-b border-white/10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--r-md)] bg-[#10B981] text-[#06241C] text-sm font-bold">
              VT
            </span>
            <div className="leading-tight">
              <span className="block text-sm font-bold tracking-tight text-white">
                {BUSINESS_DATA.product}
              </span>
              <span className="block text-[11px] text-white/75">
                {BUSINESS_DATA.owner}
              </span>
            </div>
          </Link>

          <nav className="flex items-center gap-4 text-xs sm:text-sm font-medium">
            <a href="#como-funciona" className="hidden sm:inline text-white/80 hover:text-white">
              Cómo funciona
            </a>
            <Link to="/privacidad" className="hidden sm:inline text-white/80 hover:text-white">
              Privacidad
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center justify-center rounded-[var(--r-md)] bg-white text-[#0F2922] px-3.5 py-2 text-xs sm:text-sm font-semibold hover:bg-white/90 transition-colors"
            >
              Ingresar al Panel
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <main className="flex-1">
        <section className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <div className="rounded-[var(--r-lg)] bg-[var(--c-surface)] border border-[var(--c-line)] p-6 sm:p-10 shadow-[var(--shadow-sm)]">
            <span className="inline-flex items-center rounded-full bg-[var(--c-accent-soft)] text-[var(--c-accent)] px-3 py-1 text-xs font-semibold">
              Automatización de atención para estudios profesionales
            </span>
            <h1 className="mt-4 text-2xl sm:text-4xl font-bold tracking-tight text-[var(--c-ink)] max-w-3xl">
              Recepción, calificación y agenda de turnos por WhatsApp en minutos
            </h1>
            <p className="mt-4 text-sm sm:text-base text-[var(--c-ink-2)] max-w-2xl leading-relaxed">
              {BUSINESS_DATA.product} organiza las consultas entrantes de tu estudio jurídico en
              WhatsApp, filtra los casos según tus especialidades y coordina reuniones
              directamente sobre tu disponibilidad real de Google Calendar.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <a
                href={`https://wa.me/${BUSINESS_DATA.phoneWa}?text=${encodeURIComponent(
                  'Hola, quiero solicitar una demo de VíaTurno para mi estudio.',
                )}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center rounded-[var(--r-md)] bg-[var(--c-accent)] hover:bg-[var(--c-accent-hover)] text-white px-5 py-2.5 text-sm font-semibold transition-colors"
              >
                Solicitar demo por WhatsApp
              </a>
              <Link
                to="/login"
                className="inline-flex items-center justify-center rounded-[var(--r-md)] border border-[var(--c-line-strong)] bg-[var(--c-surface)] hover:bg-[var(--c-canvas)] text-[var(--c-ink)] px-5 py-2.5 text-sm font-semibold transition-colors"
              >
                Acceso clientes
              </Link>
            </div>
          </div>
        </section>

        {/* Cómo funciona */}
        <section id="como-funciona" className="max-w-5xl mx-auto px-4 sm:px-6 pb-12">
          <h2 className="text-lg sm:text-xl font-bold text-[var(--c-ink)] mb-5">
            Cómo funciona
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {STEPS.map((s) => (
              <div
                key={s.num}
                className="rounded-[var(--r-lg)] bg-[var(--c-surface)] border border-[var(--c-line)] p-5 shadow-[var(--shadow-sm)]"
              >
                <span className="text-xs font-bold text-[var(--c-accent)]">{s.num}</span>
                <h3 className="mt-1.5 text-base font-bold text-[var(--c-ink)]">{s.title}</h3>
                <p className="mt-2 text-sm text-[var(--c-ink-2)] leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Resguardo profesional */}
        <section className="max-w-5xl mx-auto px-4 sm:px-6 pb-14">
          <div className="rounded-[var(--r-lg)] border border-[var(--c-line)] bg-[var(--c-surface)] p-6">
            <h2 className="text-base font-bold text-[var(--c-ink)]">
              Control del estudio y resguardo profesional
            </h2>
            <p className="mt-2 text-sm text-[var(--c-ink-2)] leading-relaxed">
              El asistente realiza exclusivamente triaje administrativo y coordinación de
              entrevistas: no emite opiniones jurídicas, no inventa horarios ni promete
              resultados. El estudio puede pausar el asistente en cualquier conversación desde el
              panel web y retomar el trato directo cuando lo necesite.
            </p>
          </div>
        </section>
      </main>

      {/* Footer con datos legales verificables */}
      <footer className="border-t border-[var(--c-line)] bg-[var(--c-surface)]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-[var(--c-ink-3)]">
          <div className="space-y-1">
            <p className="font-semibold text-[var(--c-ink)]">
              {BUSINESS_DATA.product} — Operado por {BUSINESS_DATA.owner}
            </p>
            <p>
              {BUSINESS_DATA.location} · Email:{' '}
              <a
                href={`mailto:${BUSINESS_DATA.email}`}
                className="underline hover:text-[var(--c-ink)]"
              >
                {BUSINESS_DATA.email}
              </a>{' '}
              · Tel: {BUSINESS_DATA.phoneDisplay}
            </p>
          </div>
          <div className="flex items-center gap-4 font-medium">
            <Link to="/privacidad" className="hover:text-[var(--c-ink)] underline">
              Política de Privacidad
            </Link>
            <Link to="/terminos" className="hover:text-[var(--c-ink)] underline">
              Términos de Uso
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
