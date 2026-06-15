import { calendar, type calendar_v3 } from "@googleapis/calendar";
import type { OAuth2Client } from "google-auth-library";

export interface EventListParams {
  calendarId?: string;
  timeMin?: string;
  timeMax?: string;
  q?: string;
  maxResults?: number;
}

export interface CreateEventInput {
  calendarId?: string;
  summary: string;
  start: string;
  end: string;
  timeZone?: string;
  description?: string;
  location?: string;
  attendees?: string[];
  sendUpdates?: "all" | "externalOnly" | "none";
}

export interface UpdateEventInput {
  calendarId?: string;
  eventId: string;
  summary?: string;
  start?: string;
  end?: string;
  timeZone?: string;
  description?: string;
  location?: string;
  sendUpdates?: "all" | "externalOnly" | "none";
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** All-day (YYYY-MM-DD) → { date }, otherwise a timed { dateTime, timeZone }. */
function toEventDateTime(value: string, timeZone: string): calendar_v3.Schema$EventDateTime {
  if (DATE_ONLY.test(value)) return { date: value };
  return { dateTime: value, timeZone };
}

function mapEvent(e: calendar_v3.Schema$Event) {
  return {
    id: e.id,
    status: e.status,
    summary: e.summary,
    description: e.description,
    location: e.location,
    start: e.start,
    end: e.end,
    htmlLink: e.htmlLink,
    hangoutLink: e.hangoutLink,
    organizer: e.organizer,
    attendees: e.attendees?.map((a) => ({
      email: a.email,
      responseStatus: a.responseStatus,
      optional: a.optional,
      organizer: a.organizer,
    })),
    recurringEventId: e.recurringEventId,
  };
}

export class CalendarClient {
  private readonly cal: calendar_v3.Calendar;

  constructor(
    auth: OAuth2Client,
    private readonly defaultCalendarId: string,
    private readonly defaultTimeZone: string,
  ) {
    this.cal = calendar({ version: "v3", auth });
  }

  private cid(calendarId?: string): string {
    return calendarId ?? this.defaultCalendarId;
  }

  async listCalendars() {
    const res = await this.cal.calendarList.list({ maxResults: 250 });
    return (res.data.items ?? []).map((c) => ({
      id: c.id,
      summary: c.summary,
      description: c.description,
      primary: c.primary ?? false,
      accessRole: c.accessRole,
      timeZone: c.timeZone,
    }));
  }

  async listEvents(params: EventListParams) {
    const res = await this.cal.events.list({
      calendarId: this.cid(params.calendarId),
      timeMin: params.timeMin,
      timeMax: params.timeMax,
      q: params.q,
      maxResults: params.maxResults ?? 25,
      singleEvents: true,
      orderBy: "startTime",
    });
    return {
      calendarId: this.cid(params.calendarId),
      timeZone: res.data.timeZone,
      events: (res.data.items ?? []).map(mapEvent),
    };
  }

  async getEvent(eventId: string, calendarId?: string) {
    const res = await this.cal.events.get({ calendarId: this.cid(calendarId), eventId });
    return mapEvent(res.data);
  }

  async getFreeBusy(timeMin: string, timeMax: string, calendarIds?: string[]) {
    const ids = calendarIds?.length ? calendarIds : [this.defaultCalendarId];
    const res = await this.cal.freebusy.query({
      requestBody: { timeMin, timeMax, items: ids.map((id) => ({ id })) },
    });
    return { timeMin, timeMax, calendars: res.data.calendars };
  }

  async createEvent(input: CreateEventInput) {
    const tz = input.timeZone ?? this.defaultTimeZone;
    const res = await this.cal.events.insert({
      calendarId: this.cid(input.calendarId),
      sendUpdates: input.sendUpdates ?? "none",
      requestBody: {
        summary: input.summary,
        description: input.description,
        location: input.location,
        start: toEventDateTime(input.start, tz),
        end: toEventDateTime(input.end, tz),
        attendees: input.attendees?.map((email) => ({ email })),
      },
    });
    return mapEvent(res.data);
  }

  async updateEvent(input: UpdateEventInput) {
    const tz = input.timeZone ?? this.defaultTimeZone;
    const body: calendar_v3.Schema$Event = {};
    if (input.summary !== undefined) body.summary = input.summary;
    if (input.description !== undefined) body.description = input.description;
    if (input.location !== undefined) body.location = input.location;
    if (input.start !== undefined) body.start = toEventDateTime(input.start, tz);
    if (input.end !== undefined) body.end = toEventDateTime(input.end, tz);
    const res = await this.cal.events.patch({
      calendarId: this.cid(input.calendarId),
      eventId: input.eventId,
      sendUpdates: input.sendUpdates ?? "none",
      requestBody: body,
    });
    return mapEvent(res.data);
  }

  async deleteEvent(
    eventId: string,
    calendarId?: string,
    sendUpdates: "all" | "externalOnly" | "none" = "none",
  ) {
    await this.cal.events.delete({ calendarId: this.cid(calendarId), eventId, sendUpdates });
    return { status: "deleted", eventId, calendarId: this.cid(calendarId) };
  }
}
