import { RequestError } from './errors';

export interface UrlCheck {
  url: URL;
  warnings: string[];
}

/**
 * Validates a fully substituted request URL. Only http and https are
 * allowed. If no scheme is given, http:// is assumed for localhost/IP
 * addresses and https:// for everything else.
 */
export function validateUrl(input: string): UrlCheck {
  const warnings: string[] = [];
  let text = input.trim();
  if (text === '') {
    throw new RequestError('INVALID_URL', 'Enter a URL.');
  }
  if (/\s/.test(text)) {
    throw new RequestError('INVALID_URL', 'The URL contains whitespace.', {
      hint: 'Remove spaces or encode them as %20.',
    });
  }
  if (/\{\{[^}]*\}\}/.test(text)) {
    throw new RequestError('VARIABLE_ERROR', 'The URL still contains unresolved variables.', {
      detail: text,
      hint: 'Define the variables in the active environment, or select a different environment.',
    });
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const host = text.split(/[/:?#]/)[0] ?? '';
    const local = /^(localhost|127\.|\[::1\]|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host);
    text = `${local ? 'http' : 'https'}://${text}`;
    warnings.push(`No scheme given; using ${local ? 'http' : 'https'}://.`);
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new RequestError('INVALID_URL', `"${input}" is not a valid URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new RequestError('UNSUPPORTED_PROTOCOL', `Protocol "${url.protocol}" is not supported.`, {
      hint: 'Only http:// and https:// URLs can be requested.',
    });
  }
  if (url.hostname === '') {
    throw new RequestError('INVALID_URL', 'The URL has no host.');
  }
  if (url.username || url.password) {
    warnings.push('The URL contains credentials. Use the Auth tab instead so they are kept in secure storage.');
  }
  return { url, warnings };
}

export function sameOrigin(a: URL, b: URL): boolean {
  return a.protocol === b.protocol && a.hostname === b.hostname && effectivePort(a) === effectivePort(b);
}

function effectivePort(u: URL): string {
  if (u.port) return u.port;
  return u.protocol === 'https:' ? '443' : '80';
}
