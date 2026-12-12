// Serialises a RequestBody into bytes after variable substitution.

import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { RequestBody } from '../shared/models';
import type { VariableResolver } from '../environments/variables';
import { RequestError } from './errors';

export interface BuiltBody {
  data: Buffer | null;
  contentType: string | null;
  /** Short text preview for logs/history (never includes file contents). */
  preview?: string;
  unresolved: string[];
  warnings: string[];
}

export type FileReader = (absolutePath: string) => Promise<Buffer>;

const PREVIEW_LIMIT = 4096;

const MIME_BY_EXTENSION: Record<string, string> = {
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.xml': 'application/xml',
  '.html': 'text/html',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
};

export function guessMimeType(filePath: string): string {
  return MIME_BY_EXTENSION[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

function preview(text: string): string {
  return text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT)}…` : text;
}

function escapeMultipartName(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r|\n/g, ' ');
}

export async function buildBody(body: RequestBody, resolver: VariableResolver, readFile: FileReader): Promise<BuiltBody> {
  const unresolved: string[] = [];
  const warnings: string[] = [];
  const sub = (text: string): string => {
    const r = resolver.substitute(text);
    unresolved.push(...r.unresolved);
    return r.text;
  };

  switch (body.type) {
    case 'none':
      return { data: null, contentType: null, unresolved, warnings };
    case 'json': {
      const text = sub(body.text);
      if (text.trim() !== '') {
        try {
          JSON.parse(text);
        } catch (e) {
          warnings.push(`The JSON body is not valid JSON: ${(e as Error).message}`);
        }
      }
      return { data: Buffer.from(text, 'utf8'), contentType: 'application/json', preview: preview(text), unresolved, warnings };
    }
    case 'text': {
      const text = sub(body.text);
      return { data: Buffer.from(text, 'utf8'), contentType: 'text/plain; charset=utf-8', preview: preview(text), unresolved, warnings };
    }
    case 'xml': {
      const text = sub(body.text);
      return { data: Buffer.from(text, 'utf8'), contentType: 'application/xml', preview: preview(text), unresolved, warnings };
    }
    case 'form-urlencoded': {
      const params = new URLSearchParams();
      for (const field of body.fields) {
        if (field.enabled && field.key !== '') params.append(sub(field.key), sub(field.value));
      }
      const text = params.toString();
      return {
        data: Buffer.from(text, 'utf8'),
        contentType: 'application/x-www-form-urlencoded',
        preview: preview(text),
        unresolved,
        warnings,
      };
    }
    case 'multipart': {
      const boundary = `----ApiInspectorBoundary${randomBytes(12).toString('hex')}`;
      const chunks: Buffer[] = [];
      const previewLines: string[] = [];
      for (const field of body.fields) {
        if (!field.enabled || field.key === '') continue;
        const name = escapeMultipartName(sub(field.key));
        if (field.kind === 'text') {
          const value = sub(field.value);
          let head = `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n`;
          if (field.contentType) head += `Content-Type: ${field.contentType}\r\n`;
          chunks.push(Buffer.from(`${head}\r\n`, 'utf8'), Buffer.from(value, 'utf8'), Buffer.from('\r\n', 'utf8'));
          previewLines.push(`${name}: ${value.length > 200 ? value.slice(0, 200) + '…' : value}`);
        } else {
          const filePath = sub(field.value);
          if (filePath.trim() === '') {
            throw new RequestError('INVALID_REQUEST', `No file selected for form field "${name}".`);
          }
          let data: Buffer;
          try {
            data = await readFile(filePath);
          } catch (e) {
            throw new RequestError('INVALID_REQUEST', `Could not read file for form field "${name}".`, {
              detail: (e as Error).message,
            });
          }
          const fileName = escapeMultipartName(path.basename(filePath));
          const type = field.contentType || guessMimeType(filePath);
          chunks.push(
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${fileName}"\r\nContent-Type: ${type}\r\n\r\n`,
              'utf8',
            ),
            data,
            Buffer.from('\r\n', 'utf8'),
          );
          previewLines.push(`${name}: <file ${fileName}, ${data.length} bytes>`);
        }
      }
      chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
      return {
        data: Buffer.concat(chunks),
        contentType: `multipart/form-data; boundary=${boundary}`,
        preview: previewLines.join('\n'),
        unresolved,
        warnings,
      };
    }
  }
}
