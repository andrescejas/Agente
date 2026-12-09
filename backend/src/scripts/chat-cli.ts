import readline from 'node:readline';

const BASE_URL = process.env.LOCAL_API_URL ?? 'http://localhost:8080';
const FROM = process.env.LOCAL_TEST_PHONE ?? '+5491112345678';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

console.log('======================================================');
console.log('  Chat CLI Local — @agente (Estudio López Piloto)');
console.log('  Escribí como cliente. Para elegir botón: /btn slot_1');
console.log('  Para salir: /salir');
console.log('======================================================\n');

function ask() {
  rl.question('Vos > ', async (raw) => {
    const line = raw.trim();
    if (!line) return ask();
    if (line === '/salir' || line === '/exit') {
      rl.close();
      return;
    }

    const payload = line.startsWith('/btn ')
      ? { from: FROM, buttonId: line.slice(5).trim() }
      : { from: FROM, text: line };

    try {
      const res = await fetch(`${BASE_URL}/dev/simulate-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        state?: string;
        collectedData?: Record<string, unknown>;
        outbound?: Array<{
          toE164: string;
          body: string;
          buttons?: Array<{ id: string; title: string }>;
        }>;
      };

      for (const msg of json.outbound ?? []) {
        const prefix = msg.toE164 === FROM ? 'Bot' : `Alerta Abogado (${msg.toE164})`;
        console.log(`\n${prefix} > ${msg.body}`);
        if (msg.buttons && msg.buttons.length > 0) {
          console.log(
            '  Botones disponibles:',
            msg.buttons.map((b) => `/btn ${b.id} (${b.title})`).join(' | '),
          );
        }
      }
      console.log(`  [Estado: ${json.state ?? '?'} | Datos: ${JSON.stringify(json.collectedData ?? {})}]\n`);
    } catch (err) {
      console.error('Error conectando a dev:local (¿corriste pnpm --filter @agente/backend run dev:local?):', err);
    }

    ask();
  });
}

ask();
