// Local persistence for "Ask Vault" chat sessions. Kept in its own localStorage key (NOT in
// FinanceData) so it stays out of backups/exports, but is wiped by clearAllData() for privacy
// since conversations can quote the user's finances. All access is try/catch-wrapped: a full or
// disabled localStorage degrades to an in-memory session rather than throwing.

import type { ChatMessage } from './AskVaultService';

const CHAT_HISTORY_KEY = 'spendvault_chat_history_v1';
const MAX_SESSIONS = 30;        // cap stored conversations; oldest are dropped
const TITLE_MAX = 60;

export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export function newSessionId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Most-recently-updated first.
export function getSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(CHAT_HISTORY_KEY);
    const list: ChatSession[] = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.sort((a, b) => b.updatedAt - a.updatedAt) : [];
  } catch {
    return [];
  }
}

function write(sessions: ChatSession[]): ChatSession[] {
  const trimmed = sessions.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_SESSIONS);
  try {
    localStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(trimmed));
  } catch { /* quota exceeded or storage disabled — keep going in-memory */ }
  return trimmed;
}

function clip(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t;
}

function deriveTitle(messages: ChatMessage[]): string {
  const firstUserText = (messages.find(m => m.role === 'user')?.text || '').trim();
  return clip(firstUserText || 'New chat');
}

/** Whether two transcripts say exactly the same thing. Compared turn by turn rather than by
 *  JSON.stringify: a ChatMessage is two known fields, and stringify would also answer "different"
 *  to a key order it has no business caring about. */
function sameTranscript(a: ChatMessage[], b: ChatMessage[]): boolean {
  return a.length === b.length && a.every((m, i) => m.role === b[i].role && m.text === b[i].text);
}

/** Whether the entry cards (Ask Vault proposals) on two transcripts are in the same state. */
function sameCards(a: ChatMessage[], b: ChatMessage[]): boolean {
  const key = (m: ChatMessage) => (m.proposals || []).map(p => `${p.id}:${p.status}:${p.problems.join('|')}`).join(',');
  return a.length === b.length && a.every((m, i) => key(m) === key(b[i]));
}

// Insert or update a session by id, returning the refreshed (sorted, capped) list.
//
// AN UNCHANGED TRANSCRIPT DOES NOT RESTAMP THE SESSION. Opening an old conversation replays its
// stored messages into the same state the composer writes a new turn into, so the caller's persist
// effect fires on open with nothing new said — and `updatedAt` is what the history list prints as
// "how long ago". A chat from three weeks back read "less than a minute ago" the moment you tapped
// it, which is the one question that label exists to answer. So the clock moves only when what was
// SAID changes, which makes updatedAt the time of the last real turn rather than the last visit.
//
// Returning early also leaves the list order and the stored title alone, which is the point: a
// visit is not an edit, and nothing about the session has changed to write down.
export function upsertSession(id: string, messages: ChatMessage[]): ChatSession[] {
  const now = Date.now();
  const sessions = getSessions();
  const existing = sessions.find(s => s.id === id);
  if (existing && sameTranscript(existing.messages, messages)) {
    if (sameCards(existing.messages, messages)) return sessions;
    // Only an entry card changed (logged, cancelled, re-checked). Store it, or reopening the chat
    // would offer to log it again, but don't restamp: that's not a new turn either.
    return write(sessions.map(s => (s.id === id ? { ...s, messages } : s)));
  }
  const session: ChatSession = {
    id,
    title: deriveTitle(messages),
    messages,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  return write([session, ...sessions.filter(s => s.id !== id)]);
}

export function deleteSession(id: string): ChatSession[] {
  return write(getSessions().filter(s => s.id !== id));
}

export function clearChatHistory(): void {
  try { localStorage.removeItem(CHAT_HISTORY_KEY); } catch { /* ignore */ }
}
