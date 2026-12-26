import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  MessageSquare,
  Pencil,
  Plus,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AssistantReply,
  DocApprovalStatus,
  KnowledgeAccessLevel,
  KnowledgeDoc,
  WorkspacePayload,
} from '../types';

export interface KnowledgeDocInput {
  title: string;
  source: string;
  category: string;
  owner: string;
  version: string;
  approvalStatus: DocApprovalStatus;
  accessLevel: KnowledgeAccessLevel;
  content: string;
}

interface KnowledgeViewProps {
  workspace: WorkspacePayload;
  onAddDoc: (payload: KnowledgeDocInput) => Promise<boolean>;
  onEditDoc: (id: string, payload: KnowledgeDocInput) => Promise<boolean>;
  onDeleteDoc: (id: string) => Promise<void>;
  onBulkImportDocs: (docs: KnowledgeDocInput[]) => Promise<boolean>;
  onUpdateStatus: (id: string, approvalStatus: DocApprovalStatus) => Promise<void>;
  onAskAssistant: (question: string) => Promise<AssistantReply | null>;
}

const APPROVAL_META: Record<DocApprovalStatus, { label: string; className: string }> = {
  approved: { label: 'Approved · Indexed', className: 'text-[#15803D]' },
  draft: { label: 'Draft · Not indexed', className: 'text-[#B45309]' },
  outdated: { label: 'Outdated · Excluded', className: 'text-slate-500' },
};

function cleanTitleFromFilename(name: string): string {
  return name
    .replace(/\.(md|txt|json)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .slice(0, 120) || 'Imported document';
}

export function KnowledgeView({
  workspace,
  onAddDoc,
  onEditDoc,
  onDeleteDoc,
  onBulkImportDocs,
  onUpdateStatus,
  onAskAssistant,
}: KnowledgeViewProps) {
  const isFounder = workspace.currentUser.role === 'founder';
  const [tab, setTab] = useState<'docs' | 'assistant'>('docs');
  const [showDocModal, setShowDocModal] = useState(false);
  const [editingDoc, setEditingDoc] = useState<KnowledgeDoc | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Bulk import state
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkDocs, setBulkDocs] = useState<KnowledgeDocInput[]>([]);
  const [bulkAccess, setBulkAccess] = useState<KnowledgeAccessLevel>('internal');
  const [bulkStatus, setBulkStatus] = useState<DocApprovalStatus>('draft');
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkSaving, setBulkSaving] = useState(false);

  // Doc form
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('Internal SOP');
  const [category, setCategory] = useState('Services');
  const [owner, setOwner] = useState(workspace.currentUser.fullName || 'BLEN Founder');
  const [version, setVersion] = useState('1.0');
  const [approvalStatus, setApprovalStatus] = useState<DocApprovalStatus>('draft');
  const [accessLevel, setAccessLevel] = useState<KnowledgeAccessLevel>('internal');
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
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (tab === 'assistant') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, asking, tab]);

  function openAddModal() {
    setEditingDoc(null);
    setTitle('');
    setSource('Internal SOP');
    setCategory('Services');
    setOwner(workspace.currentUser.fullName || 'BLEN Founder');
    setVersion('1.0');
    setApprovalStatus('draft');
    setAccessLevel('internal');
    setContent('');
    setShowDocModal(true);
  }

  function openEditModal(doc: KnowledgeDoc) {
    setEditingDoc(doc);
    setTitle(doc.title);
    setSource(doc.source);
    setCategory(doc.category);
    setOwner(doc.owner);
    setVersion(doc.version);
    setApprovalStatus(doc.approvalStatus);
    setAccessLevel(doc.accessLevel);
    setContent(doc.content);
    setShowDocModal(true);
  }

  async function handleSaveDoc(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const payload: KnowledgeDocInput = {
      title: title.trim(),
      source: source.trim(),
      category: category.trim(),
      owner: owner.trim(),
      version: version.trim(),
      approvalStatus,
      accessLevel,
      content: content.trim(),
    };
    const ok = editingDoc
      ? await onEditDoc(editingDoc.id, payload)
      : await onAddDoc(payload);
    setSaving(false);
    if (ok) {
      setEditingDoc(null);
      setShowDocModal(false);
    }
  }

  async function handleBulkFilesSelected(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBulkError(null);
    const parsed: KnowledgeDocInput[] = [];
    const skipped: string[] = [];

    for (const file of Array.from(files).slice(0, 25)) {
      try {
        const text = (await file.text()).trim();
        if (file.name.toLowerCase().endsWith('.json')) {
          const json = JSON.parse(text);
          const items = Array.isArray(json) ? json : [json];
          for (const entry of items) {
            if (entry && typeof entry.title === 'string' && typeof entry.content === 'string' && entry.content.trim().length >= 15) {
              parsed.push({
                title: entry.title.trim().slice(0, 160),
                source: String(entry.source || file.name).trim().slice(0, 120),
                category: String(entry.category || 'General').trim().slice(0, 60),
                owner: String(entry.owner || workspace.currentUser.fullName || 'BLEN Founder').trim().slice(0, 80),
                version: String(entry.version || '1.0').trim().slice(0, 30),
                approvalStatus:
                  entry.approvalStatus === 'approved' || entry.approvalStatus === 'outdated'
                    ? entry.approvalStatus
                    : bulkStatus,
                accessLevel:
                  entry.accessLevel === 'public' || entry.accessLevel === 'founder_only'
                    ? entry.accessLevel
                    : bulkAccess,
                content: entry.content.trim().slice(0, 8000),
              });
            }
          }
        } else if (text.length >= 15) {
          parsed.push({
            title: cleanTitleFromFilename(file.name),
            source: file.name.slice(0, 120),
            category: 'Imported',
            owner: (workspace.currentUser.fullName || 'BLEN Founder').slice(0, 80),
            version: '1.0',
            approvalStatus: bulkStatus,
            accessLevel: bulkAccess,
            content: text.slice(0, 8000),
          });
        } else {
          skipped.push(`${file.name} (too short)`);
        }
      } catch {
        skipped.push(`${file.name} (invalid format)`);
      }
    }

    setBulkDocs(parsed.slice(0, 25));
    if (skipped.length > 0) {
      setBulkError(`Skipped: ${skipped.join(', ')}`);
    } else if (parsed.length === 0) {
      setBulkError('No valid documents found. Use .md, .txt, or .json files with at least 15 characters of content.');
    }
  }

  async function handleBulkSubmit() {
    if (bulkDocs.length === 0) return;
    setBulkSaving(true);
    const normalized = bulkDocs.map((d) => ({
      ...d,
      accessLevel: bulkAccess,
      approvalStatus: bulkStatus,
    }));
    const ok = await onBulkImportDocs(normalized);
    setBulkSaving(false);
    if (ok) {
      setBulkDocs([]);
      setBulkError(null);
      setShowBulkModal(false);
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
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setBulkDocs([]);
                setBulkError(null);
                setShowBulkModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Upload className="h-4 w-4" />
              Bulk import
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF]"
            >
              <Plus className="h-4 w-4" />
              Add knowledge document
            </button>
          </div>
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
                  ? 'Add or bulk-import approved BLEN Consult service catalogues, pricing policies, FAQs, and scheduling rules so the assistant can cite real company information.'
                  : 'Ask the Founder / Admin to upload and approve official BLEN Consult knowledge documents.'}
              </p>
              {isFounder && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={openAddModal}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF]"
                  >
                    <Plus className="h-4 w-4" />
                    Add first document
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkDocs([]);
                      setBulkError(null);
                      setShowBulkModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Upload className="h-4 w-4" />
                    Import .md / .txt / .json
                  </button>
                </div>
              )}
            </div>
          ) : (
            workspace.knowledgeDocs.map((doc) => {
              const meta = APPROVAL_META[doc.approvalStatus];
              const confirmingDelete = confirmDeleteId === doc.id;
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
                      {isFounder && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(doc)}
                            aria-label={`Edit ${doc.title}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>
                          {confirmingDelete ? (
                            <span className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  await onDeleteDoc(doc.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded-lg bg-red-600 px-2.5 py-1.5 text-[12px] font-semibold text-white hover:bg-red-700"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(doc.id)}
                              aria-label={`Delete ${doc.title}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[12px] font-semibold text-red-700 hover:bg-red-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  <p className="text-[13.5px] text-slate-700 leading-relaxed whitespace-pre-line">{doc.content}</p>
                </article>
              );
            })
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col h-[540px]">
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
            <div ref={chatEndRef} />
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

      {/* Add / Edit Document Modal */}
      {showDocModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-doc-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 id="add-doc-title" className="text-[17px] font-bold text-[#081A38]">
                {editingDoc ? 'Edit knowledge document' : 'Add knowledge base document'}
              </h2>
              <button
                type="button"
                onClick={() => setShowDocModal(false)}
                aria-label="Close document modal"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveDoc} className="space-y-3.5 px-6 py-5">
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
                <select id="kb-access" value={accessLevel} onChange={(e) => setAccessLevel(e.target.value as KnowledgeAccessLevel)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[14px]">
                  <option value="public">Public</option>
                  <option value="internal">Internal</option>
                  <option value="founder_only">Founder only</option>
                </select>
              </div>
              <div>
                <label htmlFor="kb-content" className="block text-[13px] font-semibold text-slate-700">Document content</label>
                <textarea id="kb-content" rows={5} required minLength={15} value={content} onChange={(e) => setContent(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[14px]" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowDocModal(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-medium text-slate-700">Cancel</button>
                <button type="submit" disabled={saving} className="rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50">
                  {saving ? 'Saving...' : editingDoc ? 'Save changes' : 'Save document'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import Modal */}
      {showBulkModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-doc-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 id="bulk-doc-title" className="text-[17px] font-bold text-[#081A38]">
                Bulk import knowledge documents
              </h2>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                aria-label="Close bulk import modal"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 px-6 py-5 text-[13.5px]">
              <p className="text-slate-600">
                Select up to 25 <code className="rounded bg-slate-100 px-1 py-0.5 text-[12px]">.md</code>,{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 text-[12px]">.txt</code>, or{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 text-[12px]">.json</code> files. JSON files can hold a single object or an array with{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 text-[12px]">title</code> and{' '}
                <code className="rounded bg-slate-100 px-1 py-0.5 text-[12px]">content</code>.
              </p>

              <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-6 cursor-pointer hover:border-[#0B63E5] hover:bg-[#F3F8FF] transition-colors">
                <Upload className="h-6 w-6 text-[#0B63E5]" />
                <span className="font-semibold text-slate-800">Choose files to import</span>
                <span className="text-[12px] text-slate-500">.md, .txt, or .json (max 25 docs)</span>
                <input
                  type="file"
                  accept=".md,.txt,.json,text/plain,text/markdown,application/json"
                  multiple
                  className="sr-only"
                  onChange={(e) => void handleBulkFilesSelected(e.target.files)}
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bulk-access" className="block text-[12.5px] font-semibold text-slate-700">
                    Access level
                  </label>
                  <select
                    id="bulk-access"
                    value={bulkAccess}
                    onChange={(e) => setBulkAccess(e.target.value as KnowledgeAccessLevel)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
                  >
                    <option value="public">Public</option>
                    <option value="internal">Internal</option>
                    <option value="founder_only">Founder only</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="bulk-status" className="block text-[12.5px] font-semibold text-slate-700">
                    Import status
                  </label>
                  <select
                    id="bulk-status"
                    value={bulkStatus}
                    onChange={(e) => setBulkStatus(e.target.value as DocApprovalStatus)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
                  >
                    <option value="draft">Draft (review first)</option>
                    <option value="approved">Approved &amp; index now</option>
                  </select>
                </div>
              </div>

              {bulkError && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">
                  {bulkError}
                </p>
              )}

              {bulkDocs.length > 0 && (
                <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                  {bulkDocs.map((d, idx) => (
                    <div key={`${d.title}-${idx}`} className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#081A38] truncate">{d.title}</div>
                        <div className="text-[12px] text-slate-500 truncate">{d.content.length} chars · {d.source}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBulkDocs((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label={`Remove ${d.title}`}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={bulkSaving || bulkDocs.length === 0}
                  onClick={handleBulkSubmit}
                  className="rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
                >
                  {bulkSaving ? 'Importing...' : `Import ${bulkDocs.length || ''} document${bulkDocs.length === 1 ? '' : 's'}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
