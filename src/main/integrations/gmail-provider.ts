import { z } from "zod";

import type { GmailMessageReference } from "../../shared/integration-types.js";

type Fetcher = typeof fetch;
const REQUEST_TIMEOUT_MS = 30_000;

const MessageListSchema = z.object({
  messages: z.array(z.object({
    id: z.string().min(1),
  })).optional(),
  nextPageToken: z.string().min(1).optional(),
});

export class GmailProviderError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly reauthRequired = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "GmailProviderError";
  }
}

export class GmailProvider {
  constructor(private readonly fetcher: Fetcher = fetch) {}

  async listUnread(
    accessToken: string,
    since: number,
    detectedAt: number,
  ): Promise<GmailMessageReference[]> {
    const messages: GmailMessageReference[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 5 && messages.length < 500; page += 1) {
      const query = new URLSearchParams({
        fields: "messages(id),nextPageToken",
        maxResults: "100",
        q: `is:unread after:${Math.floor(since / 1_000)}`,
      });
      if (pageToken !== undefined) query.set("pageToken", pageToken);
      const payload = MessageListSchema.parse(await this.request(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?${query.toString()}`,
        accessToken,
      ));
      for (const message of payload.messages ?? []) {
        messages.push({
          detectedAt: Math.max(0, detectedAt - messages.length),
          messageId: message.id,
        });
      }
      pageToken = payload.nextPageToken;
      if (pageToken === undefined) break;
    }
    return messages.slice(0, 500);
  }

  private async request(url: string, accessToken: string): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(url, {
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error: unknown) {
      throw new GmailProviderError(
        "gmail.network_failed",
        "Gmail is temporarily unavailable.",
        false,
        { cause: error },
      );
    }
    if (!response.ok) {
      const unauthorized = response.status === 401;
      const forbidden = response.status === 403;
      throw new GmailProviderError(
        unauthorized
          ? "gmail.authorization_expired"
          : forbidden
            ? "gmail.permission_denied"
            : "gmail.request_failed",
        unauthorized
          ? "Google authorization expired. Reconnect the account."
          : forbidden
            ? "Gmail access was denied. Reconnect and grant Gmail read access."
            : "Gmail synchronization failed.",
        unauthorized || forbidden,
      );
    }
    try {
      return await response.json();
    } catch (error: unknown) {
      throw new GmailProviderError(
        "gmail.response_invalid",
        "Gmail returned an invalid response.",
        false,
        { cause: error },
      );
    }
  }
}
