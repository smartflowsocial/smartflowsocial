/**
 * Error Logging Service
 *
 * Centralized error logging with different log levels and structured output
 */

import { env } from "./env.server";
import { recordErrorForAggregation } from "./error-aggregation.server";
import { classifyError } from "./error-classification.server";
import { recordErrorMetric } from "./error-metrics.server";
import type { AppError } from "./errors";
import { sanitizeError, sanitizeObject } from "./secrets-sanitizer.server";
import { captureException } from "./sentry.server";
export type LogLevel = "error" | "warn" | "info" | "debug";

export interface LogContext {
  userId?: string;
  requestId?: string;
  correlationId?: string; // For request tracking
  path?: string;
  method?: string;
  userAgent?: string;
  ip?: string;
  includeStack?: boolean;
  [key: string]: unknown;
}

/**
 * Structured error log entry
 */
interface ErrorLogEntry {
  timestamp: string;
  level: LogLevel;
  error: {
    name: string;
    message: string;
    code: string;
    statusCode: number;
    isOperational: boolean;
    stack?: string;
    context?: Record<string, unknown>;
  };
  request?: {
    method?: string;
    path?: string;
    userAgent?: string;
    ip?: string;
  };
  user?: {
    id?: string;
  };
  environment: string;
}

/**
 * Log an error with structured output
 * Automatically sanitizes sensitive data (NWC strings, secrets, etc.)
 */
export function logError(
  error: AppError | Error,
  context: LogContext = {}
): void {
  const logEntry: ErrorLogEntry = {
    timestamp: new Date().toISOString(),
    level: "error",
    error: {
      name: error.name,
      message: error.message,
      code: isAppError(error) ? error.code : "UNKNOWN_ERROR",
      statusCode: isAppError(error) ? error.statusCode : 500,
      isOperational: isAppError(error) ? error.isOperational : false,
      ...(context.includeStack && error.stack && { stack: error.stack }),
      ...(isAppError(error) && error.context && { context: error.context }),
      ...(context.correlationId && { correlationId: context.correlationId }),
    },
    ...(context.method && {
      request: {
        method: context.method,
        path: context.path,
        userAgent: context.userAgent,
        ip: context.ip,
        ...(context.correlationId && { correlationId: context.correlationId }),
      },
    }),
    ...(context.userId && {
      user: {
        id: context.userId,
      },
    }),

    environment: env.NODE_ENV ?? "development",
    ...(context.correlationId && { correlationId: context.correlationId }),
  };

  // Sanitize log entry to prevent secrets from appearing in logs
  const sanitizedError = sanitizeError(error);
  const sanitizedLogEntry = sanitizeObject({
    ...logEntry,
    error: {
      ...logEntry.error,
      message: sanitizedError.message,
      stack: sanitizedError.stack,
    },
  });

  // In production, you might want to send to an external service
  // For now, we'll use structured console logging
  if (env.NODE_ENV === "production") {
    // In production, log as JSON for log aggregation services
    console.error(
      JSON.stringify({
        timestamp: logEntry.timestamp,
        level: logEntry.level,
        environment: logEntry.environment,
        code: logEntry.error.code,
        statusCode: logEntry.error.statusCode,
        method: logEntry.request?.method,
        correlationId: context.correlationId,
      })
    );
  } else {
    // In development, use more readable format
    console.error("\n❌ Error:", {
      message: sanitizedError.message,
      code: logEntry.error.code,
      statusCode: logEntry.error.statusCode,
      path: logEntry.request?.path,
      method: logEntry.request?.method,
      userId: logEntry.user?.id,
      correlationId: context.correlationId,
      ...(context.includeStack &&
        sanitizedError.stack && { stack: sanitizedError.stack }),
    });
  }

  // Classify error for enhanced handling
  const classification = classifyError(error);

  // Record error in metrics
  if (isAppError(error)) {
    recordErrorMetric(error);
  }

  // Record for aggregation
  recordErrorForAggregation(error);

  // Send to Sentry if configured
  captureException(sanitizedError, {
    tags: {
      code: isAppError(error) ? error.code : "UNKNOWN_ERROR",
      statusCode: String(logEntry.error.statusCode),
      isOperational: String(logEntry.error.isOperational),
      category: classification.category,
      severity: classification.severity,
      retryable: String(classification.retryable),
      ...(context.correlationId && { correlationId: context.correlationId }),
    },
    extra: {
      ...sanitizedLogEntry,
      // Include sanitized context
      context: sanitizedLogEntry.request ?? sanitizedLogEntry.user ?? {},
      classification: {
        category: classification.category,
        severity: classification.severity,
        retryable: classification.retryable,
        recoveryStrategy: classification.recoveryStrategy,
      },
      ...(context.correlationId && { correlationId: context.correlationId }),
    },
    user: context.userId ? { id: context.userId } : undefined,
    level: logEntry.error.isOperational ? "warning" : "error",
  });
}

/**
 * Log a warning
 */
export function logWarning(message: string, context: LogContext = {}): void {
  const logEntry = sanitizeObject({
    timestamp: new Date().toISOString(),
    level: "warn",
    message,
    ...context,

    environment: env.NODE_ENV ?? "development",
  });

  if (env.NODE_ENV === "production") {
    console.warn(JSON.stringify(logEntry));
  } else {
    console.warn("⚠️  Warning:", logEntry.message, sanitizeObject(context));
  }
}

/**
 * Log info
 */
export function logInfo(message: string, context: LogContext = {}): void {
  const logEntry = sanitizeObject({
    timestamp: new Date().toISOString(),
    level: "info",
    message,
    ...context,

    environment: env.NODE_ENV ?? "development",
  });

  if (env.NODE_ENV === "production") {
    console.info(JSON.stringify(logEntry));
  } else {
    console.info("ℹ️  Info:", logEntry.message, sanitizeObject(context));
  }
}

/**
 * Type guard for AppError
 */
function isAppError(error: AppError | Error): error is AppError {
  return "code" in error && "statusCode" in error;
}
