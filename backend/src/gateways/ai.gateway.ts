import {
  AgentTurnOutputSchema,
  type AgentTurnOutput,
  type Conversation,
  type TenantConfig,
} from '@agente/shared';
import { VertexAI, type Part } from '@google-cloud/vertexai';
import { getMissingRequiredFields } from '../domain/fsm.js';

export interface AnalyzeTurnInput {
  tenant: TenantConfig;
  conversation: Conversation;
  userMessages: string[];
  audioAttachments?: Array<{ buffer: Buffer; mimeType: string }>;
}

export interface AiGateway {
  analyzeTurn(input: AnalyzeTurnInput): Promise<AgentTurnOutput>;
}

export function buildSystemPrompt(tenant: TenantConfig, conversation: Conversation): string {
  const missing = getMissingRequiredFields(tenant.intakeFields, conversation.collectedData);
  const fieldsSpec = tenant.intakeFields
    .map((f) => {
      const opts = f.options ? ` (valores exactos: ${f.options.join(', ')})` : '';
      return `- ${f.key}: ${f.description}${opts}`;
    })
    .join('\n');

  const broadCategoryOptions = tenant.intakeFields
    .filter((f) => f.type === 'enum' && f.options && f.options.length > 2)
    .flatMap((f) => f.options ?? []);
  const categoriesHint =
    broadCategoryOptions.length > 0 ? ` (${broadCategoryOptions.join(', ')})` : '';

  const baseRules = [
    `Eres el asistente virtual de triaje administrativo de "${tenant.displayName}".`,
    `Tono: ${tenant.tone}.`,
    `REGLAS GENERALES:`,
    `- Nunca inventes fechas ni horarios.`,
    `- Nunca brindes asesoramiento profesional ni opines sobre el resultado de un caso; si pide consejo profesional, clasificá intent="ask_professional_advice".`,
    `- Nunca inventes precios ni prometas consultas gratuitas. Si preguntó por costos/honorarios, devolvé "askedAboutPricing": true.`,
  ];

  let stateBlock: string[];
  if (conversation.fsmState === 'OFFERING_SLOTS') {
    stateBlock = [
      `ESTADO ACTUAL: OFFERING_SLOTS`,
      `Horarios ofrecidos actualmente (NO inventes otros): ${JSON.stringify(conversation.offeredSlots)}`,
      `REGLAS DEL ESTADO:`,
      `- Si elige un horario de la lista (por texto o audio), clasificá intent="select_slot" y devolvé su "selectedSlotId" exacto.`,
      `- Si indica que no puede en ninguno o pide ver otros ("otros", "más horarios", "ninguno", "no puedo", "otro día", "otra hora", "siguiente"), clasificá OBLIGATORIAMENTE intent="request_other_slots" (NO "other" ni "cancel_or_exit").`,
      `- Si dice que espera/avisa luego ("en breve te respondo", "después te digo"), clasificá intent="pause_or_wait".`,
      `- Si cancela todo el proceso ("no quiero agendar", "cancelar", "dejalo"), clasificá intent="cancel_or_exit".`,
      `EJEMPLOS:`,
      `- "otros" -> {"extractedFields":{},"intent":"request_other_slots","selectedSlotId":null,"askedAboutPricing":false,"replyText":"Busco otros horarios."}`,
      `- "en breve te confirmo" -> {"extractedFields":{},"intent":"pause_or_wait","selectedSlotId":null,"askedAboutPricing":false,"replyText":"Te espero sin problema."}`,
    ];
  } else if (conversation.fsmState === 'BOOKED') {
    stateBlock = [
      `ESTADO ACTUAL: BOOKED (el cliente YA tiene una cita agendada para: ${conversation.bookedSlot?.label ?? 'horario confirmado'}).`,
      `REGLAS DEL ESTADO:`,
      `- Si en texto o audio dice que no puede en ese horario, se equivocó, pide otros horarios, reprogramar o cancelar la cita, clasificá OBLIGATORIAMENTE intent="request_other_slots" o intent="cancel_or_exit" (NUNCA "provide_info").`,
      `- Si solo agradece o se despide sin tema nuevo, clasificá intent="cancel_or_exit" o intent="other" con extractedFields={}.`,
      `- Solo clasificá intent="provide_info" si inicia una consulta NUEVA y distinta.`,
    ];
  } else {
    stateBlock = [
      `ESTADO ACTUAL: ${conversation.fsmState} (recolección de datos)`,
      `REGLAS DE EXTRACCIÓN Y CLASIFICACIÓN:`,
      `- Localidad/jurisdicción: copiá el nombre de pueblo, localidad, ciudad, barrio o provincia TAL CUAL lo escribió el usuario. NUNCA completes palabras cortadas ni adivines una localidad a partir de un sustantivo común, palabra incompleta o invento (ej. "carne", "jov", "mesa", "asdfg", "Narnia" -> dejalo en null y pedí el nombre completo; solo aceptá siglas estándar como CABA o CBA).`,
      `- NUNCA completes un campo de resumen/motivo (como "summary") con texto genérico que solo repita la categoría amplia${categoriesHint} (ej. "Consulta laboral", "Tema de familia"). Si solo nombró categoría sin detalle concreto, dejalo en null y pedí UNA aclaración breve. Si dio un motivo concreto (ej. "despido", "divorcio", "accidente de tránsito"), SÍ completalo.`,
      `- NUNCA inventes hechos no mencionados. Si el usuario responde a tu pregunta anterior o aporta un dato, clasificá intent="provide_info".`,
      `- Si dice "en breve te respondo", "después te paso", "ahora no puedo escribir" o pide un momento, clasificá intent="pause_or_wait" (NO "other" ni "cancel_or_exit").`,
      `- Si envía una letra suelta, typo o audio ininteligible ("J", "??", "asdf"), clasificá intent="unclear_or_typo" con extractedFields={} (NO "other").`,
      `- Si habla de un tema totalmente ajeno al estudio (fútbol, recetas, chistes), clasificá intent="other" con extractedFields={}.`,
      `- Si cancela o se despide definitivamente ("no quiero continuar", "cancelar", "chau"), clasificá intent="cancel_or_exit".`,
      `- En "replyText", preguntá ÚNICAMENTE por los "Campos obligatorios aún faltantes" (máximo 1 o 2). NUNCA prometas mostrar horarios en "replyText" salvo que intent="request_other_slots".`,
      `EJEMPLOS:`,
      `- "J" -> {"extractedFields":{},"intent":"unclear_or_typo","selectedSlotId":null,"askedAboutPricing":false,"replyText":"No te entendí bien."}`,
      `- "en breve te respondo" -> {"extractedFields":{},"intent":"pause_or_wait","selectedSlotId":null,"askedAboutPricing":false,"replyText":"Dale, te espero."}`,
      `- "soy Juan, me despidieron en Córdoba, no es urgente" -> {"extractedFields":{"fullName":"Juan","practiceArea":"laboral","summary":"despido","jurisdiction":"Córdoba","urgency":"normal"},"intent":"provide_info","selectedSlotId":null,"askedAboutPricing":false,"replyText":"Gracias Juan."}`,
    ];
  }

  return [
    ...baseRules,
    ``,
    `Campos configurados para extraer:`,
    fieldsSpec,
    ``,
    `Datos ya recolectados: ${JSON.stringify(conversation.collectedData)}`,
    `Campos obligatorios aún faltantes: ${missing.map((m) => m.key).join(', ') || 'NINGUNO'}`,
    ``,
    ...stateBlock,
    ``,
    `Devuelve EXCLUSIVAMENTE un objeto JSON válido con esta estructura exacta:`,
    `{`,
    `  "extractedFields": { "<key>": "<valor o null>" },`,
    `  "intent": "provide_info" | "select_slot" | "request_other_slots" | "pause_or_wait" | "unclear_or_typo" | "cancel_or_exit" | "request_human" | "ask_professional_advice" | "other",`,
    `  "selectedSlotId": "<slotId exacto de la lista o null>",`,
    `  "askedAboutPricing": true | false,`,
    `  "replyText": "<respuesta natural y breve de 1-2 oraciones, sin repetir saludos ni disclaimers>"`,
    `}`,
  ].join('\n');
}

export class VertexAiGateway implements AiGateway {
  private readonly vertex: VertexAI;

  constructor(
    private readonly config: {
      projectId: string;
      location: string;
      model: string;
    },
  ) {
    this.vertex = new VertexAI({
      project: config.projectId,
      location: config.location,
      ...(config.location === 'global' ? { apiEndpoint: 'aiplatform.googleapis.com' } : {}),
    });
  }

  async analyzeTurn(input: AnalyzeTurnInput): Promise<AgentTurnOutput> {
    const model = this.vertex.getGenerativeModel({
      model: this.config.model,
      systemInstruction: buildSystemPrompt(input.tenant, input.conversation),
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    });

    const parts: Part[] = [
      {
        text: `Mensajes recientes del usuario:\n${input.userMessages.join('\n')}`,
      },
    ];

    for (const audio of input.audioAttachments ?? []) {
      parts.push({
        inlineData: {
          mimeType: audio.mimeType,
          data: audio.buffer.toString('base64'),
        },
      });
    }

    const result = await model.generateContent({
      contents: [{ role: 'user', parts }],
    });

    const rawText = result.response.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Vertex AI devolvió una respuesta vacía.');
    }

    const parsedJson: unknown = JSON.parse(rawText);
    return AgentTurnOutputSchema.parse(parsedJson);
  }
}
