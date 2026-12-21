import { describe, expect, it, vi } from "vitest";
import { GoogleTasksProvider } from "./google-tasks-provider.js";

describe("GoogleTasksProvider", () => {
  it("returns recent completed task IDs without task text", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ id: "list-1" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [
        { id: "task-1", status: "completed", completed: "2026-12-20T10:00:00Z", title: "private title" },
        { id: "task-2", status: "needsAction", title: "private title" },
      ] }), { status: 200 }));
    const now = Date.parse("2026-12-21T00:00:00Z");
    await expect(new GoogleTasksProvider(fetcher).listRecentlyCompleted("token", now)).resolves.toEqual([
      { taskListId: "list-1", taskId: "task-1", completedAt: "2026-12-20T10:00:00Z" },
    ]);
    const url = new URL(String(fetcher.mock.calls[1]?.[0]));
    expect(url.searchParams.get("showCompleted")).toBe("true");
    expect(url.searchParams.get("showHidden")).toBe("true");
    expect(url.searchParams.get("completedMin")).toBe(new Date(now - 7 * 24 * 60 * 60 * 1_000).toISOString());
  });

  it("caps list/task pagination and reports malformed and unauthorized responses", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ id: "l1" }], nextPageToken: "next" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ id: "l2" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [], nextPageToken: "next" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [], nextPageToken: "next" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [] }), { status: 200 }));
    await new GoogleTasksProvider(fetcher).listRecentlyCompleted("token", 1_000);
    expect(fetcher).toHaveBeenCalledTimes(6);
    const malformed = new GoogleTasksProvider(vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ items: [{ id: 3 }] }), { status: 200 })));
    await expect(malformed.listRecentlyCompleted("token")).rejects.toThrow();
    const denied = new GoogleTasksProvider(vi.fn<typeof fetch>().mockResolvedValue(new Response("private", { status: 401 })));
    await expect(denied.listRecentlyCompleted("expired")).rejects.toEqual(expect.objectContaining({ code: "tasks.authorization_expired", reauthRequired: true }));
    const forbidden = new GoogleTasksProvider(vi.fn<typeof fetch>().mockResolvedValue(new Response("private", { status: 403 })));
    await expect(forbidden.listRecentlyCompleted("limited")).rejects.toEqual(expect.objectContaining({ code: "tasks.permission_denied", message: "Google Tasks access was denied. Reconnect and grant Tasks read access.", reauthRequired: true }));
  });
});
