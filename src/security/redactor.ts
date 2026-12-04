const MIN_REGISTERED_SECRET_LEN = 4;

const POSTGRES_CREDENTIAL_URI_REGEX =
  /\bpostgres(?:ql)?:\/\/[^:\s/@"']+:[^@\s/"']+@[^\s"'`<>]*/gi;

const BEARER_TOKEN_REGEX = /(\bBearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;

const KEY_VALUE_SECRET_REGEX =
  /(\b(?:pgpassword|password|passwd|secret|api_key|token)\s*[:=]\s*)(['"]?)([^\s&;,"']+)\2/gi;

export class SecretRedactor {
  private readonly secrets = new Set<string>();

  public registerSecret(secret: string | undefined): void {
    if (!secret || secret.length < MIN_REGISTERED_SECRET_LEN) {
      return;
    }
    this.secrets.add(secret);
    const encoded = encodeURIComponent(secret);
    if (encoded.length >= MIN_REGISTERED_SECRET_LEN) {
      this.secrets.add(encoded);
    }
  }

  public registerConnectionUri(uri: string | undefined): void {
    if (!uri) {
      return;
    }
    this.registerSecret(uri);
    try {
      const parsed = new URL(uri);
      if (parsed.password) {
        this.registerSecret(parsed.password);
        this.registerSecret(decodeURIComponent(parsed.password));
      }
    } catch {
      // Non-URL input already registered verbatim if non-empty.
    }
  }

  public redact(input: string): string {
    if (!input) {
      return input;
    }

    let output = input;

    const orderedSecrets = Array.from(this.secrets).sort((a, b) => b.length - a.length);
    for (const secret of orderedSecrets) {
      if (output.includes(secret)) {
        output = output.split(secret).join("[REDACTED]");
      }
    }

    output = output.replace(POSTGRES_CREDENTIAL_URI_REGEX, "[REDACTED_POSTGRES_URL]");
    output = output.replace(BEARER_TOKEN_REGEX, "$1[REDACTED]");
    output = output.replace(KEY_VALUE_SECRET_REGEX, "$1$2[REDACTED]$2");

    return output;
  }
}
