import crypto from 'node:crypto';
import type { InteractiveButton } from '../domain/fsm.js';

export interface InboundWhatsAppEvent {
  phoneNumberId: string;
  messageId: string;
  fromE164: string;
  type: 'TEXT' | 'AUDIO' | 'INTERACTIVE';
  text: string;
  mediaId?: string;
  buttonReplyId?: string;
  timestampIso: string;
}

export interface WhatsAppGateway {
  sendText(phoneNumberId: string, toE164: string, body: string): Promise<{ messageId: string }>;
  sendInteractiveButtons(
    phoneNumberId: string,
    toE164: string,
    body: string,
    buttons: InteractiveButton[],
  ): Promise<{ messageId: string }>;
  downloadMedia(mediaId: string): Promise<{ buffer: Buffer; mimeType: string }>;
}

/**
 * Valida la firma X-Hub-Signature-256 de Meta usando comparación en tiempo constante.
 */
export function verifyMetaSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const receivedHex = signatureHeader.slice('sha256='.length);
  const expectedHex = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');

  const receivedBuf = Buffer.from(receivedHex, 'utf8');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  if (receivedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

interface RawMetaPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: { phone_number_id?: string };
        messages?: Array<{
          id?: string;
          from?: string;
          timestamp?: string;
          type?: string;
          text?: { body?: string };
          audio?: { id?: string };
          interactive?: {
            type?: string;
            button_reply?: { id?: string; title?: string };
          };
        }>;
      };
    }>;
  }>;
}

/**
 * Extrae eventos entrantes relevantes (texto, audio, clic en botón interactivo)
 * desde el payload del webhook de Meta Cloud API.
 */
export function extractInboundWhatsAppEvents(payload: unknown): InboundWhatsAppEvent[] {
  const data = payload as RawMetaPayload;
  const events: InboundWhatsAppEvent[] = [];

  for (const entry of data?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const phoneNumberId = change.value?.metadata?.phone_number_id;
      if (!phoneNumberId) continue;

      for (const msg of change.value?.messages ?? []) {
        if (!msg.id || !msg.from) continue;
        const fromE164 = msg.from.startsWith('+') ? msg.from : `+${msg.from}`;
        const timestampIso = msg.timestamp
          ? new Date(Number(msg.timestamp) * 1000).toISOString()
          : new Date().toISOString();

        if (msg.type === 'text' && msg.text?.body) {
          events.push({
            phoneNumberId,
            messageId: msg.id,
            fromE164,
            type: 'TEXT',
            text: msg.text.body,
            timestampIso,
          });
        } else if (msg.type === 'audio' && msg.audio?.id) {
          events.push({
            phoneNumberId,
            messageId: msg.id,
            fromE164,
            type: 'AUDIO',
            text: `[AUDIO:${msg.audio.id}]`,
            mediaId: msg.audio.id,
            timestampIso,
          });
        } else if (msg.type === 'interactive' && msg.interactive?.button_reply?.id) {
          events.push({
            phoneNumberId,
            messageId: msg.id,
            fromE164,
            type: 'INTERACTIVE',
            text: msg.interactive.button_reply.title ?? msg.interactive.button_reply.id,
            buttonReplyId: msg.interactive.button_reply.id,
            timestampIso,
          });
        }
      }
    }
  }

  return events;
}

export class MetaWhatsAppGateway implements WhatsAppGateway {
  constructor(
    private readonly accessToken: string,
    private readonly graphVersion = 'v21.0',
  ) {}

  private async postMessage(phoneNumberId: string, payload: Record<string, unknown>): Promise<string> {
    const url = `https://graph.facebook.com/${this.graphVersion}/${phoneNumberId}/messages`;

    const sendReq = (bodyPayload: Record<string, unknown>) =>
      fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          ...bodyPayload,
        }),
      });

    let res = await sendReq(payload);

    // Workaround estándar Argentina: WhatsApp entrega "549..." en webhooks,
    // pero cuentas de prueba en Meta suelen registrar el número sin el "9" ("54...").
    if (!res.ok) {
      const errBody = await res.text();
      const to = typeof payload.to === 'string' ? payload.to : '';
      if (res.status === 400 && errBody.includes('131030') && /^549\d{10}$/.test(to)) {
        res = await sendReq({ ...payload, to: `54${to.slice(3)}` });
        if (!res.ok) {
          const retryErr = await res.text();
          throw new Error(`Meta WhatsApp API error (${res.status}): ${retryErr}`);
        }
      } else {
        throw new Error(`Meta WhatsApp API error (${res.status}): ${errBody}`);
      }
    }

    const json = (await res.json()) as { messages?: Array<{ id?: string }> };
    return json.messages?.[0]?.id ?? `out_${Date.now()}`;
  }

  async sendText(phoneNumberId: string, toE164: string, body: string): Promise<{ messageId: string }> {
    const id = await this.postMessage(phoneNumberId, {
      to: toE164.replace(/^\+/, ''),
      type: 'text',
      text: { body },
    });
    return { messageId: id };
  }

  async sendInteractiveButtons(
    phoneNumberId: string,
    toE164: string,
    body: string,
    buttons: InteractiveButton[],
  ): Promise<{ messageId: string }> {
    const id = await this.postMessage(phoneNumberId, {
      to: toE164.replace(/^\+/, ''),
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body },
        action: {
          buttons: buttons.slice(0, 3).map((b) => ({
            type: 'reply',
            reply: { id: b.id, title: b.title.slice(0, 20) },
          })),
        },
      },
    });
    return { messageId: id };
  }

  async downloadMedia(mediaId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const metaRes = await fetch(`https://graph.facebook.com/${this.graphVersion}/${mediaId}`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    if (!metaRes.ok) {
      throw new Error(`Meta Media lookup failed (${metaRes.status})`);
    }
    const metaJson = (await metaRes.json()) as { url: string; mime_type?: string };
    const binRes = await fetch(metaJson.url, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    if (!binRes.ok) {
      throw new Error(`Meta Media download failed (${binRes.status})`);
    }
    const arrayBuf = await binRes.arrayBuffer();
    return {
      buffer: Buffer.from(arrayBuf),
      mimeType: metaJson.mime_type ?? 'audio/ogg',
    };
  }
}

export class InMemoryWhatsAppGateway implements WhatsAppGateway {
  public readonly sent: Array<{
    phoneNumberId: string;
    toE164: string;
    body: string;
    buttons?: InteractiveButton[];
  }> = [];

  async sendText(phoneNumberId: string, toE164: string, body: string): Promise<{ messageId: string }> {
    this.sent.push({ phoneNumberId, toE164, body });
    return { messageId: `mock_out_${this.sent.length}` };
  }

  async sendInteractiveButtons(
    phoneNumberId: string,
    toE164: string,
    body: string,
    buttons: InteractiveButton[],
  ): Promise<{ messageId: string }> {
    this.sent.push({ phoneNumberId, toE164, body, buttons });
    return { messageId: `mock_out_${this.sent.length}` };
  }

  async downloadMedia(_mediaId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    return { buffer: Buffer.from('mock-audio'), mimeType: 'audio/ogg' };
  }
}
