/** Base class for gateway errors mapped to fixed, safe HTTP status codes. */
export class WiseGatewayError extends Error {
  constructor(message: string, readonly status: number, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** Client sent a malformed request (400). */
export class WiseBadRequestError extends WiseGatewayError {
  constructor(message = 'Invalid request') {
    super(message, 400);
  }
}

/** Client request body exceeded the gateway limit (413). */
export class WisePayloadTooLargeError extends WiseGatewayError {
  constructor(message = 'Request body exceeds 10 MiB') {
    super(message, 413);
  }
}

/** A local gateway dependency (config, auth store, credential store) is unavailable (503). */
export class WiseServiceUnavailableError extends WiseGatewayError {
  constructor(message = 'Wise gateway service unavailable', options?: { cause?: unknown }) {
    super(message, 503, options);
  }
}

/** A route's provider credential is unavailable; never forward unauthenticated (503). */
export class WiseCredentialUnavailableError extends WiseServiceUnavailableError {
  constructor(message = 'Wise provider credential unavailable') {
    super(message);
  }
}

/** A resolved upstream URL violates the route's configured egress policy (403). */
export class WiseEgressDeniedError extends WiseGatewayError {
  constructor(message = 'Wise route egress denied') {
    super(message, 403);
  }
}

/** Converts a typed gateway error into a response that cannot leak secrets. */
export function wiseGatewayErrorResponse(error: WiseGatewayError): Response {
  return Response.json({ error: { message: error.message } }, { status: error.status });
}
