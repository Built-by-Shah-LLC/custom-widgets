'use client';

import { ReactNode, useId, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils/cn';
import { SettingsIcon } from '@/components/SettingsIcon';

export interface EditorTabDef {
  id: string;
  label: string;
  icon?: ReactNode;
}

export interface EditorTabMeta {
  title: string;
  subtitle: string;
}

/**
 * Shared chrome for the widget editors: header (back + title),
 * icon tab rail, settings panel (tab meta header + scrollable body +
 * save button bar), and the live preview pane. All tab state, config
 * contracts, save fetches, and preview mounts live in the caller.
 */
export function EditorShell({
  title,
  tabs,
  activeTab,
  onTabChange,
  tabMeta,
  saveLabel,
  saving,
  saved,
  onSave,
  saveHint,
  previewLabel,
  children,
  preview,
}: {
  title: string;
  tabs: EditorTabDef[];
  activeTab: string;
  onTabChange: (id: string) => void;
  tabMeta: Record<string, EditorTabMeta>;
  saveLabel: string;
  saving: boolean;
  saved: boolean;
  onSave: () => void;
  saveHint?: string;
  previewLabel: string;
  /** Settings-panel tab body (the caller renders the active tab). */
  children: ReactNode;
  /** Live preview pane content — the widget preview mount lives here. */
  preview: ReactNode;
}) {
  const meta = tabMeta[activeTab] ?? { title: '', subtitle: '' };
  const [mobileView, setMobileView] = useState<'edit' | 'preview'>('edit');
  const panelId = useId();

  return (
    <div className="widget-editor flex h-dvh min-w-0 flex-col bg-[var(--color-bg-secondary)] text-[var(--color-text-primary)]">
      {/* Header */}
      <div className="flex min-h-14 shrink-0 items-center gap-2 border-b border-[var(--color-border)] bg-[var(--color-bg-primary)] px-2 py-2 lg:gap-3 lg:px-4">
        <Link
          href="/"
          title="Back to Widgets"
          className="ui-control ui-focus-ring flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)]"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </Link>
        <h1 className="min-w-0 break-words text-base font-bold lg:text-lg">{title}</h1>
      </div>

      <div role="group" aria-label="Editor view" className="flex shrink-0 gap-2 border-b border-[var(--color-border)] bg-[var(--color-bg-primary)] px-3 py-2 lg:hidden">
        {(['edit', 'preview'] as const).map(view => (
          <button key={view} type="button" aria-pressed={mobileView === view}
            aria-controls={`${panelId}-${view}`} onClick={() => setMobileView(view)}
            data-active={mobileView === view ? 'true' : undefined}
            className="editor-nav-item ui-control ui-focus-ring h-11 min-w-0 flex-1 justify-center rounded-lg px-3 text-sm font-semibold">
            {view === 'edit' ? 'Edit' : 'Preview'}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Icon rail */}
        <nav aria-label="Editor sections" className={cn('shrink-0 grid-cols-4 gap-1 border-b border-[var(--color-border)] bg-[var(--color-bg-primary)] p-2 lg:flex lg:w-[72px] lg:flex-col lg:border-r lg:border-b-0', mobileView === 'edit' ? 'grid' : 'hidden')}>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              data-active={activeTab === t.id ? 'true' : undefined}
              aria-pressed={activeTab === t.id}
              className={cn(
                'editor-nav-item ui-control ui-focus-ring flex min-h-11 min-w-0 flex-col items-center gap-1 rounded-lg px-1 py-2 text-[11px] transition-colors lg:py-3',
                activeTab === t.id
                  ? ''
                  : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text-primary)]'
              )}
            >
              <span aria-hidden="true">{t.id === 'settings' ? <SettingsIcon className="h-5 w-5" /> : t.icon}</span>
              {t.label}
            </button>
          ))}
        </nav>

        {/* Settings panel */}
        <section id={`${panelId}-edit`} aria-label="Widget settings" className={cn('min-h-0 min-w-0 flex-1 flex-col bg-[var(--color-bg-primary)] lg:flex lg:w-[420px] lg:flex-none lg:border-r lg:border-[var(--color-border)]', mobileView === 'edit' ? 'flex' : 'hidden')}>
          <div className="editor-scroll min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-3 lg:p-5">
            <div className="mb-5">
              <h2 className="text-lg font-bold">{meta.title}</h2>
              <p className="mt-0.5 text-sm text-[var(--color-text-secondary)]">{meta.subtitle}</p>
            </div>

            <div key={activeTab} className="editor-tab-enter min-w-0">
              {children}
            </div>
          </div>

          <div className="shrink-0 border-t border-[var(--color-border)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:border-t-0 lg:p-4 lg:pb-7">
            <Button
              onClick={onSave}
              disabled={saving}
              fullWidth
              size="lg"
              iconLeft={
                <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z" />
                  <path d="M17 21v-8H7v8M7 3v5h8" />
                </svg>
              }
            >
              {saving ? 'Saving...' : saved ? 'Saved ✓' : saveLabel}
            </Button>
            {saveHint && (
              <p className="mt-2 text-center text-xs text-[var(--color-text-muted)]">{saveHint}</p>
            )}
          </div>
        </section>

        {/* Live preview */}
        <section id={`${panelId}-preview`} aria-label="Widget preview" className={cn('min-h-0 min-w-0 flex-1 flex-col bg-[var(--color-bg-secondary)] lg:flex', mobileView === 'preview' ? 'flex' : 'hidden')}>
          <div className="shrink-0 break-words px-3 pt-3 text-sm text-[var(--color-text-secondary)] lg:px-5 lg:pt-4">
            {previewLabel} <span className="text-[var(--color-text-muted)]">· live preview</span>
          </div>
          <div className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain">{preview}</div>
        </section>
      </div>
    </div>
  );
}
