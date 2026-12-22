import { z } from "zod";

const MAX_LISTS = 10;
const MAX_TASKS = 100;
const PAGE_SIZE = 100;
const MAX_PAGES = 2;
const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1_000;
const REQUEST_TIMEOUT_MS = 30_000;
const ListPageSchema = z.object({ items: z.array(z.object({ id: z.string().min(1) })).optional(), nextPageToken: z.string().min(1).optional() });
const TaskPageSchema = z.object({ items: z.array(z.object({ id: z.string().min(1), status: z.string().optional(), completed: z.string().optional() })).optional(), nextPageToken: z.string().min(1).optional() });

export interface CompletedGoogleTask { taskListId: string; taskId: string; completedAt: string }
export class GoogleTasksProviderError extends Error {
  constructor(readonly code: string, message: string, readonly reauthRequired = false, options?: ErrorOptions) { super(message, options); this.name = "GoogleTasksProviderError"; }
}

export class GoogleTasksProvider {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async listRecentlyCompleted(accessToken: string, now = Date.now()): Promise<CompletedGoogleTask[]> {
    const lists: string[] = [];
    let listPageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES && lists.length < MAX_LISTS; page += 1) {
      const query = new URLSearchParams({ maxResults: String(MAX_LISTS) });
      if (listPageToken !== undefined) query.set("pageToken", listPageToken);
      const parsed = ListPageSchema.parse(await this.request(`https://tasks.googleapis.com/tasks/v1/users/@me/lists?${query}`, accessToken));
      lists.push(...(parsed.items ?? []).map(({ id }) => id));
      listPageToken = parsed.nextPageToken;
      if (listPageToken === undefined) break;
    }
    const completed: CompletedGoogleTask[] = [];
    const since = new Date(now - LOOKBACK_MS).toISOString();
    for (const listId of lists.slice(0, MAX_LISTS)) {
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_PAGES && completed.length < MAX_TASKS; page += 1) {
        const query = new URLSearchParams({ completedMin: since, maxResults: String(PAGE_SIZE), showCompleted: "true", showHidden: "true", showDeleted: "false" });
        if (pageToken !== undefined) query.set("pageToken", pageToken);
        const parsed = TaskPageSchema.parse(await this.request(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks?${query}`, accessToken));
        for (const task of parsed.items ?? []) if (task.status === "completed" && task.completed !== undefined) completed.push({ taskListId: listId, taskId: task.id, completedAt: task.completed });
        pageToken = parsed.nextPageToken;
        if (pageToken === undefined || completed.length >= MAX_TASKS) break;
      }
      if (completed.length >= MAX_TASKS) break;
    }
    return completed.slice(0, MAX_TASKS);
  }

  private async request(url: string, accessToken: string): Promise<unknown> {
    let response: Response;
    try { response = await this.fetcher(url, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }); }
    catch (error: unknown) { throw new GoogleTasksProviderError("tasks.network_failed", "Google Tasks is temporarily unavailable.", false, { cause: error }); }
    if (!response.ok) {
      const unauthorized = response.status === 401;
      const forbidden = response.status === 403;
      throw new GoogleTasksProviderError(
        unauthorized ? "tasks.authorization_expired" : forbidden ? "tasks.permission_denied" : "tasks.request_failed",
        unauthorized ? "Google authorization expired. Reconnect the account." : forbidden ? "Google Tasks access was denied. Reconnect and grant Tasks read access." : "Tasks sync failed.",
        unauthorized || forbidden,
      );
    }
    try { return await response.json(); }
    catch (error: unknown) { throw new GoogleTasksProviderError("tasks.response_invalid", "Google Tasks returned an invalid response.", false, { cause: error }); }
  }
}
