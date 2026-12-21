import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  MessageSquare,
  Plus,
  Send,
  X,
} from 'lucide-react';
import type { AssistantReply, DocApprovalStatus, WorkspacePayload } from '../types';

interface KnowledgeViewProps {
  workspace: WorkspacePayload;
  onAddDoc: (payload: {
    title: string;
    source: string;
    category: string;
    owner: string;
    version: string;
    approvalStatus: DocApprovalStatus;
    accessLevel: 'public' | 'internal' | 'founder_only';
    content: string;
  }) => Promise<boolean>;
  onUpdateStatus: (id: string, approvalStatus: DocApprovalStatus) => Promise<void>;
  onAskAssistant: (question: string) => Promise<AssistantReply | null>;
}

const APPROVAL_META: Record<DocApprovalStatus, { label: string; className: string }> = {
  approved: { label: 'Approved · Indexed', className: 'text-[#15803D]' },
  draft: { label: 'Draft · Not indexed', className: 'text-[#B45309]' },
  outdated: { label: 'Outdated · Excluded', className: 'text-slate-500' },
};

export function KnowledgeView({
  workspace,
  onAddDoc,
  onUpdateStatus,
  onAskAssistant,
}: KnowledgeViewProps) {
  const isFounder = workspace.currentUser.role === 'founder';
  const [tab, setTab] = useState<'docs' | 'assistant'>('docs');
  const [showAdd, setShowAdd] = useState(false);

  // Doc form
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('Internal SOP');
  const [category, setCategory] = useState('Services');
  const [owner, setOwner] = useState('BLEN Founder');
  const [version, setVersion] = useState('1.0');
  const [approvalStatus, setApprovalStatus] = useState<DocApprovalStatus>('draft');
  const [accessLevel, setAccessLevel] = useState<'public' | 'internal' | 'founder_only'>('internal');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  // Assistant state
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string; meta?: AssistantReply }>>([
    {
      role: 'assistant',
      text: 'Ask about BLEN Consult services, pricing rules, scheduling, NDPA 2023 privacy notice, or current operational status. Answers use approved documents only and include source citations.',
    },
  ]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const ok = await onAddDoc({
      title: title.trim(),
      source: source.trim(),
      category: category.trim(),
      owner: owner.trim(),
      version: version.trim(),
      approvalStatus,
      accessLevel,
      content: content.trim(),
    });
    setSaving(false);
    if (ok) {
      setTitle('');
      setContent('');
      setShowAdd(false);
    }
  }

  async function handleAsk(e?: React.FormEvent, preset?: string) {
    e?.preventDefault();
    const q = (preset ?? question).trim();
    if (!q || asking) return;
    setQuestion('');
    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setAsking(true);
    const reply = await onAskAssistant(q);
    setAsking(false);
    if (reply) {
      setMessages((prev) => [...prev, { role: 'assistant', text: reply.answer, meta: reply }]);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl bg-slate-200/70 p-1">
          <button
            type="button"
            onClick={() => setTab('docs')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[13.5px] font-semibold transition-colors ${
              tab === 'docs' ? 'bg-white text-[#081A38] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            Approved documents ({workspace.health.approvedDocsCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('assistant')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[13.5px] font-semibold transition-colors ${
              tab === 'assistant' ? 'bg-white text-[#081A38] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="h-4 w-4" />
            Business assistant (RAG)
          </button>
        </div>

        {tab === 'docs' && isFounder && (
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF]"
          >
            <Plus className="h-4 w-4" />
            Add knowledge document
          </button>
        )}
      </div>

      {tab === 'docs' ? (
        <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] divide-y divide-slate-100">
          {workspace.knowledgeDocs.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <BookOpen className="mx-auto h-10 w-10 text-slate-300" />
              <h3 className="mt-3 text-[16px] font-bold text-[#081A38]">No BLEN documents loaded yet</h3>
              <p className="mt-1 text-[13.5px] text-slate-500 max-w-md mx-auto">
                {isFounder
                  ? 'Add approved BLEN Consult service catalogues, pricing policies, FAQs, and scheduling rules so the assistant can cite real company information.'
                  : 'Ask the Founder / Admin to upload and approve official BLEN Consult knowledge documents.'}
              </p>
              {isFounder && (
                <button
                  type="button"
                  onClick={() => setShowAdd(true)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF]"
                >
                  <Plus className="h-4 w-4" />
                  Add first document
                </button>
              )}
            </div>
          ) : (
            workspace.knowledgeDocs.map((doc) => {
              const meta = APPROVAL_META[doc.approvalStatus];
              return (
                <article key={doc.id} className="px-6 py-4 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-[15.5px] font-bold text-[#081A38]">{doc.title}</h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12.5px] text-slate-500">
                        <span>{doc.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>Source: {doc.source}</span>
                        <span aria-hidden="true">·</span>
                        <span>Owner: {doc.owner}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">v{doc.version}</span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{doc.accessLevel.replace('_', ' ')}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-[12.5px] font-semibold ${meta.className}`}>{meta.label}</span>
                      {isFounder && doc.approvalStatus !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => onUpdateStatus(doc.id, 'approved')}
                          className="rounded-lg bg-[#0B63E5] px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-[#0952BF]"
                        >
                          Approve &amp; index
                        </button>
                      )}
                      {isFounder && doc.approvalStatus === 'approved' && (
                        <button
                          type="button"
                          onClick={() => onUpdateStatus(doc.id, 'outdated')}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Mark outdated
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-[13.5px] text-slate-700 leading-relaxed">{doc.content}</p>
                </article>
              );
            })
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col min-h-[500px]">
          <div className="border-b border-slate-100 px-6 py-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[16.5px] font-bold text-[#081A38]">Grounded business assistant</h2>
              <p className="text-[12.5px] text-slate-500">
                Retrieves approved BLEN documents only ({workspace.health.approvedDocsCount} indexed; draft and outdated records excluded).
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[12px]">
              {[
                'Is the discovery consultation complimentary?',
                'Summarize pending approvals today',
                'Do you offer crypto trading advice?',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleAsk(undefined, preset)}
                  className="rounded-lg bg-slate-100 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-200"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            {messages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-2xl rounded-2xl px-4 py-3 text-[14px] leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-[#0B63E5] text-white'
                      : 'bg-slate-50 border border-slate-200 text-slate-800'
                  }`}
                >
                  <p>{msg.text}</p>
                  {msg.meta && (
                    <div className="mt-2.5 border-t border-slate-200/80 pt-2 text-[12px] text-slate-600 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {msg.meta.escalated ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#B45309]">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Escalation recommended
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#15803D]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Grounded
                          </span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">Confidence {Math.round(msg.meta.confidence * 100)}%</span>
                        <span aria-hidden="true">·</span>
                        <span>{msg.meta.modelUsed}</span>
                      </div>
                      {msg.meta.citations.length > 0 && (
                        <div>
                          Sources: {msg.meta.citations.map((c) => `${c.title} v${c.version}`).join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {asking && <p className="text-[13px] text-slate-500">Searching approved knowledge base...</p>}
          </div>

          <form onSubmit={handleAsk} className="border-t border-slate-100 p-4 flex items-center gap-2.5">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about services, policies, scheduling, or pending work..."
              aria-label="Ask business assistant"
              className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-[14px] focus:border-[#0B63E5] outline-none"
            />
            <button
              type="submit"
              disabled={asking || !question.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B63E5] px-4 py-2.5 text-[14px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              Ask
            </button>
          </form>
        </section>
      )}

      {showAdd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-doc-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 id="add-doc-title" className="text-[17px] font-bold text-[#081A38]">
                Add knowledge base document
              </h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                aria-label="Close document modal"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleAdd} className="space-y-3.5 px-6 py-5">
              <div>
                <label htmlFor="kb-title" className="block text-[13px] font-semibold text-slate-700">Title</label>
                <input id="kb-title" required value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="kb-source" className="block text-[13px] font-semibold text-slate-700">Source</label>
                  <input id="kb-source" required value={source} onChange={(e) => setSource(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]" />
                </div>
                <div>
                  <label htmlFor="kb-category" className="block text-[13px] font-semibold text-slate-700">Category</label>
                  <input id="kb-category" required value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="kb-owner" className="block text-[13px] font-semibold text-slate-700">Owner</label>
                  <input id="kb-owner" required value={owner} onChange={(e) => setOwner(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]" />
                </div>
                <div>
                  <label htmlFor="kb-version" className="block text-[13px] font-semibold text-slate-700">Version</label>
                  <input id="kb-version" required value={version} onChange={(e) => setVersion(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]" />
                </div>
                <div>
                  <label htmlFor="kb-status" className="block text-[13px] font-semibold text-slate-700">Status</label>
                  <select id="kb-status" value={approvalStatus} onChange={(e) => setApprovalStatus(e.target.value as DocApprovalStatus)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-[14px]">
                    <option value="draft">Draft</option>
                    <option value="approved">Approved</option>
                    <option value="outdated">Outdated</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="kb-access" className="block text-[13px] font-semibold text-slate-700">Access level</label>
                <select id="kb-access" value={accessLevel} onChange={(e) => setAccessLevel(e.target.value as 'public' | 'internal' | 'founder_only')} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]">
                  <option value="public">Public</option>
                  <option value="internal">Internal</option>
                  <option value="founder_only">Founder only</option>
                </select>
              </div>
              <div>
                <label htmlFor="kb-content" className="block text-[13px] font-semibold text-slate-700">Document content</label>
                <textarea id="kb-content" rows={4} required minLength={15} value={content} onChange={(e) => setContent(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAdd(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-medium text-slate-700">Cancel</button>
                <button type="submit" disabled={saving} className="rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50">
                  {saving ? 'Saving...' : 'Save document'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
