import { AgentTurnOutputSchema, type AgentTurnOutput } from '@agente/shared';
import { buildSystemPrompt, type AiGateway, type AnalyzeTurnInput } from './ai.gateway.js';

/**
 * Gateway de desarrollo local usando Gemini API Key gratuita de Google AI Studio
 * (https://aistudio.google.com/apikey) sin necesidad de proyecto GCP ni billing.
 */
export class GeminiApiKeyGateway implements AiGateway {
  private readonly fallbackModels = ['gemini-3.5-flash-lite', 'gemini-2.5-flash'];

  constructor(
    private readonly apiKey: string,
    private readonly model = 'gemini-2.5-flash-lite',
  ) {}

  private async callModel(
    modelName: string,
    systemPrompt: string,
    parts: Array<Record<string, unknown>>,
  ): Promise<Response> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const generationConfig: Record<string, unknown> = {
      temperature: 0.1,
      responseMimeType: 'application/json',
    };
    if (modelName.startsWith('gemini-2.5')) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts }],
        generationConfig,
      }),
    });
  }

  async analyzeTurn(input: AnalyzeTurnInput): Promise<AgentTurnOutput> {
    const systemPrompt = buildSystemPrompt(input.tenant, input.conversation);
    const parts: Array<Record<string, unknown>> = [
      { text: `Mensajes recientes del usuario:\n${input.userMessages.join('\n')}` },
    ];

    for (const audio of input.audioAttachments ?? []) {
      parts.push({
        inline_data: {
          mime_type: audio.mimeType,
          data: audio.buffer.toString('base64'),
        },
      });
    }

    const candidates = [this.model, ...this.fallbackModels.filter((m) => m !== this.model)];
    let lastErr = '';

    for (const modelName of candidates) {
      for (let attempt = 0; attempt < 2; attempt++) {
        let res: Response;
        try {
          res = await this.callModel(modelName, systemPrompt, parts);
        } catch (err) {
          lastErr = `Gemini (${modelName}) timeout/red: ${err instanceof Error ? err.message : String(err)}`;
          break; // pasar al siguiente modelo de fallback
        }

        if (res.ok) {
          const json = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!rawText) {
            throw new Error('Gemini API devolvió respuesta vacía.');
          }
          return AgentTurnOutputSchema.parse(JSON.parse(rawText));
        }

        const errText = await res.text();
        lastErr = `Gemini (${modelName}) error (${res.status}): ${errText}`;

        // Si es saturación temporal (503/429) o modelo no encontrado (404), probar siguiente intento/modelo
        if (res.status === 503 || res.status === 429) {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          continue;
        }
        if (res.status === 404) {
          break;
        }
        throw new Error(lastErr);
      }
    }

    throw new Error(lastErr || 'Gemini API no disponible tras reintentos.');
  }
}

/**
 * Fallback sin API key: extractor simple por palabras clave para probar el flujo
 * determinístico FSM + botones de calendario 100% offline.
 */
export class OfflineDemoAiGateway implements AiGateway {
  async analyzeTurn(input: AnalyzeTurnInput): Promise<AgentTurnOutput> {
    const joined = input.userMessages.join(' ').toLowerCase();
    const extracted: Record<string, string | boolean | null> = {};

    if (joined.includes('despid') || joined.includes('trabajo') || joined.includes('laboral')) {
      extracted.practiceArea = 'laboral';
    } else if (joined.includes('divorc') || joined.includes('alimentos') || joined.includes('familia')) {
      extracted.practiceArea = 'familia';
    } else if (joined.includes('penal') || joined.includes('robo') || joined.includes('detenid')) {
      extracted.practiceArea = 'penal';
    } else if (joined.includes('sucesi') || joined.includes('herencia')) {
      extracted.practiceArea = 'sucesiones';
    }

    if (joined.includes('caba') || joined.includes('capital') || joined.includes('buenos aires')) {
      extracted.jurisdiction = joined.includes('caba') ? 'CABA' : 'Buenos Aires';
    } else if (joined.includes('córdoba') || joined.includes('cordoba')) {
      extracted.jurisdiction = 'Córdoba';
    } else if (joined.includes('rosario') || joined.includes('santa fe')) {
      extracted.jurisdiction = 'Santa Fe';
    }

    if (joined.includes('no es urgente') || joined.includes('normal') || joined.includes('tranqui')) {
      extracted.urgency = 'normal';
    } else if (joined.includes('detenid') || joined.includes('urgente') || joined.includes('allanamiento')) {
      extracted.urgency = 'alta';
    }

    const nameMatch = /(?:soy|me llamo)\s+([a-záéíóúñ]+(?:\s+[a-záéíóúñ]+)?)/i.exec(
      input.userMessages.join(' '),
    );
    if (nameMatch?.[1]) {
      extracted.fullName = nameMatch[1].trim();
    }

    if (!input.conversation.collectedData.summary && input.userMessages.join(' ').length > 15) {
      extracted.summary = input.userMessages.join(' ').slice(0, 140);
    }

    const asksAdvice =
      joined.includes('cuánto me corresponde') ||
      joined.includes('cuanto me corresponde') ||
      joined.includes('prescribe') ||
      joined.includes('puedo ganar');

    const wantsHuman = joined.includes('hablar con un humano') || joined.includes('abogado real');

    const nextCollected = { ...input.conversation.collectedData, ...extracted };
    const missing = input.tenant.intakeFields.filter(
      (f) => f.required && !nextCollected[f.key],
    );

    let replyText = 'Gracias por los datos.';
    if (missing.length > 0) {
      const nextField = missing[0]!;
      replyText = `Para poder ayudarte, ¿me indicás tu ${nextField.label.toLowerCase()}?`;
    }

    return {
      extractedFields: extracted,
      intent: wantsHuman ? 'request_human' : asksAdvice ? 'ask_professional_advice' : 'provide_info',
      selectedSlotId: null,
      replyText,
    };
  }
}
