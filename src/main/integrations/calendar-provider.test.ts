import { describe, expect, it, vi } from "vitest";
import { CalendarProvider } from "./calendar-provider.js";

describe("CalendarProvider", () => {
  it("lists only bounded upcoming primary-calendar event identifiers and times", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ items: [
      { id: "e1", start: { dateTime: "2026-12-22T10:00:00Z" } },
      { id: "e2", status: "cancelled", start: { date: "2026-12-23" } },
    ] }), { status: 200 }));
    const now = Date.parse("2026-12-21T00:00:00Z");
    await expect(new CalendarProvider(fetcher).listUpcoming("token", now)).resolves.toEqual([
      { eventId: "e1", startsAt: "2026-12-22T10:00:00Z" },
    ]);
    const url = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(url.pathname).toContain("calendars/primary/events");
    expect(url.searchParams.get("timeMin")).toBe(new Date(now).toISOString());
    expect(Date.parse(url.searchParams.get("timeMax")!) - now).toBe(7 * 24 * 60 * 60 * 1_000);
  });

  it("caps pagination and reports malformed and unauthorized responses", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ items: [], nextPageToken: "next" }), { status: 200 }));
    await new CalendarProvider(fetcher).listUpcoming("token", 1_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const malformed = new CalendarProvider(vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ items: [{ start: {} }] }), { status: 200 })));
    await expect(malformed.listUpcoming("token")).rejects.toThrow();
    const denied = new CalendarProvider(vi.fn<typeof fetch>().mockResolvedValue(new Response("private", { status: 401 })));
    await expect(denied.listUpcoming("expired")).rejects.toEqual(expect.objectContaining({ code: "calendar.authorization_expired", reauthRequired: true }));
    const forbidden = new CalendarProvider(vi.fn<typeof fetch>().mockResolvedValue(new Response("private", { status: 403 })));
    await expect(forbidden.listUpcoming("limited")).rejects.toEqual(expect.objectContaining({ code: "calendar.permission_denied", message: "Google Calendar access was denied. Reconnect and grant Calendar read access.", reauthRequired: true }));
  });
});
