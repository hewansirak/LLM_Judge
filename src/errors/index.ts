/** Base class for every error this app raises on purpose. */
export class AppError extends Error {
  /** Machine-readable error code. */
  readonly code: string;

  constructor(message: string, code = "APP_ERROR") {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}

/** A required setting (for example an API key) is missing. */
export class ConfigurationError extends AppError {
  constructor(message: string) {
    super(message, "CONFIGURATION_ERROR");
    this.name = "ConfigurationError";
  }
}

/** User-supplied input failed validation. */
export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, "VALIDATION_ERROR");
    this.name = "ValidationError";
  }
}

/** An operation exceeded its time limit. */
export class TimeoutError extends AppError {
  constructor(message: string) {
    super(message, "TIMEOUT_ERROR");
    this.name = "TimeoutError";
  }
}

/** The judge replied, but not with a usable score. */
export class JudgeOutputError extends AppError {
  constructor(message: string) {
    super(message, "JUDGE_OUTPUT_ERROR");
    this.name = "JudgeOutputError";
  }
}

export interface ProviderErrorOptions {
  provider: string;
  status?: number;
  retryAfterMs?: number;
}

/** A provider API call failed. Messages are redacted before they get here. */
export class ProviderError extends AppError {
  readonly provider: string;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    options: ProviderErrorOptions,
    code = "PROVIDER_ERROR"
  ) {
    super(message, code);
    this.name = "ProviderError";
    this.provider = options.provider;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export class AuthenticationError extends ProviderError {
  constructor(message: string, options: ProviderErrorOptions) {
    super(message, options, "AUTHENTICATION_ERROR");
    this.name = "AuthenticationError";
  }
}

/** HTTP 429 that should clear after a short wait. */
export class RateLimitError extends ProviderError {
  constructor(message: string, options: ProviderErrorOptions) {
    super(message, options, "RATE_LIMIT_ERROR");
    this.name = "RateLimitError";
  }
}

/** HTTP 429 for a quota that will not clear within the allowed wait. */
export class QuotaExceededError extends ProviderError {
  constructor(message: string, options: ProviderErrorOptions) {
    super(message, options, "QUOTA_EXCEEDED_ERROR");
    this.name = "QuotaExceededError";
  }
}

/** The model does not exist or this key may not use it. */
export class ModelUnavailableError extends ProviderError {
  constructor(message: string, options: ProviderErrorOptions) {
    super(message, options, "MODEL_UNAVAILABLE_ERROR");
    this.name = "ModelUnavailableError";
  }
}
