export type ErrorProvider = "tinyfish" | "gemini" | "validation";

export class FriendlyApiError extends Error {
  readonly status?: number;
  readonly provider: ErrorProvider;
  readonly userMessage: string;

  constructor(options: {
    message: string;
    userMessage: string;
    provider: ErrorProvider;
    status?: number;
  }) {
    super(options.message);
    this.name = "FriendlyApiError";
    this.userMessage = options.userMessage;
    this.provider = options.provider;
    this.status = options.status;
  }
}

export function mapHttpStatusToFriendlyError(
  status: number,
  provider: "tinyfish" | "gemini",
  rawDetail?: string
): FriendlyApiError {
  if (status === 401 || status === 403) {
    return new FriendlyApiError({
      message: `${provider} HTTP ${status}: ${rawDetail ?? "Unauthorized"}`,
      userMessage: "Your API key looks wrong",
      provider,
      status,
    });
  }
  if (status === 429) {
    return new FriendlyApiError({
      message: `${provider} HTTP 429: ${rawDetail ?? "Rate limited"}`,
      userMessage: "Too many requests, wait a minute",
      provider,
      status,
    });
  }
  if (status === 402) {
    return new FriendlyApiError({
      message: `${provider} HTTP 402: ${rawDetail ?? "Quota exceeded"}`,
      userMessage: "Daily free limit reached",
      provider,
      status,
    });
  }

  return new FriendlyApiError({
    message: `${provider} HTTP ${status}: ${rawDetail ?? "Request failed"}`,
    userMessage:
      provider === "tinyfish"
        ? "Couldn't reach TinyFish"
        : "Gemini couldn't process this request right now",
    provider,
    status,
  });
}

export function toFriendlyErrorMessage(err: unknown): string {
  if (err instanceof FriendlyApiError) {
    return err.userMessage;
  }

  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (
    lower.includes("api key") ||
    lower.includes("api_key_invalid") ||
    lower.includes("unauthorized") ||
    lower.includes("401")
  ) {
    return "Your API key looks wrong";
  }
  if (lower.includes("429") || lower.includes("rate limit") || lower.includes("resource_exhausted")) {
    return "Too many requests, wait a minute";
  }
  if (lower.includes("402") || lower.includes("insufficient_credits") || lower.includes("quota")) {
    return "Daily free limit reached";
  }
  if (
    lower.includes("fetch") ||
    lower.includes("network") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("timeout") ||
    lower.includes("aborted")
  ) {
    return "Couldn't reach TinyFish";
  }

  return "Something went wrong while finding opportunities. Please try again.";
}
