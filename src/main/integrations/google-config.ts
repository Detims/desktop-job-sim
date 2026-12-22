import { promises as fs } from "node:fs";
import { join } from "node:path";

const ID_KEY = "DESKTOP_PET_GOOGLE_CLIENT_ID";
const SECRET_KEY = "DESKTOP_PET_GOOGLE_CLIENT_SECRET";

interface GoogleClientConfig {
  clientId: string;
  clientSecret?: string;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function readSetting(text: string, key: string): string | undefined {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) continue;
    const equals = line.indexOf("=");
    if (equals < 1 || line.slice(0, equals).trim() !== key) continue;
    const value = unquote(line.slice(equals + 1));
    return value || undefined;
  }
  return undefined;
}

export function parseGoogleClientConfig(
  text: string,
  environment: NodeJS.ProcessEnv = {},
): GoogleClientConfig | null {
  const fileId = readSetting(text, ID_KEY);
  const clientId = environment[ID_KEY]?.trim() || fileId;
  if (clientId === undefined) return null;
  const fileSecret = clientId === fileId ? readSetting(text, SECRET_KEY) : undefined;
  const clientSecret = environment[SECRET_KEY]?.trim() || fileSecret;
  return clientSecret === undefined ? { clientId } : { clientId, clientSecret };
}

export async function loadGoogleClientConfig(
  appPath: string,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<GoogleClientConfig | null> {
  try {
    return parseGoogleClientConfig(await fs.readFile(join(appPath, ".env.local"), "utf8"), environment);
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return parseGoogleClientConfig("", environment);
    }
    throw error;
  }
}
