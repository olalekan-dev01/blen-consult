import React, { useState } from 'react';
import { Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { BlenLogo } from './Sidebar';

interface AuthGateProps {
  needsSetup: boolean;
  setupRequiresToken?: boolean;
  onAuthSuccess: (token: string | null, workspace: unknown) => void;
  onOpenPublicForm: () => void;
}

export function AuthGate({
  needsSetup,
  setupRequiresToken = false,
  onAuthSuccess,
  onOpenPublicForm,
}: AuthGateProps) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (needsSetup) {
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
      if (setupRequiresToken && !setupToken.trim()) {
        setError('Setup bootstrap token is required in this environment.');
        return;
      }
    }

    setBusy(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const body = needsSetup
        ? { fullName: fullName.trim(), email: email.trim(), password }
        : { email: email.trim(), password };
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (needsSetup && setupToken.trim()) {
        headers['x-setup-token'] = setupToken.trim();
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Authentication failed.');
        return;
      }
      onAuthSuccess(json.token ?? null, json.workspace);
    } catch (err) {
      setError((err as Error)?.message ?? 'Unable to connect to server.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#081A38] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-[440px]">
        <div className="mb-7 flex justify-center">
          <BlenLogo />
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-7 sm:p-8 shadow-2xl">
          <div className="flex items-center gap-2.5 text-[#0B63E5] text-[12px] font-bold tracking-[0.06em]">
            {needsSetup ? (
              <>
                <UserPlus className="h-4 w-4" />
                <span>FIRST-RUN SETUP</span>
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" />
                <span>AUTHORIZED ACCESS</span>
              </>
            )}
          </div>

          <h1 className="mt-2 text-[22px] font-bold tracking-tight text-[#081A38]">
            {needsSetup ? 'Create Founder / Admin account' : 'Sign in to BLEN Operations'}
          </h1>
          <p className="mt-1.5 text-[13.5px] text-slate-600 leading-relaxed">
            {needsSetup
              ? 'This one-time setup locks permanently after the Founder account is created. No default passwords or sample accounts exist.'
              : 'Enter your workspace credentials to access enquiries, CRM records, scheduling, and governance controls.'}
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-800"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {needsSetup && (
              <div>
                <label htmlFor="auth-fullname" className="block text-[13px] font-semibold text-slate-700">
                  Full name
                </label>
                <input
                  id="auth-fullname"
                  type="text"
                  required
                  minLength={2}
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="BLEN Consult Founder"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-[13px] font-semibold text-slate-700">
                Work email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-[13px] font-semibold text-slate-700">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={needsSetup ? 8 : 1}
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsSetup ? 'At least 8 characters' : 'Enter password'}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
              />
            </div>

            {needsSetup && (
              <div>
                <label htmlFor="auth-confirm" className="block text-[13px] font-semibold text-slate-700">
                  Confirm password
                </label>
                <input
                  id="auth-confirm"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat password"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
                />
              </div>
            )}

            {needsSetup && setupRequiresToken && (
              <div>
                <label htmlFor="auth-setup-token" className="block text-[13px] font-semibold text-slate-700">
                  Bootstrap setup token
                </label>
                <input
                  id="auth-setup-token"
                  type="password"
                  required
                  value={setupToken}
                  onChange={(e) => setSetupToken(e.target.value)}
                  placeholder="Enter server SETUP_TOKEN"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-[#0B63E5] px-4 py-2.5 text-[14.5px] font-semibold text-white hover:bg-[#0952BF] transition-colors disabled:opacity-60"
            >
              {busy
                ? needsSetup
                  ? 'Creating Founder account...'
                  : 'Signing in...'
                : needsSetup
                  ? 'Complete setup & enter dashboard'
                  : 'Sign in'}
            </button>
          </form>

          <div className="mt-5 flex items-center gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[12px] text-slate-600 border border-slate-100">
            <ShieldCheck className="h-4 w-4 text-[#16A34A] shrink-0" />
            <span>
              Passwords are stored with scrypt hashing. Sessions persist via HttpOnly cookies protected against CSRF and are cleared when you sign out.
            </span>
          </div>
        </div>

        <p className="mt-5 text-center text-[13px] text-slate-300">
          Are you a prospective client?{' '}
          <button
            type="button"
            onClick={onOpenPublicForm}
            className="font-semibold text-[#60A5FA] hover:text-white underline underline-offset-2 transition-colors"
          >
            Submit an enquiry
          </button>
        </p>
      </div>
    </div>
  );
}
