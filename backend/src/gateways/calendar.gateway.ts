import { google } from 'googleapis';
import type { BusyInterval } from '../domain/slots.js';

export interface CalendarCredentials {
  refreshToken: string;
  calendarId: string;
}

export interface CreateCalendarEventInput {
  summary: string;
  description: string;
  startIso: string;
  endIso: string;
  timezone: string;
}

export interface CalendarGateway {
  getAuthUrl(state: string): string;
  exchangeCodeForRefreshToken(code: string): Promise<string>;
  getBusyIntervals(
    creds: CalendarCredentials,
    timeMinIso: string,
    timeMaxIso: string,
  ): Promise<BusyInterval[]>;
  createEvent(
    creds: CalendarCredentials,
    input: CreateCalendarEventInput,
  ): Promise<{ googleEventId: string }>;
}

const CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];

export class GoogleCalendarGateway implements CalendarGateway {
  constructor(
    private readonly oauthConfig: {
      clientId: string;
      clientSecret: string;
      redirectUri: string;
    },
  ) {}

  private createOAuthClient() {
    return new google.auth.OAuth2(
      this.oauthConfig.clientId,
      this.oauthConfig.clientSecret,
      this.oauthConfig.redirectUri,
    );
  }

  getAuthUrl(state: string): string {
    const client = this.createOAuthClient();
    return client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: CALENDAR_SCOPES,
      state,
    });
  }

  async exchangeCodeForRefreshToken(code: string): Promise<string> {
    const client = this.createOAuthClient();
    const { tokens } = await client.getToken(code);
    if (!tokens.refresh_token) {
      throw new Error('Google OAuth no devolvió refresh_token (verificar prompt=consent).');
    }
    return tokens.refresh_token;
  }

  async getBusyIntervals(
    creds: CalendarCredentials,
    timeMinIso: string,
    timeMaxIso: string,
  ): Promise<BusyInterval[]> {
    const auth = this.createOAuthClient();
    auth.setCredentials({ refresh_token: creds.refreshToken });
    const calendar = google.calendar({ version: 'v3', auth });

    const res = await calendar.freebusy.query({
      requestBody: {
        timeMin: timeMinIso,
        timeMax: timeMaxIso,
        items: [{ id: creds.calendarId }],
      },
    });

    const busy = res.data.calendars?.[creds.calendarId]?.busy ?? [];
    return busy
      .filter((b): b is { start: string; end: string } => Boolean(b.start && b.end))
      .map((b) => ({ startIso: b.start, endIso: b.end }));
  }

  async createEvent(
    creds: CalendarCredentials,
    input: CreateCalendarEventInput,
  ): Promise<{ googleEventId: string }> {
    const auth = this.createOAuthClient();
    auth.setCredentials({ refresh_token: creds.refreshToken });
    const calendar = google.calendar({ version: 'v3', auth });

    const res = await calendar.events.insert({
      calendarId: creds.calendarId,
      requestBody: {
        summary: input.summary,
        description: input.description,
        start: { dateTime: input.startIso, timeZone: input.timezone },
        end: { dateTime: input.endIso, timeZone: input.timezone },
      },
    });

    return { googleEventId: res.data.id ?? `gcal_${Date.now()}` };
  }
}

export class InMemoryCalendarGateway implements CalendarGateway {
  public busyIntervals: BusyInterval[] = [];
  public readonly createdEvents: Array<CreateCalendarEventInput & { googleEventId: string }> = [];

  getAuthUrl(state: string): string {
    return `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`;
  }

  async exchangeCodeForRefreshToken(code: string): Promise<string> {
    return `mock_refresh_${code}`;
  }

  async getBusyIntervals(
    _creds: CalendarCredentials,
    timeMinIso: string,
    timeMaxIso: string,
  ): Promise<BusyInterval[]> {
    const minMs = new Date(timeMinIso).getTime();
    const maxMs = new Date(timeMaxIso).getTime();
    return this.busyIntervals.filter((b) => {
      const s = new Date(b.startIso).getTime();
      const e = new Date(b.endIso).getTime();
      return s < maxMs && e > minMs;
    });
  }

  async createEvent(
    _creds: CalendarCredentials,
    input: CreateCalendarEventInput,
  ): Promise<{ googleEventId: string }> {
    const googleEventId = `mock_gcal_${this.createdEvents.length + 1}`;
    this.createdEvents.push({ ...input, googleEventId });
    this.busyIntervals.push({ startIso: input.startIso, endIso: input.endIso });
    return { googleEventId };
  }
}
