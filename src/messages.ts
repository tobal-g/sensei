import type { ChatTurn, Explanation, Query } from './types';

/** One-off messages to the background worker. */
export type Request =
  | { to: 'background'; type: 'warm' }
  | { to: 'background'; type: 'lookup'; query: Query }
  | { to: 'background'; type: 'open-settings' };

/** The background worker to the page that holds the dictionaries. */
export interface EngineRequest { to: 'engine'; query: Query }

/** Haiku's answers arrive in pieces, so they use a port: "explain" or "chat". */
export type PortRequest = { query: Query } | { query: Query; question: string };
export type PortReply =
  | { type: 'explanation'; explanation: Explanation; done: boolean }
  | { type: 'chat'; text: string; done: boolean }
  | { type: 'error'; message: string; settings: boolean };

export type { ChatTurn };
