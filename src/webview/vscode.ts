// Bridge to the VS Code webview API: messaging and persisted state.

import { useEffect, useRef } from 'react';
import type { InitialPayload } from '../shared/messages';

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let api: VsCodeApi | undefined;

function getApi(): VsCodeApi {
  if (!api) {
    if (typeof acquireVsCodeApi === 'function') {
      api = acquireVsCodeApi();
    } else {
      // Outside VS Code (tests, previews): keep state in memory, drop messages.
      let state: unknown;
      api = {
        postMessage: () => undefined,
        getState: () => state,
        setState: (s) => {
          state = s;
        },
      };
    }
  }
  return api;
}

export function post<T extends { type: string }>(message: T): void {
  getApi().postMessage(message);
}

export function getPersistedState<T>(): T | undefined {
  return getApi().getState() as T | undefined;
}

export function setPersistedState(state: unknown): void {
  getApi().setState(state);
}

/** Subscribes to messages from the extension host for the lifetime of the component. */
export function useHostMessages<T extends { type: string }>(handler: (message: T) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      const data = event.data as unknown;
      if (data && typeof data === 'object' && typeof (data as { type?: unknown }).type === 'string') ref.current(data as T);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, []);
}

export function readInitialPayload(): InitialPayload {
  const el = document.getElementById('initial-data');
  if (!el?.textContent) return { view: 'request' };
  try {
    return JSON.parse(el.textContent) as InitialPayload;
  } catch {
    return { view: 'request' };
  }
}
