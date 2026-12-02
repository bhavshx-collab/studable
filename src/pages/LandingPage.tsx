import React from 'react';
import {
  ArrowRight,
  Check,
  Compass,
  Lock,
  MessageSquare,
  Mic,
  Moon,
  Radio,
  ShieldCheck,
  Sun,
  Users,
  Video,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { useTheme } from '../utils/theme';

interface LandingPageProps {
  onStartConnecting: () => void;
  onLogin: () => void;
  onOpenAdminPreview?: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  onStartConnecting,
  onLogin,
  onOpenAdminPreview,
}) => {
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      {/* Slim Editorial Navigation */}
      <header className="sticky top-0 z-30 h-14 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 backdrop-blur">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[var(--accent)] text-white flex items-center justify-center font-display font-bold text-sm">
              S
            </div>
            <span className="font-display font-bold text-[15px] tracking-tight text-[var(--text-primary)]">
              Studable
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-7 text-sm text-[var(--text-secondary)]">
            <a href="#how-it-works" className="hover:text-[var(--text-primary)]">
              How it works
            </a>
            <a href="#modes" className="hover:text-[var(--text-primary)]">
              Modes
            </a>
            <a href="#safety" className="hover:text-[var(--text-primary)]">
              Trust &amp; Safety
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <Button variant="ghost" size="sm" onClick={onLogin}>
              Log in
            </Button>
            <Button size="sm" onClick={onStartConnecting}>
              Get started
            </Button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1">
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-14 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-secondary)]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                Live 1-on-1 networking for students &amp; professionals
              </div>

              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-[var(--text-primary)] leading-[1.12]">
                Real conversations with people who build, study, and care.
              </h1>

              <p className="text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed max-w-xl">
                Skip the noisy feeds. Browse verified peers in Discover or step straight into a
                live 1-on-1 text, voice, or video conversation matched by interests and goals.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button size="lg" onClick={onStartConnecting}>
                  Create account
                  <ArrowRight className="w-4 h-4" />
                </Button>
                <Button size="lg" variant="outline" onClick={onLogin}>
                  Sign in to workspace
                </Button>
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                  18+ community
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                  Mutual consent before media
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                  Zero public follower counts
                </span>
              </div>
            </div>

            {/* Product Preview Composition */}
            <div className="lg:col-span-6">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-md)] overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
                    <Radio className="w-3.5 h-3.5 text-[var(--accent)]" />
                    Connect Studio
                  </div>
                  <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px] font-medium">
                    <span className="px-2 py-0.5 text-[var(--text-muted)] flex items-center gap-1">
                      <MessageSquare className="w-3 h-3" /> Text
                    </span>
                    <span className="px-2 py-0.5 text-[var(--text-muted)] flex items-center gap-1">
                      <Mic className="w-3 h-3" /> Audio
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[var(--accent)] text-white flex items-center gap-1">
                      <Video className="w-3 h-3" /> Video
                    </span>
                  </div>
                </div>

                <div className="p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--text-muted)]">
                        Match Found
                      </p>
                      <p className="text-sm font-semibold text-[var(--text-primary)] mt-0.5">
                        Topic: Transitioning into AI Engineering
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success-border)]">
                      Shared Interest
                    </span>
                  </div>

                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 flex items-start gap-3.5">
                    <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200 flex items-center justify-center font-display font-semibold text-sm shrink-0">
                      AR
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-[var(--text-primary)]">
                          Ananya Rao
                        </p>
                        <span className="text-[11px] text-[var(--text-muted)]">English</span>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Applied ML Engineer · Working on retrieval &amp; evaluation tooling
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {['AI & ML', 'Python', 'System Design'].map((tag) => (
                          <span
                            key={tag}
                            className="px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1 text-xs text-[var(--text-muted)]">
                    <span>Both people confirm before audio/video starts</span>
                    <span className="font-medium text-[var(--accent)]">Accept Match →</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section
          id="how-it-works"
          className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 lg:py-20">
            <div className="max-w-xl mb-10">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                Workflow
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
                Designed around direct, intentional dialogue.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 divide-y md:divide-y-0 md:divide-x divide-[var(--border-subtle)]">
              {[
                {
                  step: '01',
                  title: 'Build a real profile',
                  body: 'List your role, skills, languages, and topics you enjoy exploring—from system architecture to first-time startups.',
                },
                {
                  step: '02',
                  title: 'Browse or match live',
                  body: 'Search registered members in Discover at your own pace, or enter Connect Live for real-time random or interest matching.',
                },
                {
                  step: '03',
                  title: 'Connect if it clicks',
                  body: 'Preview your mic and camera safely, talk on your terms, and send a Connection Request only when you want to stay in touch.',
                },
              ].map((item, idx) => (
                <div key={item.step} className={idx > 0 ? 'pt-6 md:pt-0 md:pl-8' : ''}>
                  <span className="font-mono text-xs font-semibold text-[var(--text-muted)]">
                    {item.step}
                  </span>
                  <h3 className="mt-2 text-base font-semibold text-[var(--text-primary)]">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed">
                    {item.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Ways to Connect */}
        <section id="modes" className="border-t border-[var(--border-subtle)]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 lg:py-20">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
              <div className="max-w-xl">
                <p className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                  Capabilities
                </p>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
                  Every way to meet peers, in one calm workspace.
                </h2>
              </div>
              <Button variant="outline" size="sm" onClick={onStartConnecting}>
                Start exploring
              </Button>
            </div>

            <div className="border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
              {[
                {
                  icon: <Video className="w-4 h-4 text-[var(--accent)]" />,
                  title: 'Text, Voice, or Peer-to-Peer Video',
                  detail: 'Live WebRTC studio',
                  description:
                    'Switch between low-friction text chats, clear audio calls, and WebRTC video calls with pre-call hardware checks and instant Next Person controls.',
                },
                {
                  icon: <Compass className="w-4 h-4 text-[var(--accent)]" />,
                  title: 'Authenticated Member Directory',
                  detail: 'Search & filter peers',
                  description:
                    'Filter real members by student or professional background, skills, interests, and availability before sending a tailored connection request.',
                },
                {
                  icon: <Users className="w-4 h-4 text-[var(--accent)]" />,
                  title: 'Persistent Connections & Private Messaging',
                  detail: 'Keep the conversation going',
                  description:
                    'Accepted peers unlock a dedicated 1-on-1 message thread with real-time delivery status, typing indicators, and notification alerts.',
                },
              ].map((row) => (
                <div
                  key={row.title}
                  className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-start gap-4"
                >
                  <div className="w-9 h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] flex items-center justify-center shrink-0">
                    {row.icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-base font-semibold text-[var(--text-primary)]">
                        {row.title}
                      </h3>
                      <span className="text-xs font-medium text-[var(--text-muted)]">
                        {row.detail}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm text-[var(--text-secondary)] leading-relaxed max-w-3xl">
                      {row.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Trust & Safety */}
        <section
          id="safety"
          className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
              <div className="lg:col-span-5">
                <p className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
                  Trust &amp; Privacy
                </p>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
                  Guardrails you do not have to think twice about.
                </h2>
                <p className="mt-3 text-sm text-[var(--text-secondary)] leading-relaxed">
                  Real conversations require psychological safety. Studable enforces clear boundaries
                  from registration through live video calls.
                </p>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  {
                    icon: <ShieldCheck className="w-4 h-4 text-[var(--success)]" />,
                    title: 'Mutual consent matching',
                    desc: 'Media streams stay paused until both participants review the topic and accept.',
                  },
                  {
                    icon: <Lock className="w-4 h-4 text-[var(--accent)]" />,
                    title: 'No public visibility traps',
                    desc: 'Toggle random discovery and online presence anytime directly from Settings.',
                  },
                  {
                    icon: <Users className="w-4 h-4 text-[var(--text-primary)]" />,
                    title: '18+ verified registration',
                    desc: 'Designed exclusively for university students, researchers, and working adults.',
                  },
                  {
                    icon: <Radio className="w-4 h-4 text-[var(--danger)]" />,
                    title: 'One-click Block & Report',
                    desc: 'Immediately ends an active conversation, blocks future matching, and notifies moderation.',
                  },
                ].map((item) => (
                  <div
                    key={item.title}
                    className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                      {item.icon}
                      {item.title}
                    </div>
                    <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="border-t border-[var(--border-subtle)]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                Ready for a better conversation?
              </h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Set up your profile in under two minutes and meet peers live.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Button variant="outline" onClick={onLogin}>
                Log in
              </Button>
              <Button onClick={onStartConnecting}>
                Join Studable
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[var(--text-muted)]">
          <div className="flex items-center gap-2">
            <span className="font-display font-semibold text-[var(--text-primary)]">Studable</span>
            <span>· Academic &amp; Professional Networking</span>
          </div>
          <div className="flex items-center gap-5">
            {onOpenAdminPreview && (
              <button
                type="button"
                onClick={onOpenAdminPreview}
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                Moderation Console
              </button>
            )}
            <span>© {new Date().getFullYear()} Studable</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
