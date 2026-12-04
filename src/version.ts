import fs from "node:fs";

let cachedVersion: string | undefined;

export function getToolVersion(): string {
  if (cachedVersion !== undefined) {
    return cachedVersion;
  }
  try {
    const pkgUrl = new URL("../../package.json", import.meta.url);
    const parsed = JSON.parse(fs.readFileSync(pkgUrl, "utf8")) as { version?: unknown };
    cachedVersion = typeof parsed.version === "string" ? parsed.version : "0.1.0";
  } catch {
    cachedVersion = "0.1.0";
  }
  return cachedVersion;
}
