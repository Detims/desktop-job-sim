import { describe, expect, it } from "vitest";

import { parseGoogleClientConfig } from "./google-config.js";

describe("Google client configuration", () => {
  it("reads an exact client ID key without accepting comments or empty values", () => {
    expect(parseGoogleClientConfig(
      '# local only\nDESKTOP_PET_GOOGLE_CLIENT_ID="desktop-id"\nDESKTOP_PET_GOOGLE_CLIENT_SECRET="desktop-secret"\n',
    )).toEqual({ clientId: "desktop-id", clientSecret: "desktop-secret" });
    expect(parseGoogleClientConfig("DESKTOP_PET_GOOGLE_CLIENT_ID=\n")).toBeNull();
    expect(parseGoogleClientConfig("OTHER=value\n")).toBeNull();
  });

  it("does not pair a new environment ID with a different client's file secret", () => {
    expect(parseGoogleClientConfig(
      "DESKTOP_PET_GOOGLE_CLIENT_ID=file-id\nDESKTOP_PET_GOOGLE_CLIENT_SECRET=file-secret",
      { DESKTOP_PET_GOOGLE_CLIENT_ID: "env-id" },
    )).toEqual({ clientId: "env-id" });
  });
});
