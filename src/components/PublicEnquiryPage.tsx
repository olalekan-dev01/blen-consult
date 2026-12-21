import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { BlenLogo } from './Sidebar';

interface PublicInfo {
  senderName: string;
  workingHoursStart: string;
  workingHoursEnd: string;
  ndpaNoticeText: string;
  aiDisclosureEnabled: boolean;
  aiDisclosureText: string;
}

interface PublicEnquiryPageProps {
  onGoToPortal: () => void;
}

export function PublicEnquiryPage({ onGoToPortal }: PublicEnquiryPageProps) {
  const [info, setInfo] = useState<PublicInfo | null>(null);
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [company, setCompany] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [consentGiven, setConsentGiven] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    referenceCode: string;
    email: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/public/info')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setInfo(data as PublicInfo);
      })
      .catch(() => {
        // Fallback omits dynamic notice only if network fails
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!consentGiven) {
      setError('Please confirm the privacy & data-processing notice before submitting.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/public/enquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientName: clientName.trim(),
          clientEmail: clientEmail.trim(),
          company: company.trim() || undefined,
          subject: subject.trim(),
          message: message.trim(),
          consentGiven,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Could not submit your enquiry. Please check your details.');
        return;
      }

      setSubmitted({
        referenceCode: json.referenceCode || `BLEN-${String(json.enquiryId || '').slice(-6).toUpperCase()}`,
        email: clientEmail.trim(),
      });
      setClientName('');
      setClientEmail('');
      setCompany('');
      setSubject('');
      setMessage('');
      setConsentGiven(false);
    } catch (err) {
      setError((err as Error)?.message ?? 'Unable to connect right now. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F1F5FB] text-[#081A38] flex flex-col">
      {/* Top Navy Brand Header */}
      <header className="bg-[#081A38] border-b border-white/10">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <BlenLogo />
          <button
            type="button"
            onClick={onGoToPortal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1.5 text-[13px] font-medium text-slate-100 hover:bg-white/10 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Team portal
          </button>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-5xl px-4 sm:px-6 py-8 sm:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-8 items-start">
          {/* Left Context Column */}
          <div className="space-y-5">
            <div>
              <div className="text-[11.5px] font-bold tracking-[0.06em] text-[#0B63E5]">
                CLIENT ENQUIRY FORM
              </div>
              <h1 className="mt-2 text-[28px] sm:text-[32px] font-bold leading-tight tracking-tight text-[#081A38]">
                Get in touch with {info?.senderName || 'BLEN Consult'}
              </h1>
              <p className="mt-2.5 text-[14.5px] text-slate-600 leading-relaxed">
                Share what you need help with or request a consultation slot. Every enquiry is logged securely and routed to the right person for review.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
              <div className="flex items-start gap-3">
                <Clock className="h-5 w-5 text-[#0B63E5] shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-[14px] font-bold text-[#081A38]">Consultation hours</h2>
                  <p className="text-[13px] text-slate-600 mt-0.5 tabular-nums">
                    {info
                      ? `Monday – Friday, ${info.workingHoursStart} – ${info.workingHoursEnd}`
                      : 'Monday – Friday business hours'}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 border-t border-slate-100 pt-3.5">
                <ShieldCheck className="h-5 w-5 text-[#16A34A] shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-[14px] font-bold text-[#081A38]">Privacy &amp; human oversight</h2>
                  <p className="text-[13px] text-slate-600 mt-0.5 leading-relaxed">
                    {info?.ndpaNoticeText ||
                      'We collect only the details needed to respond to your enquiry and coordinate consultations, in line with the Nigeria Data Protection Act 2023.'}
                  </p>
                </div>
              </div>
            </div>

            {info?.aiDisclosureEnabled && (
              <p className="text-[12.5px] text-slate-500 leading-relaxed px-1">
                <strong>AI transparency:</strong>{' '}
                {info.senderName || 'BLEN Consult'} uses an AI operations assistant grounded in approved company information to help classify enquiries and prepare draft replies. Sensitive requests, complaints, and pricing exceptions are always reviewed by a person.
              </p>
            )}
          </div>

          {/* Right Form Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
            {submitted ? (
              <div className="py-8 text-center space-y-3">
                <CheckCircle2 className="mx-auto h-12 w-12 text-[#16A34A]" />
                <h2 className="text-[22px] font-bold text-[#081A38]">Enquiry received</h2>
                <p className="text-[14px] text-slate-600 max-w-md mx-auto leading-relaxed">
                  Thank you — your message has been logged for review. We will respond to{' '}
                  <strong className="font-semibold text-[#081A38]">{submitted.email}</strong>.
                </p>
                <div className="inline-block rounded-xl bg-[#EAF2FF] px-4 py-2.5 text-[13.5px] font-semibold text-[#0B4DA2] tabular-nums">
                  Reference: <span className="font-mono">{submitted.referenceCode}</span>
                </div>
                <div className="pt-4 flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSubmitted(null)}
                    className="rounded-xl bg-[#0B63E5] px-4 py-2.5 text-[13.5px] font-semibold text-white hover:bg-[#0952BF]"
                  >
                    Submit another enquiry
                  </button>
                  <button
                    type="button"
                    onClick={onGoToPortal}
                    className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-[13.5px] font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Open team portal
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <h2 className="text-[19px] font-bold text-[#081A38]">Send an enquiry</h2>
                  <p className="text-[13px] text-slate-500 mt-0.5">
                    Fields marked with * are required.
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-800"
                  >
                    {error}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="pub-name" className="block text-[13px] font-semibold text-slate-700">
                      Full name *
                    </label>
                    <input
                      id="pub-name"
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      autoComplete="name"
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder="Your full name"
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="pub-email" className="block text-[13px] font-semibold text-slate-700">
                      Email address *
                    </label>
                    <input
                      id="pub-email"
                      type="email"
                      required
                      maxLength={160}
                      autoComplete="email"
                      value={clientEmail}
                      onChange={(e) => setClientEmail(e.target.value)}
                      placeholder="you@organization.com"
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="pub-company" className="block text-[13px] font-semibold text-slate-700">
                      Company / organisation
                    </label>
                    <input
                      id="pub-company"
                      type="text"
                      maxLength={120}
                      autoComplete="organization"
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder="Optional"
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="pub-subject" className="block text-[13px] font-semibold text-slate-700">
                      Subject *
                    </label>
                    <input
                      id="pub-subject"
                      type="text"
                      required
                      minLength={2}
                      maxLength={200}
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="e.g. Consultation request"
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="pub-message" className="block text-[13px] font-semibold text-slate-700">
                    How can we help? *
                  </label>
                  <textarea
                    id="pub-message"
                    required
                    minLength={2}
                    maxLength={3000}
                    rows={5}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Describe your question, service interest, or preferred consultation date and time..."
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 leading-relaxed focus:border-[#0B63E5] focus:ring-2 focus:ring-[#0B63E5]/15 outline-none"
                  />
                </div>

                <label className="flex items-start gap-2.5 rounded-xl bg-slate-50 p-3.5 text-[12.5px] text-slate-700 border border-slate-200/80 cursor-pointer">
                  <input
                    type="checkbox"
                    required
                    checked={consentGiven}
                    onChange={(e) => setConsentGiven(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0B63E5] shrink-0"
                  />
                  <span>
                    I consent to {info?.senderName || 'BLEN Consult'} processing these details solely to respond to my enquiry and coordinate any requested consultation, in line with the Nigeria Data Protection Act 2023. You may opt out at any time.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0B63E5] px-4 py-3 text-[14.5px] font-semibold text-white hover:bg-[#0952BF] transition-colors disabled:opacity-60"
                >
                  <Send className="h-4 w-4" />
                  {busy ? 'Submitting enquiry...' : 'Submit enquiry'}
                </button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
