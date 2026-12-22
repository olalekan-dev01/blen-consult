import React, { useState } from 'react';
import {
  Clock,
  Database,
  Download,
  Save,
  ShieldCheck,
  Sliders,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type { AppSettings, AutonomyLevel, UserRole, WorkspacePayload } from '../types';

interface SettingsViewProps {
  workspace: WorkspacePayload;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onExportData: () => Promise<void>;
  onEnforceRetention: () => Promise<void>;
  onPurgeData: () => Promise<void>;
  onCreateUser: (payload: {
    fullName: string;
    email: string;
    password: string;
    role: UserRole;
  }) => Promise<boolean>;
  onDeleteUser: (id: string) => Promise<void>;
}

const AUTONOMY_OPTIONS: Array<{ value: AutonomyLevel; title: string; desc: string }> = [
  {
    value: 'draft_only',
    title: 'Draft Only (Full Review)',
    desc: 'Every reply is drafted by AI and pauses for founder approval before sending.',
  },
  {
    value: 'balanced',
    title: 'Balanced (Recommended)',
    desc: 'Routine approved knowledge queries run automatically; pricing exceptions, complaints, gaps, and low-confidence cases go to the founder.',
  },
  {
    value: 'high_autonomy',
    title: 'High Autonomy',
    desc: 'Non-sensitive routine enquiries run automatically. Commercial exceptions, complaints, injections, and knowledge gaps still require human approval.',
  },
];

export function SettingsView({
  workspace,
  onSaveSettings,
  onExportData,
  onEnforceRetention,
  onPurgeData,
  onCreateUser,
  onDeleteUser,
}: SettingsViewProps) {
  const { settings, health, currentUser, users } = workspace;
  const isFounder = currentUser.role === 'founder';

  const [autonomyLevel, setAutonomyLevel] = useState<AutonomyLevel>(settings.autonomyLevel);
  const [aiDisclosureEnabled, setAiDisclosureEnabled] = useState(settings.aiDisclosureEnabled);
  const [aiDisclosureText, setAiDisclosureText] = useState(settings.aiDisclosureText);
  const [dataRetentionDays, setDataRetentionDays] = useState(String(settings.dataRetentionDays));
  const [saving, setSaving] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);

  // Team & Access form (Founder only)
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffRole, setStaffRole] = useState<UserRole>('staff');
  const [creatingUser, setCreatingUser] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!isFounder) return;
    setSaving(true);
    await onSaveSettings({
      autonomyLevel,
      aiDisclosureEnabled,
      aiDisclosureText,
      dataRetentionDays: Math.max(30, Number(dataRetentionDays) || 365),
    });
    setSaving(false);
  }

  async function handleAddUser(e: React.FormEvent) {
    e.preventDefault();
    if (!isFounder) return;
    setCreatingUser(true);
    const ok = await onCreateUser({
      fullName: staffName.trim(),
      email: staffEmail.trim(),
      password: staffPassword,
      role: staffRole,
    });
    setCreatingUser(false);
    if (ok) {
      setStaffName('');
      setStaffEmail('');
      setStaffPassword('');
      setStaffRole('staff');
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={handleSave} className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Autonomy Dial */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4">
          <div className="flex items-center gap-2">
            <Sliders className="h-5 w-5 text-[#1264D6]" />
            <h2 className="text-[17px] font-bold text-[#081A38]">Autonomy Dial (Human oversight)</h2>
          </div>
          <p className="text-[13.5px] text-slate-600">
            Directly controls the conditional routing gate inside the LangGraph workflow. Sensitive commercial requests and prompt-injection attempts always escalate regardless of level.
          </p>
          <div className="space-y-2.5">
            {AUTONOMY_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className={`flex items-start gap-3 rounded-xl border p-4 transition-colors ${
                  isFounder ? 'cursor-pointer' : 'cursor-not-allowed opacity-75'
                } ${
                  autonomyLevel === opt.value
                    ? 'border-[#0B63E5] bg-[#F0F6FF]'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="autonomyLevel"
                  disabled={!isFounder}
                  checked={autonomyLevel === opt.value}
                  onChange={() => setAutonomyLevel(opt.value)}
                  className="mt-1 h-4 w-4 accent-[#0B63E5]"
                />
                <div>
                  <div className="font-semibold text-[14px] text-[#081A38]">{opt.title}</div>
                  <div className="text-[12.5px] text-slate-600 mt-0.5">{opt.desc}</div>
                </div>
              </label>
            ))}
          </div>
        </section>

        {/* AI Disclosure & NDPA 2023 */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#16A34A]" />
            <h2 className="text-[17px] font-bold text-[#081A38]">AI disclosure &amp; NDPA 2023</h2>
          </div>
          <label className="flex items-center gap-2.5 text-[14px] font-medium text-slate-800">
            <input
              type="checkbox"
              disabled={!isFounder}
              checked={aiDisclosureEnabled}
              onChange={(e) => setAiDisclosureEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#0B63E5]"
            />
            Append explicit AI disclosure to drafted client replies
          </label>
          <div>
            <label htmlFor="ai-disclosure-input" className="block text-[13px] font-semibold text-slate-700">
              Disclosure text
            </label>
            <textarea
              id="ai-disclosure-input"
              rows={2}
              disabled={!isFounder}
              value={aiDisclosureText}
              onChange={(e) => setAiDisclosureText(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[13.5px] disabled:bg-slate-50"
            />
          </div>
          <div>
            <label htmlFor="retention-input" className="block text-[13px] font-semibold text-slate-700">
              Record retention window (days)
            </label>
            <input
              id="retention-input"
              type="number"
              min={30}
              max={3650}
              disabled={!isFounder}
              value={dataRetentionDays}
              onChange={(e) => setDataRetentionDays(e.target.value)}
              className="mt-1 w-36 rounded-lg border border-slate-300 px-3 py-2 text-[14px] tabular-nums disabled:bg-slate-50"
            />
          </div>
          <div className="pt-2">
            {isFounder ? (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2.5 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Saving settings...' : 'Save governance settings'}
              </button>
            ) : (
              <p className="text-[12.5px] text-slate-500">
                Governance controls are restricted to Founder / Admin accounts.
              </p>
            )}
          </div>
        </section>
      </form>

      {/* Team & Access (RBAC) */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4">
        <div className="flex items-center gap-2">
          <Users className="h-5 w-5 text-[#1264D6]" />
          <h2 className="text-[17px] font-bold text-[#081A38]">Team &amp; access (RBAC)</h2>
        </div>
        <p className="text-[13.5px] text-slate-600">
          {isFounder
            ? 'Manage workspace accounts. Staff members can triage routine enquiries, manage clients, schedule consultations, and query approved knowledge. Only Founders can approve pricing exceptions, edit knowledge documents, change governance settings, or purge records.'
            : 'You are signed in with Staff access. Contact the Founder / Admin to update account permissions.'}
        </p>

        <div className="overflow-x-auto border border-slate-100 rounded-xl">
          <table className="w-full text-left text-[13.5px]">
            <thead className="bg-slate-50/80 text-[12px] font-semibold text-slate-500 border-b border-slate-100">
              <tr>
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Email</th>
                <th className="px-4 py-2.5">Role</th>
                {isFounder && <th className="px-4 py-2.5 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2.5 font-medium text-[#081A38]">
                    {u.fullName}
                    {u.id === currentUser.id && (
                      <span className="ml-2 text-[11.5px] font-semibold text-[#1264D6]">(You)</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">{u.email}</td>
                  <td className="px-4 py-2.5 capitalize font-semibold text-slate-800">
                    {u.role === 'founder' ? 'Founder / Admin' : 'Staff'}
                  </td>
                  {isFounder && (
                    <td className="px-4 py-2.5 text-right">
                      {u.id !== currentUser.id ? (
                        <button
                          type="button"
                          onClick={() => onDeleteUser(u.id)}
                          className="text-[12.5px] font-semibold text-red-600 hover:text-red-800"
                        >
                          Remove
                        </button>
                      ) : (
                        <span className="text-[12px] text-slate-400">Active</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {isFounder && (
          <form onSubmit={handleAddUser} className="grid grid-cols-1 md:grid-cols-5 gap-3 pt-2 items-end">
            <div>
              <label htmlFor="new-staff-name" className="block text-[12px] font-semibold text-slate-700">
                Full name
              </label>
              <input
                id="new-staff-name"
                type="text"
                required
                minLength={2}
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="Team member"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[13.5px]"
              />
            </div>
            <div>
              <label htmlFor="new-staff-email" className="block text-[12px] font-semibold text-slate-700">
                Email
              </label>
              <input
                id="new-staff-email"
                type="email"
                required
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="staff@company.com"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[13.5px]"
              />
            </div>
            <div>
              <label htmlFor="new-staff-password" className="block text-[12px] font-semibold text-slate-700">
                Temp password
              </label>
              <input
                id="new-staff-password"
                type="password"
                required
                minLength={8}
                value={staffPassword}
                onChange={(e) => setStaffPassword(e.target.value)}
                placeholder="Min 8 chars"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-[13.5px]"
              />
            </div>
            <div>
              <label htmlFor="new-staff-role" className="block text-[12px] font-semibold text-slate-700">
                Role
              </label>
              <select
                id="new-staff-role"
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value as UserRole)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[13.5px]"
              >
                <option value="staff">Staff</option>
                <option value="founder">Founder / Admin</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={creatingUser}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0B63E5] px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-[#0952BF] disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4" />
              {creatingUser ? 'Adding...' : 'Add account'}
            </button>
          </form>
        )}
      </section>

      {/* Connected Services & Data Lifecycle */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
          <div className="flex items-center gap-2">
            <Database className="h-5 w-5 text-[#1264D6]" />
            <h2 className="text-[17px] font-bold text-[#081A38]">Connected infrastructure</h2>
          </div>
          <dl className="mt-4 divide-y divide-slate-100 text-[13.5px]">
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600">Database engine</dt>
              <dd className="font-semibold text-[#081A38]">
                {health.databaseMode === 'neon_postgres' ? 'Neon PostgreSQL (normalized)' : 'Local empty store (set DATABASE_URL)'}
              </dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600">Vector search (pgvector)</dt>
              <dd className="font-semibold text-[#081A38]">
                {health.pgvectorEnabled ? 'Enabled (768-dim cosine)' : 'Lexical RAG fallback'}
              </dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600">Orchestration engine</dt>
              <dd className="font-semibold text-[#081A38]">@langchain/langgraph (5 nodes + 2 services)</dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600">Outbound email (HTTPS API)</dt>
              <dd className="font-semibold text-[#081A38]">
                {health.emailConfigured ? 'Configured (server-side)' : 'Not configured (holds replies as queued)'}
              </dd>
            </div>
            <div className="flex justify-between py-2.5">
              <dt className="text-slate-600">Gemini server integration</dt>
              <dd className="font-semibold text-[#081A38]">
                {health.geminiConfigured ? 'Configured (server-side)' : 'Deterministic mode (key not set)'}
              </dd>
            </div>
          </dl>
        </section>

        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4">
          <h2 className="text-[17px] font-bold text-[#081A38]">Data export &amp; end-of-challenge cleanup</h2>
          <p className="text-[13.5px] text-slate-600">
            Per proposal Section 8 and NDPA 2023, export structured records for audit review or delete partner/test records at the end of the ATF Challenge. User accounts are preserved when purging partner data.
          </p>
          {isFounder ? (
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={onExportData}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Download className="h-4 w-4" />
                Export records (JSON)
              </button>
              <button
                type="button"
                disabled={sweeping}
                onClick={async () => {
                  setSweeping(true);
                  await onEnforceRetention();
                  setSweeping(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <Clock className="h-4 w-4" />
                {sweeping ? 'Checking retention...' : 'Run retention sweep'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmPurge(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-red-700"
              >
                <Trash2 className="h-4 w-4" />
                Purge partner data
              </button>
            </div>
          ) : (
            <p className="text-[12.5px] text-slate-500">Data export and purge require Founder / Admin access.</p>
          )}
        </section>
      </div>

      {confirmPurge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h3 className="text-[17px] font-bold text-[#081A38]">Delete partner &amp; operational records?</h3>
            <p className="mt-2 text-[13.5px] text-slate-600">
              This permanently clears clients, enquiries, consultations, follow-ups, internal knowledge documents, evaluation runs, and audit events per NDPA 2023 end-of-challenge rules. Your login accounts remain intact.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmPurge(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13.5px] font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmPurge(false);
                  await onPurgeData();
                }}
                className="rounded-lg bg-red-600 px-4 py-2 text-[13.5px] font-semibold text-white hover:bg-red-700"
              >
                Confirm purge
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
