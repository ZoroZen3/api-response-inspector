import type { ErrorCode, RequestErrorInfo } from '../shared/models';

export class RequestError extends Error {
  readonly code: ErrorCode;
  readonly hint?: string;
  readonly detail?: string;
  elapsedMs?: number;

  constructor(code: ErrorCode, message: string, options: { hint?: string; detail?: string; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = 'RequestError';
    this.code = code;
    this.hint = options.hint;
    this.detail = options.detail;
  }

  toInfo(): RequestErrorInfo {
    return {
      code: this.code,
      message: this.message,
      ...(this.detail ? { detail: this.detail } : {}),
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.elapsedMs !== undefined ? { elapsedMs: this.elapsedMs } : {}),
    };
  }
}

const TLS_ERROR_MESSAGES: Record<string, { message: string; hint: string }> = {
  DEPTH_ZERO_SELF_SIGNED_CERT: {
    message: 'The server presented a self-signed certificate.',
    hint: 'Add the certificate to "apiInspector.tls.extraCaCertificates", or turn off TLS verification for this request only (Settings tab) if you trust the server.',
  },
  SELF_SIGNED_CERT_IN_CHAIN: {
    message: 'The certificate chain contains a self-signed certificate that is not trusted.',
    hint: 'If this is a corporate or development CA, add its PEM file to "apiInspector.tls.extraCaCertificates".',
  },
  CERT_HAS_EXPIRED: {
    message: 'The server certificate has expired.',
    hint: 'Ask the server owner to renew the certificate. Check your system clock as well.',
  },
  CERT_NOT_YET_VALID: {
    message: 'The server certificate is not valid yet.',
    hint: 'Check your system clock.',
  },
  ERR_TLS_CERT_ALTNAME_INVALID: {
    message: 'The certificate does not match the host name.',
    hint: 'Make sure the URL uses the host name the certificate was issued for.',
  },
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: {
    message: 'The certificate could not be verified (incomplete chain).',
    hint: 'The server may not send its intermediate certificates. Add the issuing CA to "apiInspector.tls.extraCaCertificates".',
  },
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: {
    message: 'The certificate issuer is not trusted.',
    hint: 'Add the issuing CA to "apiInspector.tls.extraCaCertificates".',
  },
  UNABLE_TO_GET_ISSUER_CERT: {
    message: 'The certificate issuer could not be found.',
    hint: 'Add the issuing CA to "apiInspector.tls.extraCaCertificates".',
  },
  CERT_REVOKED: {
    message: 'The server certificate has been revoked.',
    hint: 'Do not trust this server.',
  },
};

interface NodeLikeError {
  code?: string;
  message?: string;
  syscall?: string;
  hostname?: string;
  reason?: string;
}

/** Maps a Node.js network error to a user-facing RequestError. */
export function mapNodeError(err: unknown, host: string): RequestError {
  if (err instanceof RequestError) return err;
  const e = (err ?? {}) as NodeLikeError;
  const code = e.code ?? '';
  const raw = e.message ?? String(err);

  const tls = TLS_ERROR_MESSAGES[code];
  if (tls) {
    return new RequestError('TLS_ERROR', tls.message, { hint: tls.hint, detail: `${code}: ${raw}`, cause: err });
  }
  if (code.startsWith('ERR_TLS') || code.startsWith('ERR_SSL') || /certificate|ssl|tls/i.test(code)) {
    return new RequestError('TLS_ERROR', 'The TLS handshake failed.', {
      detail: `${code}: ${raw}`,
      hint: 'Check that the server supports HTTPS on this port and uses a valid certificate.',
      cause: err,
    });
  }
  switch (code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
    case 'EAI_FAIL':
      return new RequestError('DNS_FAILURE', `Could not resolve host "${host}".`, {
        detail: `${code}: ${raw}`,
        hint: 'Check the host name, your network connection and any proxy settings.',
        cause: err,
      });
    case 'ECONNREFUSED':
      return new RequestError('CONNECTION_REFUSED', `Connection refused by ${host}.`, {
        detail: raw,
        hint: 'Is the server running and listening on this port?',
        cause: err,
      });
    case 'ECONNRESET':
    case 'EPIPE':
      return new RequestError('CONNECTION_RESET', 'The connection was closed by the server.', {
        detail: raw,
        hint: 'The server may have crashed or rejected the request. If the URL uses http://, check whether the server expects https://, or the reverse.',
        cause: err,
      });
    case 'ETIMEDOUT':
    case 'ESOCKETTIMEDOUT':
      return new RequestError('TIMEOUT', 'The network connection timed out.', { detail: raw, cause: err });
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
    case 'ENETDOWN':
      return new RequestError('NETWORK_ERROR', `Host ${host} is unreachable.`, {
        detail: raw,
        hint: 'Check your network connection.',
        cause: err,
      });
    case 'ERR_INVALID_CHAR':
      return new RequestError('INVALID_REQUEST', 'A header value contains characters that are not allowed (for example a line break).', {
        detail: raw,
        cause: err,
      });
    case 'ERR_INVALID_HTTP_TOKEN':
      return new RequestError('INVALID_REQUEST', 'A header name contains characters that are not allowed.', { detail: raw, cause: err });
    case 'ERR_UNESCAPED_CHARACTERS':
      return new RequestError('INVALID_URL', 'The URL path contains characters that must be percent-encoded.', {
        detail: raw,
        cause: err,
      });
  }
  // zlib (Z_*) and brotli (ERR__*, *BROTLI*) decoder errors.
  if (code.startsWith('Z_') || code.startsWith('ERR__') || code.includes('BROTLI')) {
    return new RequestError('BODY_ERROR', 'The response body could not be decompressed.', { detail: `${code}: ${raw}`, cause: err });
  }
  if (code.startsWith('HPE_')) {
    return new RequestError('MALFORMED_RESPONSE', 'The server sent a malformed HTTP response.', {
      detail: `${code}: ${e.reason ?? raw}`,
      hint: 'The response violates the HTTP specification (for example, invalid header names or line endings). Strict parsing is kept on for security.',
      cause: err,
    });
  }
  return new RequestError('NETWORK_ERROR', raw || 'The request failed.', { detail: code || undefined, cause: err });
}
