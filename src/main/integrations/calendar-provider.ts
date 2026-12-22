import { z } from "zod";

const MAX_EVENTS = 100;
const PAGE_SIZE = 100;
const MAX_PAGES = 2;
const REQUEST_TIMEOUT_MS = 30_000;
const EventPageSchema = z.object({
  items: z.array(z.object({
    id: z.string().min(1),
    status: z.string().optional(),
    start: z.object({ date: z.string().optional(), dateTime: z.string().optional() }).optional(),
  })).optional(),
  nextPageToken: z.string().min(1).optional(),
});

export interface UpcomingCalendarEvent {
  eventId: string;
  startsAt: string;
}

export class CalendarProviderError extends Error {
  constructor(readonly code: string, message: string, readonly reauthRequired = false, options?: ErrorOptions) {
    super(message, options);
    this.name = "CalendarProviderError";
  }
}

export class CalendarProvider {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async listUpcoming(accessToken: string, now = Date.now()): Promise<UpcomingCalendarEvent[]> {
    const end = now + 7 * 24 * 60 * 60 * 1_000;
    const events: UpcomingCalendarEvent[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES && events.length < MAX_EVENTS; page += 1) {
      const query = new URLSearchParams({ maxResults: String(PAGE_SIZE), orderBy: "startTime", singleEvents: "true", timeMin: new Date(now).toISOString(), timeMax: new Date(end).toISOString() });
      if (pageToken !== undefined) query.set("pageToken", pageToken);
      const payload = await this.request(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${query}`, accessToken);
      const parsed = EventPageSchema.parse(payload);
      for (const item of parsed.items ?? []) {
        const startsAt = item.start?.dateTime ?? item.start?.date;
        if (item.status !== "cancelled" && startsAt !== undefined) events.push({ eventId: item.id, startsAt });
        if (events.length >= MAX_EVENTS) break;
      }
      pageToken = parsed.nextPageToken;
      if (pageToken === undefined) break;
    }
    return events.slice(0, MAX_EVENTS);
  }

  private async request(url: string, accessToken: string): Promise<unknown> {
    let response: Response;
    try { response = await this.fetcher(url, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }); }
    catch (error: unknown) { throw new CalendarProviderError("calendar.network_failed", "Google Calendar is temporarily unavailable.", false, { cause: error }); }
    if (!response.ok) {
      const unauthorized = response.status === 401;
      const forbidden = response.status === 403;
      throw new CalendarProviderError(
        unauthorized ? "calendar.authorization_expired" : forbidden ? "calendar.permission_denied" : "calendar.request_failed",
        unauthorized ? "Google authorization expired. Reconnect the account." : forbidden ? "Google Calendar access was denied. Reconnect and grant Calendar read access." : "Calendar sync failed.",
        unauthorized || forbidden,
      );
    }
    try { return await response.json(); }
    catch (error: unknown) { throw new CalendarProviderError("calendar.response_invalid", "Google Calendar returned an invalid response.", false, { cause: error }); }
  }
}
