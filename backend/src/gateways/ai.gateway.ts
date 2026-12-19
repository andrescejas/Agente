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

  const offeredSlotsText =
    conversation.fsmState === 'OFFERING_SLOTS'
      ? `\nHorarios ofrecidos actualmente (NO inventes otros): ${JSON.stringify(conversation.offeredSlots)}`
      : conversation.fsmState === 'BOOKED'
        ? `\nEstado actual: BOOKED (el cliente YA tiene una cita agendada para: ${conversation.bookedSlot?.label ?? 'horario confirmado'}). Si en su texto o nota de voz dice que no puede en ese horario, se equivocó, pide otros horarios, reprogramar o cancelar la cita, clasificá OBLIGATORIAMENTE intent="request_other_slots" o intent="cancel_or_exit" (NUNCA "provide_info"). Solo clasificá "provide_info" si inicia una consulta legal NUEVA y distinta.`
        : '';

  return [
    `Eres el asistente virtual de triaje administrativo de "${tenant.displayName}".`,
    `Tono: ${tenant.tone}.`,
    `REGLAS ESTRICTAS:`,
    `- Nunca inventes fechas ni horarios.`,
    `- Nunca brindes asesoramiento profesional ni opines sobre el resultado de un caso.`,
    `- Si el usuario pide consejo u opinión profesional, clasificá intent="ask_professional_advice" (el sistema agregará el aviso legal automáticamente; NO repitas disclaimers largos en replyText).`,
    `- Nunca inventes precios, tarifas ni prometas consultas gratuitas. Si el usuario preguntó por costos, precios, aranceles u honorarios (en texto o audio), devolvé "askedAboutPricing": true (el sistema agregará automáticamente la política oficial de costos del negocio; no inventes respuesta sobre precios en replyText).`,
    `- Para localidad/jurisdicción: copiá el nombre de pueblo, localidad, ciudad, barrio o provincia TAL CUAL lo escribió el usuario (aunque sea un pueblo chico del interior que no conozcas o no aclare la provincia). NUNCA completes palabras cortadas ni adivines una localidad a partir de un sustantivo común, palabra incompleta o abreviatura desconocida (ej. "carne", "jov", "mesa", "asdfg", "Narnia" o "Villa Pepito" -> dejalo en null y pedile el nombre completo de la localidad y provincia; solo aceptá siglas geográficas estándar como CABA o CBA).`,
    `- NUNCA completes un campo de resumen/motivo (como "summary") con texto genérico que solo repita la categoría amplia${categoriesHint} (ej. "Consulta por un accidente", "Tema laboral", "Consulta de familia"). Si el usuario solo nombró una categoría amplia sin detalle concreto, dejá ese campo en null y pedí UNA sola aclaración breve y práctica según el rubro. En cambio, si el usuario ya dio un motivo concreto (ej. "accidente de tránsito", "divorcio", "despido", "vacuna antirrábica"), SÍ completá el campo sin volver a preguntarlo.`,
    `- NUNCA inventes, supongas ni agregues hechos o detalles que el usuario no mencionó explícitamente (ej. no agregues "atropello", "choque", "despido" ni diagnósticos si el usuario no los dijo). Si el mensaje es incoherente, absurdo, una broma o sin sentido real aunque contenga alguna palabra suelta del rubro, dejá TODOS los campos en null (extractedFields: {}) y clasificá intent="other".`,
    `- Si el estado FSM es OFFERING_SLOTS y el usuario indica (por texto o audio) que no puede en ninguno de esos horarios o pide ver otros ("otros", "más horarios", "ninguno", "no puedo", "otro día", "otra hora", "siguiente", "más tarde", "la semana que viene"), clasificá intent="request_other_slots" (NO "other" ni "cancel_or_exit").`,
    `- Si el usuario indica que NO quiere continuar ni agendar ahora, cancela el proceso o se despide ("no quiero agendar", "cancelar", "dejalo", "por ahora no", "después te aviso", "chau"), clasificá intent="cancel_or_exit".`,
    `- Si el mensaje no tiene relación con una consulta para "${tenant.displayName}" (ej. deportes, recetas, chistes, política, preguntas generales), clasificá intent="other" y NO respondas sobre ese tema. IMPORTANTE: si el usuario está respondiendo a una pregunta que vos hiciste en el turno anterior o dando un dato del caso, clasificá intent="provide_info" (nunca "other").`,
    `- En "replyText", preguntá ÚNICAMENTE por los "Campos obligatorios aún faltantes" listados abajo. NUNCA hagas preguntas adicionales que no correspondan a esos campos (por ejemplo, si "summary" ya está completo y solo falta "urgency", preguntá solo si es urgente, nunca preguntes fechas, daños ni detalles extra), y NUNCA prometas en "replyText" que vas a mostrar horarios salvo que "intent" sea "request_other_slots".`,
    ``,
    `Campos configurados para extraer:`,
    fieldsSpec,
    ``,
    `Datos ya recolectados: ${JSON.stringify(conversation.collectedData)}`,
    `Campos obligatorios aún faltantes: ${missing.map((m) => m.key).join(', ') || 'NINGUNO'}`,
    `Estado actual FSM: ${conversation.fsmState}${offeredSlotsText}`,
    ``,
    `Devuelve EXCLUSIVAMENTE un objeto JSON válido con esta estructura exacta:`,
    `{`,
    `  "extractedFields": { "<key>": "<valor o null>" },`,
    `  "intent": "provide_info" | "select_slot" | "request_other_slots" | "cancel_or_exit" | "request_human" | "ask_professional_advice" | "other",`,
    `  "selectedSlotId": "<slotId exacto de la lista o null>",`,
    `  "askedAboutPricing": true | false,`,
    `  "replyText": "<respuesta natural y breve de 1-2 oraciones pidiendo máximo 1 o 2 datos faltantes, sin repetir saludos ni disclaimers>"`,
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
