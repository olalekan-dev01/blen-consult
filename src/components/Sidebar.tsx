import React from 'react';
import {
  BarChart3,
  BookOpen,
  Calendar,
  ChevronDown,
  Home,
  LogOut,
  Mail,
  RefreshCw,
  Settings,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { AuthUser, NavView } from '../types';

interface SidebarProps {
  activeView: NavView;
  onSelect: (view: NavView) => void;
  inboxBadgeCount: number;
  currentUser: AuthUser;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{ id: NavView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: Home },
  { id: 'inbox', label: 'Inbox', icon: Mail },
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'consultations', label: 'Consultations', icon: Calendar },
  { id: 'followups', label: 'Follow-ups', icon: RefreshCw },
  { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
  { id: 'automations', label: 'Automations', icon: Zap },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function BlenLogo() {
  return (
    <div className="flex items-center gap-3 min-w-0">
      <svg
        width="36"
        height="38"
        viewBox="0 0 36 38"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <path d="M5 4.5C5 3.12 6.12 2 7.5 2H20.5C26.3 2 30.5 5.45 30.5 10.6C30.5 13.7 28.9 16.2 26.2 17.5C29.4 18.8 31.5 21.7 31.5 25.4C31.5 31.2 26.9 35 20.4 35H7.5C6.12 35 5 33.88 5 32.5V4.5Z" fill="#1D7AF3" />
        <path d="M5 18.5L21 2H20.5C26.3 2 30.5 5.45 30.5 10.6C30.5 13.7 28.9 16.2 26.2 17.5L13.5 24.2L5 18.5Z" fill="#3B9CFF" />
        <path d="M13 10.5C13 9.67 13.67 9 14.5 9H19.2C21.2 9 22.5 10.1 22.5 11.75C22.5 13.4 21.2 14.5 19.2 14.5H14.5C13.67 14.5 13 13.83 13 13V10.5Z" fill="#0A1D3B" />
        <path d="M13 23C13 22.17 13.67 21.5 14.5 21.5H20.1C22.3 21.5 23.7 22.7 23.7 24.6C23.7 26.5 22.3 27.7 20.1 27.7H14.5C13.67 27.7 13 27.03 13 26.2V23Z" fill="#0A1D3B" />
        <path d="M5 24.5L17 35H7.5C6.12 35 5 33.88 5 32.5V24.5Z" fill="#0C4DA2" />
      </svg>
      <div className="min-w-0 leading-tight">
        <div className="text-[19px] font-bold tracking-tight text-white truncate">
          BLEN Consult
        </div>
        <div className="text-[11px] font-medium text-slate-300/90 tracking-wide truncate mt-0.5">
          Automate · Engage · Grow
        </div>
      </div>
    </div>
  );
}

export function Sidebar({
  activeView,
  onSelect,
  inboxBadgeCount,
  currentUser,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const initials = currentUser.fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'BC';
  const roleLabel = currentUser.role === 'founder' ? 'Founder / Admin' : 'Staff';

  const isFounder = currentUser.role === 'founder';
  const visibleNavItems = isFounder
    ? NAV_ITEMS
    : NAV_ITEMS.filter((item) => item.id !== 'reports' && item.id !== 'settings');

  const navContent = (
    <div className="flex h-full flex-col bg-[#081A38] text-slate-200 select-none">
      <div className="flex items-center justify-between px-5 pt-6 pb-7">
        <BlenLogo />
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 px-3 overflow-y-auto" aria-label="Main navigation">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelect(item.id);
                onCloseMobile();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`flex w-full items-center gap-3.5 rounded-xl px-3.5 py-2.5 text-[15px] font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#1264D6] text-white shadow-sm'
                  : 'text-slate-200/90 hover:bg-white/8 hover:text-white'
              }`}
            >
              <Icon className="h-[19px] w-[19px] shrink-0" />
              <span className="flex-1 text-left truncate">{item.label}</span>
              {item.id === 'inbox' && inboxBadgeCount > 0 && (
                <span className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-[#E53935] px-1.5 text-[12px] font-semibold text-white tabular-nums">
                  {inboxBadgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="mt-auto border-t border-white/10 px-4 py-4 space-y-2">
        {isFounder ? (
          <button
            type="button"
            onClick={() => {
              onSelect('settings');
              onCloseMobile();
            }}
            className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/8 transition-colors"
            aria-label="Open account and governance settings"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-[14px] font-bold text-[#081A38]">
              {initials}
            </span>
            <span className="flex-1 min-w-0 leading-snug">
              <span className="block text-[14px] font-semibold text-white truncate">
                {currentUser.fullName}
              </span>
              <span className="block text-[12.5px] font-medium text-slate-300 truncate">
                {roleLabel}
              </span>
            </span>
            <ChevronDown className="h-4 w-4 text-slate-300 shrink-0" />
          </button>
        ) : (
          <div className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-[14px] font-bold text-[#081A38]">
              {initials}
            </span>
            <span className="flex-1 min-w-0 leading-snug">
              <span className="block text-[14px] font-semibold text-white truncate">
                {currentUser.fullName}
              </span>
              <span className="block text-[12.5px] font-medium text-slate-300 truncate">
                {roleLabel}
              </span>
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={onSignOut}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-slate-300 hover:bg-white/8 hover:text-white transition-colors"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block lg:w-[244px] lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {navContent}
      </aside>

      {/* Mobile slide-over sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Dismiss navigation overlay"
            className="fixed inset-0 bg-slate-950/50"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 w-[264px] max-w-[82vw] h-full shadow-2xl">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
