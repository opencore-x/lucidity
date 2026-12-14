import { uuidv7 } from 'uuidv7';
import { VisibleReceiptTracker, type HumanConversationSummary, type MessageWithAuthor, type MessagingSafetyState } from '@lucidity/shared';
import type { DesktopBridge } from './protocol';
import type { ChatRequests } from './chatService';
import { errorText } from './errorText';

export type ChatDraft = { text: string; reply?: MessageWithAuthor };
type SavedDraft = ChatDraft & { joinedVersion?: number };
export type Outgoing = { id: string; conversationId: string; content: string; replyToId?: string; error?: string; sending: boolean; joinedVersion?: number };
export type ThreadState = { messages: MessageWithAuthor[]; loaded: boolean; loading: boolean; error?: string; more: boolean;
  receipts: ChatRequests['chatReceipts']['output']; safety?: MessagingSafetyState; typingUntil: number };
export type ChatState = { conversations?: HumanConversationSummary[]; error?: string; me?: ChatRequests['chatMe']['output'];
  threads: Record<string, ThreadState>; drafts: Record<string, SavedDraft>; outgoing: Outgoing[]; storageError?: string };
const emptyThread = (): ThreadState => ({ messages: [], loaded: false, loading: false, more: true, receipts: [], typingUntil: 0 });
function matchesMembership(conversation: HumanConversationSummary | undefined, joinedVersion?: number) {
  return !!conversation && (conversation.kind === 'group' ? conversation.joinedVersion === joinedVersion : joinedVersion === undefined);
}
export function mergeMessages(old: MessageWithAuthor[], incoming: MessageWithAuthor[]) {
  return [...new Map([...old, ...incoming].map(message => [message.id, message])).values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** One instance per signed-in account; late responses cannot update a disposed instance. */
export class ChatStateStore {
  private state: ChatState = { threads: {}, drafts: {}, outgoing: [] };
  private restored?: Pick<ChatState, 'drafts' | 'outgoing'>;
  private listeners = new Set<() => void>();
  private disposed = false;
  private listRequest?: Promise<void>;
  private listAgain = false;
  private requests = new Set<string>();
  private refreshAgain = new Set<string>();
  private typingAt = new Map<string, number>();
  private seen = new Map<string, VisibleReceiptTracker>();
  private unsubscribe?: () => void;
  private timer?: ReturnType<typeof setInterval>;
  constructor(readonly accountId: string, private bridge: DesktopBridge, private storage?: Pick<Storage, 'getItem' | 'setItem'>) {
    try {
      const saved = JSON.parse(storage?.getItem(`chat-drafts:${accountId}`) ?? '{}');
      const drafts: Record<string, SavedDraft> = {};
      for (const [id, draft] of Object.entries(saved.drafts ?? {})) {
        if (draft && typeof draft === 'object' && 'text' in draft && typeof draft.text === 'string') drafts[id] = draft as SavedDraft;
      }
      // Older group retries have no membership version and cannot be safely restored.
      this.restored = { drafts, outgoing: (Array.isArray(saved.outgoing) ? saved.outgoing : [])
        .filter((row: (Outgoing & { group?: boolean }) | null) => row && !row.group &&
          typeof row.id === 'string' && typeof row.conversationId === 'string' && typeof row.content === 'string')
        .map((row: Outgoing) => ({ ...row, sending: false, error: 'Delivery was not confirmed. Retry checks the same message.' })) };
    } catch { /* An unreadable saved draft never prevents opening Chat. */ }
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(patch: Partial<ChatState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener());
  }
  private thread(id: string, patch: Partial<ThreadState>) {
    this.update({ threads: { ...this.state.threads, [id]: { ...(this.state.threads[id] ?? emptyThread()), ...patch } } });
  }
  private persist() {
    if (this.disposed || this.restored) return;
    try { this.storage?.setItem(`chat-drafts:${this.accountId}`, JSON.stringify({ drafts: this.state.drafts, outgoing: this.state.outgoing })); }
    catch { this.update({ storageError: 'Drafts are kept in this window, but could not be saved for restart.' }); }
  }
  start() {
    this.disposed = false;
    this.unsubscribe = this.bridge.subscribe(event => {
      if (event.type === 'connection') {
        if (event.connection.auth !== 'signed-in' || event.connection.account?.id !== this.accountId) { this.dispose(); this.state = { threads: {}, drafts: {}, outgoing: [] }; this.listeners.forEach(fn => fn()); return; }
        if (event.connection.connected) { void this.refresh(); for (const id of Object.keys(this.state.threads)) void this.load(id); }
      }
      if (event.type !== 'chat' || event.accountId !== this.accountId) return;
      const chat = event.event, current = this.state.threads[chat.conversationId];
      if (chat.type === 'group_changed') {
        void this.refresh().then(() => {
          if (current && this.state.conversations?.some(row => row.id === chat.conversationId)) void this.load(chat.conversationId);
        });
      } else if (chat.type === 'typing') {
        if (current && chat.userId !== this.state.me?.id && current.safety?.canMessage) this.thread(chat.conversationId, { typingUntil: Date.now() + 5000 });
      } else {
        // Re-fetch through membership/visibility checks instead of trusting a stale socket's content.
        if (current) { this.thread(chat.conversationId, { typingUntil: 0 }); void this.load(chat.conversationId); }
        void this.refresh();
      }
    });
    void this.refresh();
    this.timer = setInterval(() => {
      void this.refresh();
      for (const id of Object.keys(this.state.threads)) void this.load(id);
    }, 10_000);
  }
  dispose() { this.disposed = true; this.unsubscribe?.(); clearInterval(this.timer); }
  refresh = (): Promise<void> => {
    if (this.disposed) return Promise.resolve();
    if (this.listRequest) { this.listAgain = true; return this.listRequest; }
    this.listRequest = Promise.all([this.bridge.request('chatList', undefined), this.bridge.request('chatMe', undefined)])
      .then(([conversations, me]) => {
        if (this.disposed || this.listAgain) return;
        const current = new Map(conversations.map(row => [row.id, row]));
        const threads = { ...this.state.threads };
        for (const existing of this.state.conversations ?? []) {
          if (existing.kind === 'group' && !matchesMembership(current.get(existing.id), existing.joinedVersion)) {
            delete threads[existing.id];
            this.seen.delete(existing.id);
          }
        }
        const saved = this.restored ?? this.state;
        const drafts = Object.fromEntries(Object.entries(saved.drafts)
          .filter(([id, draft]) => matchesMembership(current.get(id), draft.joinedVersion)));
        const outgoing = saved.outgoing.filter(row => matchesMembership(current.get(row.conversationId), row.joinedVersion));
        const persist = !!this.restored || Object.keys(drafts).length !== Object.keys(saved.drafts).length || outgoing.length !== saved.outgoing.length;
        this.restored = undefined;
        this.update({ conversations, me, threads, drafts, outgoing, error: undefined });
        if (persist) this.persist();
      })
      .catch(cause => this.update({ error: errorText(cause) }))
      .finally(() => { this.listRequest = undefined; if (this.listAgain) { this.listAgain = false; return this.refresh(); } });
    return this.listRequest;
  };
  forgetGroup(id: string) {
    const threads = { ...this.state.threads }, drafts = { ...this.state.drafts };
    delete threads[id]; delete drafts[id];
    this.seen.delete(id);
    this.update({ threads, drafts, conversations: this.state.conversations?.filter(row => row.id !== id),
      outgoing: this.state.outgoing.filter(row => row.conversationId !== id) });
    this.persist();
  }

  async load(id: string, before?: string) {
    if (this.disposed) return;
    if (this.requests.has(id)) { if (!before) this.refreshAgain.add(id); return; }
    this.requests.add(id); this.thread(id, { loading: true });
    let conversation = this.conversation(id);
    try {
      if (!conversation) { await this.refresh(); conversation = this.conversation(id); }
      if (this.disposed) return;
      if (!conversation) throw Error('This conversation is no longer available. Refresh your conversations.');
      const safety = conversation.kind === 'group' ? { blockedByMe: false, canMessage: conversation.canMessage }
        : await this.bridge.request('chatSafety', { id: conversation.otherUser.id });
      if (this.disposed) return;
      if (conversation.kind !== 'group' && !safety.canMessage) { this.thread(id, { safety, messages: [], receipts: [], loaded: true, error: undefined, typingUntil: 0 }); return; }
      const [messages, receipts] = await Promise.all([this.bridge.request('chatMessages', { id, before }), this.bridge.request('chatReceipts', { id })]);
      if (conversation.kind === 'group') {
        await this.listRequest;
        if (!matchesMembership(this.conversation(id), conversation.joinedVersion)) return;
      }
      const current = this.state.threads[id];
      this.thread(id, { safety, messages: mergeMessages(current?.messages ?? [], messages), receipts, loaded: true,
        ...(!current?.loaded || before ? { more: messages.length >= 50 } : {}), error: undefined });
      const saved = new Set(messages.map(message => message.id));
      this.update({ outgoing: this.state.outgoing.filter(row => !saved.has(row.id)) }); this.persist();
    } catch (cause) {
      if (conversation?.kind !== 'group' || matchesMembership(this.conversation(id), conversation.joinedVersion))
        this.thread(id, { error: errorText(cause), safety: undefined });
    }
    finally {
      this.requests.delete(id);
      if (this.state.threads[id]) this.thread(id, { loading: false });
      if (this.refreshAgain.delete(id)) void this.load(id);
    }
  }
  private conversation(id: string) { return this.state.conversations?.find(row => row.id === id); }
  draft(id: string, draft: ChatDraft, joinedVersion?: number) {
    if (!matchesMembership(this.conversation(id), joinedVersion)) return;
    this.update({ drafts: { ...this.state.drafts, [id]: { ...draft, joinedVersion } } }); this.persist();
  }
  typing(id: string) {
    if (Date.now() - (this.typingAt.get(id) ?? 0) < 3000) return;
    this.typingAt.set(id, Date.now()); void this.bridge.request('chatTyping', { id }).catch(() => {});
  }
  async send(id: string, joinedVersion?: number) {
    const draft = this.state.drafts[id];
    if (!draft?.text.trim() || draft.joinedVersion !== joinedVersion ||
      !matchesMembership(this.conversation(id), joinedVersion) || !this.state.threads[id]?.safety?.canMessage) return;
    const outgoing: Outgoing = { id: uuidv7(), conversationId: id, content: draft.text.trim(), replyToId: draft.reply?.id, sending: false, joinedVersion };
    this.update({ outgoing: [...this.state.outgoing, outgoing], drafts: { ...this.state.drafts, [id]: { text: '', joinedVersion } } }); this.persist();
    await this.retry(outgoing.id);
  }
  async retry(id: string) {
    const candidate = (this.restored ?? this.state).outgoing.find(item => item.id === id);
    if (!candidate || candidate.sending || this.disposed) return;
    if (this.restored || candidate.joinedVersion !== undefined) {
      await this.refresh();
      const error = this.state.error;
      if (error) {
        this.update({ outgoing: this.state.outgoing.map(item => item.id === id ? { ...item, error } : item) });
        this.persist();
        return;
      }
    }
    const row = this.state.outgoing.find(item => item.id === id);
    if (!row || row.sending || this.disposed) return;
    this.update({ outgoing: this.state.outgoing.map(item => item.id === id ? { ...item, sending: true, error: undefined } : item) }); this.persist();
    try {
      const me = this.state.me ?? await this.bridge.request('chatMe', undefined);
      if (this.disposed) return;
      const message = await this.bridge.request('chatSend', { id: row.id, conversationId: row.conversationId, content: row.content,
        replyToId: row.replyToId, joinedVersion: row.joinedVersion, invocationTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (row.joinedVersion !== undefined) {
        await this.listRequest;
        if (!this.state.outgoing.some(item => item.id === id)) return;
      }
      this.thread(row.conversationId, { messages: mergeMessages(this.state.threads[row.conversationId]?.messages ?? [], [{ ...message,
        authorName: me.name, authorHandle: me.handle, authorAvatarUrl: me.avatarUrl }]) });
      this.update({ outgoing: this.state.outgoing.filter(item => item.id !== id) }); void this.refresh();
    } catch (cause) {
      this.update({ outgoing: this.state.outgoing.map(item => item.id === id ? { ...item, sending: false, error: errorText(cause) } : item) });
      if (row.joinedVersion !== undefined) void this.refresh();
    }
    this.persist();
  }
  async read(id: string, visible: readonly string[]) {
    if (this.disposed) return;
    let tracker = this.seen.get(id);
    if (!tracker) { tracker = new VisibleReceiptTracker(); this.seen.set(id, tracker); }
    await tracker.report(visible, async messageIds => {
      await this.bridge.request('chatRead', { id, messageIds });
      await this.refresh();
    });
  }
  async reference(id: string, messageId: string, joinedVersion?: number) {
    if (this.disposed || !matchesMembership(this.conversation(id), joinedVersion)) throw Error('This message is no longer available.');
    const [message] = await this.bridge.request('chatMessages', { id, at: messageId });
    if (joinedVersion !== undefined) await this.listRequest;
    if (!message || this.disposed || !matchesMembership(this.conversation(id), joinedVersion)) throw Error('This message is no longer available.');
    return message;
  }
}
