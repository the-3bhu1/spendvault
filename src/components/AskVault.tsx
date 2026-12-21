import { useState, useRef, useEffect, type ReactNode } from 'react';
import { Sparkles, X, Plus, ArrowUp, Settings as SettingsIcon, History, Trash2, ArrowLeft, Flag } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { useFinance } from '../FinanceContext';
import { hasGeminiKey } from '../services/GeminiConfig';
import { askVault, type ChatMessage } from '../services/AskVaultService';
import {
  getSessions, upsertSession, deleteSession, newSessionId, type ChatSession,
} from '../services/ChatHistoryService';
import { askVaultReportHref, errorMessage } from '../utils';
import { recheckProposal, findLikelyDuplicate, type EntryProposal } from '../services/askVaultProposals';
import { addDebtWithEntry, addEntryToDebt } from '../services/debtEntries';
import AskVaultProposalCard from './AskVaultProposalCard';
import { LogTransactionForm } from './LogTransactionForm';
import type { Transaction } from '../types';

const SUGGESTIONS = [
  'How much did I spend this month?',
  'What are my credit card dues?',
  'How do billing cycles work?',
  'How do I add a transaction?',
];

interface Msg extends ChatMessage {
  error?: boolean;
  reported?: boolean;
}

// Inline: split on **bold** spans (the model's only inline marker we care about).
function renderInline(text: string, keyPrefix: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p, i) =>
    p.startsWith('**') && p.endsWith('**')
      ? <strong key={`${keyPrefix}-${i}`}>{p.slice(2, -2)}</strong>
      : <span key={`${keyPrefix}-${i}`}>{p}</span>
  );
}

// Minimal markdown renderer: bold + bullet lists + paragraphs. Avoids a dependency and the raw
// asterisks the model emits. Consecutive bullet lines are grouped into a single list.
function renderMarkdown(text: string) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let bullets: { indent: number; text: string }[] = [];

  const flush = () => {
    if (!bullets.length) return;
    const items = bullets;
    blocks.push(
      <ul key={`ul-${blocks.length}`} className="askvault-md-list">
        {items.map((b, i) => (
          <li key={i} style={{ marginLeft: b.indent ? b.indent * 14 : 0 }}>
            {renderInline(b.text, `li-${blocks.length}-${i}`)}
          </li>
        ))}
      </ul>
    );
    bullets = [];
  };

  lines.forEach((line, idx) => {
    const m = line.match(/^(\s*)[*\-•]\s+(.*)$/);
    if (m) {
      bullets.push({ indent: Math.floor(m[1].length / 2), text: m[2] });
      return;
    }
    flush();
    if (line.trim() === '') {
      blocks.push(<div key={`sp-${idx}`} style={{ height: '0.5rem' }} />);
    } else {
      blocks.push(<p key={`p-${idx}`} className="askvault-md-p">{renderInline(line, `p-${idx}`)}</p>);
    }
  });
  flush();
  return blocks;
}

interface AskVaultProps {
  isOpen?: boolean;
  onClose: () => void;
  onOpenSettings?: () => void;
  isDemo?: boolean;
}

export default function AskVault({ isOpen: _isOpen, onClose, onOpenSettings, isDemo }: AskVaultProps) {
  const { data, updateUser, addDebt, updateDebt, addTransaction, updateTransaction } = useFinance();
  const [sessions, setSessions] = useState<ChatSession[]>(() => getSessions());
  const [sessionId, setSessionId] = useState<string>(() => newSessionId());
  const [messages, setMessages] = useState<Msg[]>(() => 
    isDemo ? [
      { role: 'user' as const, text: "How much did I spend on dining out this month?" },
      { role: 'model' as const, text: "You've spent **₹4,850** across 6 dining transactions this month. That's **12% lower** than your average monthly dining budget!" },
      { role: 'user' as const, text: "Can you check my active credit card statement dues?" },
      { role: 'model' as const, text: "You have 1 active statement due: **Indigo Premium Card** with **₹799** due on the 5th." }
    ] : []
  );
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [keyReady, setKeyReady] = useState<boolean | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  // The log form opened by a proposal's "Review & log": which card it belongs to, and its prefill.
  const [proposalForm, setProposalForm] = useState<{
    msgIndex: number; proposalId: string; initialData: Partial<Transaction>; paymentSourceAccountId?: string;
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const consented = !!data.user?.aiAssistant;
  const blocked = isDemo ? false : (keyReady === false || !consented);

  useEffect(() => { hasGeminiKey().then(setKeyReady); }, []);

  // Persist the active conversation after every turn. Error bubbles aren't saved — only the real
  // exchange — and a chat with no real messages yet never creates an empty session.
  useEffect(() => {
    if (isDemo) return;
    const clean = messages.filter(m => !m.error).map(({ role, text, proposals }) => (proposals?.length ? { role, text, proposals } : { role, text }));
    if (!clean.length) return;
    setSessions(upsertSession(sessionId, clean));
  }, [messages, sessionId, isDemo]);

  // Pin the overlay to the visual viewport (the area above the keyboard) instead of
  // the layout viewport. Without this, opening the on-screen keyboard hides the input
  // behind it and the webview scrolls the whole fixed overlay up — pushing the header
  // and earlier messages off-screen. Tracking visualViewport keeps everything in view.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const apply = () => {
      if (overlayRef.current) {
        // Keep the same distance from the bottom of the chat while the area resizes, so the
        // latest messages ride up above the keyboard instead of being covered by it.
        const sc = scrollRef.current;
        const fromBottom = sc ? sc.scrollHeight - sc.scrollTop - sc.clientHeight : 0;
        overlayRef.current.style.height = `${vv.height}px`;
        overlayRef.current.style.top = `${vv.offsetTop}px`;
        if (sc && sc.clientHeight > 0) sc.scrollTop = sc.scrollHeight - sc.clientHeight - fromBottom;
      }
    };
    apply();
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
    return () => {
      vv.removeEventListener('resize', apply);
      vv.removeEventListener('scroll', apply);
    };
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, loading]);

  // A question whose answer failed: the user message right before a trailing error bubble.
  const failedQuestionIndex = () => {
    const n = messages.length;
    return n >= 2 && messages[n - 1].error && messages[n - 2].role === 'user' ? n - 2 : -1;
  };

  const send = async (rawText?: string, opts: { retry?: boolean } = {}) => {
    const text = (rawText ?? input).trim();
    if (!text || loading || blocked) return;

    // Retry (or sending the very same question again) answers the failed question in place: its
    // error bubble goes and the question isn't added a second time, so the chat reads as if it
    // never failed. Retry leaves whatever is being typed in the box alone.
    if (!opts.retry) setInput('');
    const failed = failedQuestionIndex();
    const base = failed >= 0 && (opts.retry || messages[failed].text === text) ? messages.slice(0, failed) : messages;
    const newMsgs: Msg[] = [...base, { role: 'user', text }];
    setMessages(newMsgs);
    setLoading(true);

    try {
      const resp = await askVault(
        // Error bubbles are the app's, not Ask Vault's replies: never send them as its turns.
        newMsgs.filter(m => !m.error).map(m => ({ role: m.role, text: m.text, proposals: m.proposals })),
        data,
        { allowEntries: !!data.user?.aiAssistantEntries },
      );
      setMessages([...newMsgs, { role: 'model', text: resp.text, ...(resp.proposals.length ? { proposals: resp.proposals } : {}) }]);
    } catch (err) {
      setMessages([
        ...newMsgs,
        {
          role: 'model',
          text: errorMessage(err) || 'Failed to get a response. Please check your Gemini API key under Settings → AI Features.',
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const setProposal = (msgIndex: number, id: string, next: (p: EntryProposal) => EntryProposal) =>
    setMessages(prev => prev.map((m, i) => (i === msgIndex && m.proposals
      ? { ...m, proposals: m.proposals.map(p => (p.id === id ? next(p) : p)) }
      : m)));

  // The user's tap on a card. Re-checked against the data as it is now, since accounts, bills or
  // people may have changed since the card was prepared. Debt entries are written here by the
  // Lending & Borrowing screen's own code; everything else opens the regular log form pre-filled,
  // and only its Save logs it.
  const confirmProposal = (msgIndex: number, stored: EntryProposal) => {
    const p = recheckProposal(stored, data);
    if (p.problems.length) { setProposal(msgIndex, p.id, () => p); return; }

    if (p.kind === 'debt') {
      const deps = { debts: data.debts || [], transactions: data.transactions, addDebt, updateDebt, addTransaction, updateTransaction };
      const debt = (data.debts || []).find(d => d.id === p.debtId);
      const logInLedger = !!p.accountId;
      if (debt) addEntryToDebt(deps, debt, p.amount, p.entry, p.description, p.date, p.accountId || '', logInLedger);
      else if (p.entry === 'lent' || p.entry === 'borrowed') addDebtWithEntry(deps, p.person, p.amount, p.entry, p.description, p.date, p.accountId || '', logInLedger);
      else return; // recheck already rules this out
      setProposal(msgIndex, p.id, q => ({ ...q, status: 'logged' }));
      return;
    }

    if (p.kind === 'transaction') {
      setProposalForm({
        msgIndex, proposalId: p.id,
        initialData: {
          description: p.description, amount: p.amount, category: p.category, date: p.date,
          accountId: p.accountId, type: p.flow === 'income' ? 'credit' : 'debit',
          // Same as the Bills screen's LOG: linking the bill is what rolls it on save.
          ...(p.billId ? { recurringBillId: p.billId } : {}),
        },
      });
    } else {
      // A transfer is logged on the account the money leaves, with the other side as its
      // counterpart; the form names it ("Transfer to …") and writes both legs.
      setProposalForm({
        msgIndex, proposalId: p.id,
        initialData: { amount: p.amount, date: p.date, category: 'Transfer', accountId: p.fromId, type: 'debit' },
        paymentSourceAccountId: p.toId,
      });
    }
  };

  const retry = () => {
    const failed = failedQuestionIndex();
    if (failed >= 0) send(messages[failed].text, { retry: true });
  };

  const newChat = () => {
    setMessages([]);
    setInput('');
    setSessionId(newSessionId());
    setShowHistory(false);
  };

  const loadSession = (s: ChatSession) => {
    setSessionId(s.id);
    setMessages(s.messages);
    setInput('');
    setShowHistory(false);
  };

  // Deleting from the history list keeps you in the list. Deleting the open chat still clears it
  // behind the list (newChat), but the list only closes once it's empty: its back arrow is hidden
  // with no saved chats, so staying would leave only the close button.
  const removeSession = (id: string) => {
    const remaining = deleteSession(id);
    setSessions(remaining);
    if (id === sessionId) newChat();
    setShowHistory(remaining.length > 0);
  };

  return (
    <div className="askvault-overlay" ref={overlayRef}>
      {/* Header */}
      <div className="askvault-header">
        <div className="flex align-center gap-3">
          <div className="askvault-badge"><Sparkles size={18} /></div>
          <div className="flex-col">
            <span className="font-bold" style={{ fontSize: '1rem' }}>Ask Vault</span>
            <span className="text-xs text-muted">Your finances & how the app works</span>
          </div>
        </div>
        <div className="flex align-center gap-4">
          {!blocked && sessions.length > 0 && (
            <button
              className="askvault-icon-btn"
              onClick={() => setShowHistory(v => !v)}
              title={showHistory ? 'Back to chat' : 'Chat history'}
            >{showHistory ? <ArrowLeft size={20} /> : <History size={20} />}</button>
          )}
          {messages.length > 0 && !showHistory && (
            <button className="askvault-icon-btn" onClick={newChat} title="New chat"><Plus size={20} /></button>
          )}
          <button className="askvault-icon-btn" onClick={onClose} title="Close"><X size={22} /></button>
        </div>
      </div>

      {/* History panel */}
      {showHistory && (
        <div className="askvault-body no-scrollbar">
          {sessions.length === 0 ? (
            <div className="text-muted text-center" style={{ marginTop: '2rem' }}>No saved chats yet.</div>
          ) : (
            <div className="flex-col gap-2">
              {sessions.map(s => (
                <div
                  key={s.id}
                  className={`askvault-history-item ${s.id === sessionId ? 'active' : ''}`}
                  onClick={() => loadSession(s)}
                >
                  <div className="flex-col" style={{ minWidth: 0, flex: 1 }}>
                    <span className="askvault-history-title">{s.title}</span>
                    <span className="text-xs text-muted">{formatDistanceToNow(s.updatedAt, { addSuffix: true })}</span>
                  </div>
                  <button
                    className="askvault-history-del"
                    onClick={e => { e.stopPropagation(); removeSession(s.id); }}
                    title="Delete chat"
                  ><Trash2 size={16} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Body */}
      <div className="askvault-body no-scrollbar" ref={scrollRef} style={showHistory ? { display: 'none' } : undefined}>
        {!isDemo && keyReady === false && (
          <div className="card flex-col gap-3" style={{ padding: '1.25rem' }}>
            <span className="font-bold">Set up Ask Vault</span>
            <span className="text-xs text-muted">
              Ask Vault uses your Gemini API key to answer questions. Add it under Settings → AI Features.
              Your financial summary and relevant transactions are sent to Google's Gemini API to answer.
            </span>
            <button className="btn btn-primary flex align-center justify-center gap-2" onClick={onOpenSettings}>
              <SettingsIcon size={16} /> <span>Open Settings</span>
            </button>
          </div>
        )}

        {!isDemo && keyReady === true && !consented && (
          <div className="card flex-col gap-3" style={{ padding: '1.25rem' }}>
            <span className="font-bold">Enable Ask Vault</span>
            <span className="text-xs text-muted">
              To answer your questions, Ask Vault sends a <b>summary of your accounts and transactions</b> and
              the question itself to Google's Gemini API. Card and account numbers, CVVs, MPINs and your PIN are never sent.
              This is off by default — turn it on to continue.
            </span>
            <button
              className="btn btn-primary"
              onClick={() => data.user && updateUser({ ...data.user, aiAssistant: true })}
            >Enable & continue</button>
          </div>
        )}

        {!blocked && messages.length === 0 && !isDemo && (
          <div className="flex-col gap-4" style={{ marginTop: '2rem' }}>
            <div className="flex-col align-center gap-2 text-center" style={{ marginBottom: '0.5rem' }}>
              <div className="askvault-badge" style={{ width: 56, height: 56 }}><Sparkles size={28} /></div>
              <span className="font-bold" style={{ fontSize: '1.1rem' }}>Ask me about your money</span>
              <span className="text-xs text-muted" style={{ maxWidth: 280 }}>
                I can read a summary of your accounts and transactions, and explain how SpendVault works.
              </span>
            </div>
            <div className="flex-col gap-2">
              {SUGGESTIONS.map(s => (
                <button key={s} className="askvault-suggestion" onClick={() => send(s)}>{s}</button>
              ))}
            </div>
          </div>
        )}

        {!blocked && (
          <div className="tour-askvault-chat flex-col gap-3">
            {messages.map((m, i) => (
              <div key={i} className={`askvault-row ${m.role === 'user' ? 'user' : 'model'}`}>
                <div className={`askvault-bubble ${m.role} ${m.error ? 'error' : ''}`}>
                  {m.role === 'model' && !m.error ? renderMarkdown(m.text) : m.text}
                  {m.proposals?.map(p => (
                    <AskVaultProposalCard
                      key={p.id}
                      proposal={p}
                      onConfirm={() => confirmProposal(i, p)}
                      onCancel={() => setProposal(i, p.id, q => ({ ...q, status: 'cancelled' }))}
                      duplicate={p.status === 'pending' ? findLikelyDuplicate(p, data) : null}
                    />
                  ))}
                  {m.error && i === messages.length - 1 && (
                    <button className="askvault-retry" onClick={retry}>Retry</button>
                  )}
                  {m.role === 'model' && !m.error && (
                    <a
                      className="askvault-report"
                      href={askVaultReportHref([...messages.slice(0, i)].reverse().find(p => p.role === 'user')?.text || '', m.text)}
                      onClick={() => setMessages(prev => prev.map((p, j) => (j === i ? { ...p, reported: true } : p)))}
                    >
                      <Flag size={11} /> {m.reported ? 'Reported — thanks' : 'Report'}
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {loading && (
          <div className="askvault-row model">
            <div className="askvault-bubble model askvault-typing">
              <span></span><span></span><span></span>
            </div>
          </div>
        )}
      </div>

      {/* The regular log form, for a proposal's "Review & log". Its Save is what logs the entry. */}
      {proposalForm && (
        <LogTransactionForm
          initialData={proposalForm.initialData}
          initialPaymentSourceAccountId={proposalForm.paymentSourceAccountId}
          onSuccess={() => setProposal(proposalForm.msgIndex, proposalForm.proposalId, q => ({ ...q, status: 'logged' }))}
          onClose={() => setProposalForm(null)}
        />
      )}

      {/* Footer */}
      {!blocked && !showHistory && (
        <div className="askvault-footer">
          <textarea
            ref={inputRef}
            className="askvault-input no-scrollbar"
            value={input}
            rows={1}
            placeholder="Ask about your money…"
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); }
            }}
          />
          <button
            className="askvault-send"
            disabled={!input.trim() || loading}
            onClick={() => send(input)}
            title="Send"
          >
            <ArrowUp size={20} />
          </button>
        </div>
      )}
    </div>
  );
}
