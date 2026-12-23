import type { Box, ChatTurn, Explanation, Query, ScannedText } from './types';

/** One-off messages to the background worker. */
export type Request =
  | { to: 'background'; type: 'warm' }
  | { to: 'background'; type: 'lookup'; query: Query }
  /** Whether Sensei is turned off for this site. */
  | { to: 'background'; type: 'is-off' }
  | { to: 'background'; type: 'spell'; sentence: string }
  /** From a frame inside the page. The page itself does the reading. */
  | { to: 'background'; type: 'scan-event'; event: ScanEvent }
  /** From the page to its frames, so they report changes only while it matters. */
  | { to: 'background'; type: 'scan-state'; on: boolean }
  | { to: 'background'; type: 'open-settings' };

/** The key was held down, let go or tapped, reading should stop, or the page looks different now. */
export type ScanEvent = 'hold' | 'release' | 'tap' | 'stop' | 'changed' | 'moved';
/** The background worker or the popup to a page and its frames. */
export type PageRequest = { to: 'page'; type: 'scan-event'; event: ScanEvent } | { to: 'page'; type: 'scan-state'; on: boolean };

/** Reading pictures uses a port called "scan". Places are fractions of the visible page. */
export type ScanRequest = { type: 'start'; onlyIfChanged: boolean } | { type: 'point'; x: number; y: number };
export type ScanReply =
  /** The picture has been taken, so things may be drawn over the page again. */
  | { type: 'picture' }
  | { type: 'same' }
  | { type: 'off' }
  | { type: 'found'; boxes: Box[] }
  /** One of the boxes has been read. Null when there was no Japanese in it. */
  | { type: 'text'; box: number; text: ScannedText | null }
  | { type: 'done' }
  | { type: 'error'; message: string };
/** The same between the background worker and the hidden page, on a port called "scan-engine". */
export type ScanWork = { type: 'read'; picture: string } | { type: 'point'; x: number; y: number };

/** The background worker to the page that holds the dictionaries. */
export interface EngineRequest { to: 'engine'; query: Query }

/** The answers of the AI arrive in pieces, so they use a port: "explain" or "chat". */
export type PortRequest = { query: Query } | { query: Query; question: string };
export type PortReply =
  | { type: 'explanation'; explanation: Explanation; done: boolean }
  | { type: 'chat'; text: string; done: boolean }
  | { type: 'error'; message: string; fix?: Fix };

/** Where a problem can be solved: in Sensei's settings, or where ChatGPT shows how much of the plan is used. */
export type Fix = 'settings' | 'usage';
export const USAGE_PAGE = 'https://chatgpt.com/settings/usage';

export type { ChatTurn };
