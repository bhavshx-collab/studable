import React, { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowDownRight,
  ArrowRight,
  Menu,
  Mic,
  MessageSquare,
  Moon,
  Sun,
  Video,
  X,
} from 'lucide-react';
import heroPhoto from '../assets/images/editorial_hero.jpg';
import conversationPhoto from '../assets/images/editorial_conversation.jpg';
import communityPhoto from '../assets/images/editorial_community.jpg';
import { StudableLogo } from '../components/brand/StudableLogo';
import { useTheme } from '../utils/theme';

interface LandingPageProps {
  onStartConnecting: () => void;
  onLogin: () => void;
  onOpenAdminPreview?: () => void;
}

type PreviewTab = 'discover' | 'connect' | 'conversations';

const EASE_SWISS: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const LandingPage: React.FC<LandingPageProps> = ({
  onStartConnecting,
  onLogin,
  onOpenAdminPreview,
}) => {
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activePreview, setActivePreview] = useState<PreviewTab>('discover');
  const shouldReduceMotion = useReducedMotion();

  const revealMotion = shouldReduceMotion
    ? {}
    : {
        initial: { opacity: 0, y: 12 },
        whileInView: { opacity: 1, y: 0 },
        viewport: { once: true, amount: 0.2 },
        transition: { duration: 0.45, ease: EASE_SWISS },
      };

  const heroMotion = shouldReduceMotion
    ? {}
    : {
        initial: { opacity: 0, y: 12 },
        animate: { opacity: 1, y: 0 },
        transition: { duration: 0.5, ease: EASE_SWISS },
      };

  return (
    <div className="min-h-screen bg-[var(--editorial-bg)] text-[var(--editorial-ink)] font-inter selection:bg-[var(--editorial-cobalt)] selection:text-white flex flex-col">
      {/* Minimal Branded Navigation */}
      <header className="sticky top-0 z-40 border-b border-[var(--editorial-border)] bg-[var(--editorial-bg)]/95 backdrop-blur-sm">
        <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 h-15 flex items-center justify-between gap-6">
          <a
            href="#top"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)]"
          >
            <StudableLogo size="md" />
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-8 text-[13px] font-medium text-[var(--editorial-ink-muted)]"
          >
            <a
              href="#how-it-works"
              className="hover:text-[var(--editorial-ink)] transition-colors"
            >
              How it works
            </a>
            <a
              href="#inside-beyondpeer"
              className="hover:text-[var(--editorial-ink)] transition-colors"
            >
              Product
            </a>
            <a
              href="#safety"
              className="hover:text-[var(--editorial-ink)] transition-colors"
            >
              Safety
            </a>
          </nav>

          <div className="hidden md:flex items-center gap-3">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              title={theme === 'dark' ? 'Warm paper light mode' : 'Charcoal dark mode'}
              className="w-9 h-9 inline-flex items-center justify-center border border-[var(--editorial-border)] hover:border-[var(--editorial-border-strong)] text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)]"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onLogin}
              className="px-3.5 h-9 text-[13px] font-medium text-[var(--editorial-ink)] hover:text-[var(--editorial-cobalt)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)]"
            >
              Sign in
            </button>

            <button
              type="button"
              onClick={onStartConnecting}
              className="group px-4 h-9 bg-[var(--editorial-cobalt)] hover:bg-[var(--editorial-cobalt-hover)] text-white text-[13px] font-swiss font-medium tracking-[-0.01em] inline-flex items-center gap-2 cursor-pointer active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--editorial-bg)]"
            >
              Find your people
              <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
            </button>
          </div>

          {/* Mobile Controls */}
          <div className="flex md:hidden items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              className="w-9 h-9 inline-flex items-center justify-center border border-[var(--editorial-border)] text-[var(--editorial-ink)] cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileMenuOpen}
              className="w-9 h-9 inline-flex items-center justify-center border border-[var(--editorial-border)] text-[var(--editorial-ink)] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Menu Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-[var(--editorial-border)] bg-[var(--editorial-bg)] px-5 py-4 space-y-4">
            <div className="flex flex-col space-y-2.5 text-sm font-medium text-[var(--editorial-ink)]">
              <a
                href="#how-it-works"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1.5 border-b border-[var(--editorial-border)]"
              >
                How it works
              </a>
              <a
                href="#inside-beyondpeer"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1.5 border-b border-[var(--editorial-border)]"
              >
                Product
              </a>
              <a
                href="#safety"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1.5 border-b border-[var(--editorial-border)]"
              >
                Safety
              </a>
            </div>
            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onStartConnecting();
                }}
                className="w-full h-11 bg-[var(--editorial-cobalt)] text-white font-swiss font-medium text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                Find your people
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onLogin();
                }}
                className="w-full h-10 border border-[var(--editorial-border-strong)] text-sm font-medium text-[var(--editorial-ink)] cursor-pointer"
              >
                Sign in
              </button>
            </div>
          </div>
        )}
      </header>

      <main id="top" className="flex-1">
        {/* 1. Bold Editorial Hero */}
        <section className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 pt-8 pb-11 lg:pt-12 lg:pb-16">
            <motion.div
              {...heroMotion}
              className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start"
            >
              {/* Left Typographic Column */}
              <div className="lg:col-span-7 space-y-6 lg:pr-6">
                <div className="flex items-center gap-3 text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  <span>00</span>
                  <span className="w-8 h-px bg-[var(--editorial-border-strong)]" />
                  <span>For students &amp; professionals</span>
                </div>

                <h1 className="font-swiss font-semibold text-[clamp(2.5rem,5.4vw,4.95rem)] leading-[0.98] tracking-[-0.035em] text-[var(--editorial-ink)]">
                  The world is full of people.{' '}
                  <span className="font-editorial italic font-normal text-[1.06em] tracking-[-0.015em] text-[var(--editorial-cobalt)] block sm:inline">
                    Find yours.
                  </span>
                </h1>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 pt-4 border-t border-[var(--editorial-border)]">
                  <p className="sm:col-span-7 text-base sm:text-[17px] leading-[1.6] text-[var(--editorial-ink-muted)]">
                    Beyond connections. Beyond boundaries. A real-time networking platform where
                    students and professionals meet, exchange ideas and discover opportunities.
                  </p>

                  <div className="sm:col-span-5 flex flex-col items-start gap-3">
                    <button
                      type="button"
                      onClick={onStartConnecting}
                      className="group w-full sm:w-auto px-6 h-12 bg-[var(--editorial-cobalt)] hover:bg-[var(--editorial-cobalt-hover)] text-white font-swiss font-medium text-sm tracking-[-0.01em] inline-flex items-center justify-center gap-2.5 cursor-pointer active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--editorial-bg)]"
                    >
                      Find your people
                      <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                    </button>

                    <a
                      href="#how-it-works"
                      className="group inline-flex items-center gap-1.5 text-sm font-swiss font-medium text-[var(--editorial-ink)] hover:text-[var(--editorial-cobalt)] py-1 border-b border-[var(--editorial-border-strong)] hover:border-[var(--editorial-cobalt)]"
                    >
                      Explore how it works
                      <ArrowDownRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:translate-y-0.5" />
                    </a>
                  </div>
                </div>
              </div>

              {/* Right Editorial Photograph */}
              <div className="lg:col-span-5">
                <figure className="group space-y-2">
                  <div className="aspect-[4/3] lg:aspect-[5/4] overflow-hidden bg-[var(--editorial-surface)] border border-[var(--editorial-border)]">
                    <img
                      src={heroPhoto}
                      alt="Two people having an open conversation with a notebook beside a sunlit window"
                      loading="eager"
                      decoding="async"
                      fetchPriority="high"
                      className="w-full h-full object-cover object-center transition-transform duration-700 ease-out group-hover:scale-[1.02] motion-reduce:transform-none"
                    />
                  </div>
                  <figcaption className="flex items-center justify-between text-[11px] font-swiss uppercase tracking-[0.08em] text-[var(--editorial-ink-subtle)]">
                    <span>Fig. 01 — Real conversation, person to person</span>
                    <span>Shared Curiosity</span>
                  </figcaption>
                </figure>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 2. Human Connection & Problem Statement */}
        <section className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-12 lg:py-16">
            <motion.div
              {...revealMotion}
              className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start"
            >
              <div className="lg:col-span-4 space-y-4">
                <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  01 / Why BeyondPeer Exists
                </div>

                <figure className="group space-y-2">
                  <div className="aspect-[4/5] sm:aspect-[3/4] overflow-hidden bg-[var(--editorial-surface)] border border-[var(--editorial-border)]">
                    <img
                      src={communityPhoto}
                      alt="Two people walking together through a sunlit courtyard talking naturally"
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover object-top transition-transform duration-700 ease-out group-hover:scale-[1.02] motion-reduce:transform-none"
                    />
                  </div>
                  <figcaption className="text-[11px] font-swiss uppercase tracking-[0.08em] text-[var(--editorial-ink-subtle)]">
                    Fig. 02 — Good conversations change where you go next
                  </figcaption>
                </figure>
              </div>

              <div className="lg:col-span-8 lg:pl-6 space-y-6">
                <h2 className="font-swiss font-semibold text-[clamp(1.8rem,3.4vw,2.9rem)] leading-[1.08] tracking-[-0.03em] text-[var(--editorial-ink)]">
                  Most platforms give you an audience.{' '}
                  <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                    Very few give you a conversation.
                  </span>
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-5 border-t border-[var(--editorial-border)] text-[15px] leading-[1.68] text-[var(--editorial-ink-muted)]">
                  <p>
                    It has never been easier to follow thousands of people, yet harder to actually
                    sit down and talk with one person who shares what you care about—whether
                    you are figuring out your next career step or exploring a subject deeply.
                  </p>
                  <p>
                    BeyondPeer replaces endless scrolling with calm, direct conversation. Instead of
                    posting for attention, you find thoughtful peers and talk face to face, by
                    voice, or over message when you both want to listen.
                  </p>
                </div>

                <div className="pt-5 border-t border-[var(--editorial-border)] grid grid-cols-1 sm:grid-cols-3 gap-6">
                  <div>
                    <p className="font-swiss font-medium text-xs uppercase tracking-[0.1em] text-[var(--editorial-cobalt)]">
                      No noise
                    </p>
                    <p className="mt-1.5 text-sm text-[var(--editorial-ink-muted)] leading-relaxed">
                      Your attention stays on the person across from you, not an algorithmic feed.
                    </p>
                  </div>
                  <div>
                    <p className="font-swiss font-medium text-xs uppercase tracking-[0.1em] text-[var(--editorial-cobalt)]">
                      Honest context
                    </p>
                    <p className="mt-1.5 text-sm text-[var(--editorial-ink-muted)] leading-relaxed">
                      See what someone is studying, building, or happy to mentor on—without follower counts.
                    </p>
                  </div>
                  <div>
                    <p className="font-swiss font-medium text-xs uppercase tracking-[0.1em] text-[var(--editorial-cobalt)]">
                      Career &amp; craft
                    </p>
                    <p className="mt-1.5 text-sm text-[var(--editorial-ink-muted)] leading-relaxed">
                      Ask real questions to people working in fields you want to understand better.
                    </p>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 3. Discover, Connect & Build Relationships */}
        <section id="how-it-works" className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-12 lg:py-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-8 border-b border-[var(--editorial-border)] items-end">
              <div className="lg:col-span-7 space-y-2.5">
                <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  02 / How BeyondPeer Works
                </div>
                <h2 className="font-swiss font-semibold text-[clamp(1.8rem,3.3vw,2.85rem)] leading-[1.08] tracking-[-0.03em]">
                  Three simple steps from{' '}
                  <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                    strangers to peers.
                  </span>
                </h2>
              </div>
              <p className="lg:col-span-5 text-[15px] leading-[1.65] text-[var(--editorial-ink-muted)]">
                Explore profiles at your own pace, or step straight into a live conversation with
                someone who wants to talk right now.
              </p>
            </div>

            <div className="divide-y divide-[var(--editorial-border)]">
              {[
                {
                  index: '01',
                  eyebrow: 'Find peers',
                  title: 'Discover',
                  summary:
                    'Browse real people by what they study, work on, or care about. Reach out to someone whose curiosity or career path speaks to yours.',
                  points: [
                    'Search across students, builders, founders, and mentors',
                    'Read what someone is working on before saying hello',
                  ],
                },
                {
                  index: '02',
                  eyebrow: 'Talk live',
                  title: 'Connect',
                  summary:
                    'When you are free to talk, join Connect Live to be paired one-on-one—either spontaneously or around a shared interest or question.',
                  points: [
                    'Pick text, voice, or video depending on your mood',
                    'Both people see the topic and accept before entering',
                  ],
                },
                {
                  index: '03',
                  eyebrow: 'Keep talking',
                  title: 'Build Relationships',
                  summary:
                    'Good conversations shouldn’t end when a call finishes. Send a connection request anytime to keep exchanging advice, feedback, and ideas.',
                  points: [
                    'Stay in touch through quiet one-on-one messages',
                    'Grow an honest circle across schools and industries',
                  ],
                },
              ].map((step) => (
                <motion.article
                  key={step.index}
                  {...revealMotion}
                  className="py-8 lg:py-9 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-10 items-start"
                >
                  <div className="lg:col-span-4 flex items-baseline gap-4">
                    <span className="font-editorial italic text-4xl sm:text-5xl text-[var(--editorial-cobalt)] leading-none">
                      {step.index}
                    </span>
                    <div>
                      <p className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-subtle)]">
                        {step.eyebrow}
                      </p>
                      <h3 className="font-swiss font-semibold text-2xl sm:text-[26px] tracking-[-0.025em] text-[var(--editorial-ink)] mt-0.5">
                        {step.title}
                      </h3>
                    </div>
                  </div>

                  <p className="lg:col-span-5 text-[15px] leading-[1.68] text-[var(--editorial-ink-muted)]">
                    {step.summary}
                  </p>

                  <ul className="lg:col-span-3 space-y-2 text-[13px] text-[var(--editorial-ink)] border-l border-[var(--editorial-border)] pl-4">
                    {step.points.map((point) => (
                      <li key={point} className="leading-relaxed">
                        {point}
                      </li>
                    ))}
                  </ul>
                </motion.article>
              ))}
            </div>
          </div>
        </section>

        {/* 4. Actual BeyondPeer Interface Previews (Interactive Showcase) */}
        <section id="inside-beyondpeer" className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-12 lg:py-16">
            <motion.div {...revealMotion} className="space-y-8">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
                <div className="lg:col-span-6 space-y-2">
                  <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                    03 / Inside BeyondPeer
                  </div>
                  <h2 className="font-swiss font-semibold text-[clamp(1.75rem,3.1vw,2.6rem)] leading-[1.08] tracking-[-0.03em]">
                    A calm space built around{' '}
                    <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                      listening.
                    </span>
                  </h2>
                </div>

                {/* Swiss Tab Switcher */}
                <div className="lg:col-span-6 flex flex-wrap lg:justify-end gap-2">
                  {(
                    [
                      { id: 'discover', label: '01 · Discover' },
                      { id: 'connect', label: '02 · Live Matching' },
                      { id: 'conversations', label: '03 · Conversations' },
                    ] as { id: PreviewTab; label: string }[]
                  ).map((tab) => {
                    const active = activePreview === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActivePreview(tab.id)}
                        aria-pressed={active}
                        className={`px-4 h-9 text-xs font-swiss font-medium tracking-[0.02em] border cursor-pointer transition-colors ${
                          active
                            ? 'bg-[var(--editorial-ink)] text-[var(--editorial-bg)] border-[var(--editorial-ink)]'
                            : 'bg-transparent text-[var(--editorial-ink-muted)] border-[var(--editorial-border)] hover:border-[var(--editorial-border-strong)] hover:text-[var(--editorial-ink)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Framed Architectural Preview Stage */}
              <div className="grid grid-cols-1 lg:grid-cols-12 border border-[var(--editorial-border)] bg-[var(--editorial-surface)]">
                {/* Left Context Caption */}
                <div className="lg:col-span-4 p-6 sm:p-8 border-b lg:border-b-0 lg:border-r border-[var(--editorial-border)] flex flex-col justify-between gap-6">
                  <div className="space-y-3">
                    <span className="text-[11px] font-swiss uppercase tracking-[0.12em] text-[var(--editorial-cobalt)]">
                      Illustrative workspace preview
                    </span>
                    <h3 className="font-swiss font-semibold text-xl text-[var(--editorial-ink)]">
                      {activePreview === 'discover' && 'Browse real people by interests and craft'}
                      {activePreview === 'connect' && 'Pair live around a topic you choose'}
                      {activePreview === 'conversations' && 'Talk without distraction, and stay connected'}
                    </h3>
                    <p className="text-sm leading-relaxed text-[var(--editorial-ink-muted)]">
                      {activePreview === 'discover' &&
                        'Filter between students and working professionals, check who is open to talking right now, and read what someone cares about before saying hello.'}
                      {activePreview === 'connect' &&
                        'Choose text, voice, or video, check your microphone and camera beforehand, and review every match proposal together before a call opens.'}
                      {activePreview === 'conversations' &&
                        'Whether inside a live video call or a quiet text thread, you can ask questions, send a connection request, or politely step away at any moment.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={onStartConnecting}
                    className="group self-start inline-flex items-center gap-2 text-xs font-swiss font-medium uppercase tracking-[0.08em] text-[var(--editorial-ink)] hover:text-[var(--editorial-cobalt)] cursor-pointer"
                  >
                    Try BeyondPeer yourself
                    <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                  </button>
                </div>

                {/* Right Authentic UI Frame */}
                <div className="lg:col-span-8 p-5 sm:p-8 bg-[var(--editorial-bg)]">
                  {activePreview === 'discover' && (
                    <div className="border border-[var(--editorial-border)] bg-[var(--editorial-bg)] divide-y divide-[var(--editorial-border)]">
                      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-[var(--editorial-surface)]">
                        <span className="font-swiss text-xs font-medium text-[var(--editorial-ink)]">
                          Discover · Directory Filters
                        </span>
                        <div className="flex items-center gap-1.5 text-[11px] font-swiss">
                          <span className="px-2 py-0.5 border border-[var(--editorial-ink)] text-[var(--editorial-ink)]">
                            All
                          </span>
                          <span className="px-2 py-0.5 border border-[var(--editorial-border)] text-[var(--editorial-ink-muted)]">
                            Students
                          </span>
                          <span className="px-2 py-0.5 border border-[var(--editorial-border)] text-[var(--editorial-ink-muted)]">
                            Professionals
                          </span>
                        </div>
                      </div>

                      {[
                        {
                          initials: 'MK',
                          name: 'Meera Krishnan',
                          role: 'Industrial Design Student · Portfolio & systems thinking',
                          tags: ['Design', 'Education', 'Research'],
                          action: 'View Profile',
                        },
                        {
                          initials: 'DL',
                          name: 'Daniel Lindqvist',
                          role: 'Staff Backend Engineer · Happy to talk architecture & early careers',
                          tags: ['Programming', 'Career Development'],
                          action: 'Connect',
                        },
                      ].map((row) => (
                        <div
                          key={row.name}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="flex items-start gap-3">
                            <div className="w-9 h-9 border border-[var(--editorial-border-strong)] bg-[var(--editorial-surface)] flex items-center justify-center font-swiss text-xs font-semibold shrink-0">
                              {row.initials}
                            </div>
                            <div className="space-y-1">
                              <p className="font-swiss font-semibold text-sm text-[var(--editorial-ink)]">
                                {row.name}
                              </p>
                              <p className="text-xs text-[var(--editorial-ink-muted)]">
                                {row.role}
                              </p>
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {row.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="px-2 py-0.5 text-[11px] border border-[var(--editorial-border)] text-[var(--editorial-ink-muted)]"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                          <span className="self-start sm:self-center px-3 py-1.5 text-xs font-swiss font-medium border border-[var(--editorial-border-strong)] text-[var(--editorial-ink)] shrink-0">
                            {row.action}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {activePreview === 'connect' && (
                    <div className="border border-[var(--editorial-border)] bg-[var(--editorial-bg)]">
                      <div className="px-4 py-3 border-b border-[var(--editorial-border)] bg-[var(--editorial-surface)] flex flex-wrap items-center justify-between gap-3">
                        <span className="font-swiss text-xs font-medium text-[var(--editorial-ink)]">
                          Connect Live · Match Proposal
                        </span>
                        <div className="flex items-center gap-2 text-[11px] font-swiss text-[var(--editorial-ink-muted)]">
                          <span className="inline-flex items-center gap-1">
                            <MessageSquare className="w-3 h-3" /> Text
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Mic className="w-3 h-3" /> Audio
                          </span>
                          <span className="inline-flex items-center gap-1 text-[var(--editorial-cobalt)] font-semibold">
                            <Video className="w-3 h-3" /> Video
                          </span>
                        </div>
                      </div>

                      <div className="p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--editorial-border)]">
                          <div>
                            <p className="text-[11px] font-swiss uppercase tracking-[0.1em] text-[var(--editorial-cobalt)]">
                              Topic matched
                            </p>
                            <p className="font-swiss font-semibold text-base text-[var(--editorial-ink)] mt-0.5">
                              Switching from academia into applied product engineering
                            </p>
                          </div>
                        </div>

                        <div className="flex items-start gap-3.5">
                          <div className="w-10 h-10 border border-[var(--editorial-border-strong)] bg-[var(--editorial-surface)] flex items-center justify-center font-swiss text-xs font-semibold shrink-0">
                            SO
                          </div>
                          <div className="space-y-1">
                            <p className="font-swiss font-semibold text-sm text-[var(--editorial-ink)]">
                              Soraia Oliveira · Mentor
                            </p>
                            <p className="text-xs text-[var(--editorial-ink-muted)] leading-relaxed">
                              Former physics researcher now leading developer tools teams. Always glad
                              to compare notes on career transitions.
                            </p>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-[var(--editorial-border)] flex flex-wrap items-center justify-between gap-3 text-xs">
                          <span className="text-[var(--editorial-ink-subtle)]">
                            Camera &amp; mic stay paused until both people accept
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="px-3 py-1.5 border border-[var(--editorial-border-strong)] font-swiss text-[var(--editorial-ink)]">
                              Pass
                            </span>
                            <span className="px-3.5 py-1.5 bg-[var(--editorial-cobalt)] text-white font-swiss font-medium">
                              Accept Match
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {activePreview === 'conversations' && (
                    <div className="border border-[var(--editorial-border)] bg-[var(--editorial-bg)]">
                      <div className="px-4 py-3 border-b border-[var(--editorial-border)] bg-[var(--editorial-surface)] flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 border border-[var(--editorial-border-strong)] bg-[var(--editorial-bg)] flex items-center justify-center font-swiss text-[11px] font-semibold">
                            AR
                          </div>
                          <div>
                            <p className="font-swiss font-semibold text-xs text-[var(--editorial-ink)]">
                              Arjun Raman
                            </p>
                            <p className="text-[11px] text-[var(--editorial-ink-subtle)]">
                              Topic: First-year design &amp; engineering internships
                            </p>
                          </div>
                        </div>
                        <span className="px-2.5 py-1 border border-[var(--editorial-border-strong)] text-[11px] font-swiss font-medium">
                          Connect
                        </span>
                      </div>

                      <div className="p-5 space-y-3 text-xs sm:text-[13px]">
                        <div className="max-w-md border border-[var(--editorial-border)] bg-[var(--editorial-surface)] p-3 text-[var(--editorial-ink)] leading-relaxed">
                          When you moved from personal class projects to applying for teams, what made
                          your portfolio stand out most?
                        </div>
                        <div className="max-w-md ml-auto bg-[var(--editorial-cobalt)] text-white p-3 leading-relaxed">
                          Writing honestly about one messy trade-off I actually had to solve—way more
                          than polishing ten screenshots. Happy to look over yours if you want.
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 5. Text, Audio & Video Communication */}
        <section id="communication" className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-12 lg:py-16">
            <motion.div
              {...revealMotion}
              className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start"
            >
              <div className="lg:col-span-6 space-y-6">
                <div className="space-y-2.5">
                  <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                    04 / How You Talk
                  </div>
                  <h2 className="font-swiss font-semibold text-[clamp(1.8rem,3.3vw,2.75rem)] leading-[1.08] tracking-[-0.03em]">
                    Talk in the way that fits{' '}
                    <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                      the moment.
                    </span>
                  </h2>
                  <p className="text-[15px] leading-[1.65] text-[var(--editorial-ink-muted)] max-w-xl">
                    Some ideas are easier to write out thoughtfully; others flow faster over a voice
                    or video conversation. Move cleanly between all three.
                  </p>
                </div>

                <div className="border-t border-[var(--editorial-border)] divide-y divide-[var(--editorial-border)]">
                  {[
                    {
                      mode: 'Text Chat',
                      tag: 'Quiet & thoughtful',
                      desc: 'Start with written messages when you want space to think, share links, or chat from a library or commute.',
                    },
                    {
                      mode: 'Audio Call',
                      tag: 'Voice without camera pressure',
                      desc: 'Check your microphone before entering, then talk directly by voice without needing to be on video.',
                    },
                    {
                      mode: 'Video Call',
                      tag: 'Face to face',
                      desc: 'Preview your camera first, keep live text chat open alongside the call, and mute or step away cleanly whenever you want.',
                    },
                  ].map((item) => (
                    <div
                      key={item.mode}
                      className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4 items-baseline"
                    >
                      <div className="sm:col-span-4">
                        <h3 className="font-swiss font-semibold text-base text-[var(--editorial-ink)]">
                          {item.mode}
                        </h3>
                        <span className="text-[11px] font-swiss uppercase tracking-[0.1em] text-[var(--editorial-cobalt)]">
                          {item.tag}
                        </span>
                      </div>
                      <p className="sm:col-span-8 text-sm leading-relaxed text-[var(--editorial-ink-muted)]">
                        {item.desc}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-6">
                <figure className="group space-y-2">
                  <div className="aspect-[4/3] overflow-hidden bg-[var(--editorial-surface)] border border-[var(--editorial-border)]">
                    <img
                      src={conversationPhoto}
                      alt="A designer smiling naturally during a calm conversation from a desk"
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover object-center transition-transform duration-700 ease-out group-hover:scale-[1.02] motion-reduce:transform-none"
                    />
                  </div>
                  <figcaption className="flex items-center justify-between text-[11px] font-swiss uppercase tracking-[0.08em] text-[var(--editorial-ink-subtle)]">
                    <span>Fig. 03 — Text, voice, or video on your terms</span>
                    <span>Preview First</span>
                  </figcaption>
                </figure>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 6. Trust, Privacy & Safety */}
        <section id="safety" className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-12 lg:py-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
              <div className="lg:col-span-5 space-y-3">
                <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  05 / Safety &amp; Privacy
                </div>
                <h2 className="font-swiss font-semibold text-[clamp(1.8rem,3.2vw,2.65rem)] leading-[1.08] tracking-[-0.03em]">
                  Respectful conversations{' '}
                  <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                    require clear control.
                  </span>
                </h2>
                <p className="text-[15px] leading-[1.65] text-[var(--editorial-ink-muted)]">
                  Meeting someone new online only works when boundaries are obvious and always
                  within reach.
                </p>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 border-t sm:border-t-0 border-[var(--editorial-border)]">
                {[
                  {
                    title: 'Both people confirm first',
                    body: 'Every live match shows who you are pairing with and your topic. A room opens only when both sides choose to join.',
                  },
                  {
                    title: 'Check your mic and camera early',
                    body: 'Audio and video previews run on your device before you join the queue, so there are never sudden camera surprises.',
                  },
                  {
                    title: 'Leave, block, or report immediately',
                    body: 'If a conversation isn’t right, you can end it, move on to someone else, block future matches, or send a report in one step.',
                  },
                  {
                    title: 'Decide how you are found',
                    body: 'Turn random matching discovery or online status visibility on or off anytime inside your Settings.',
                  },
                ].map((item, idx) => (
                  <div
                    key={item.title}
                    className={`py-5 sm:px-6 border-b border-[var(--editorial-border)] ${
                      idx % 2 === 1 ? 'sm:border-l' : ''
                    } ${idx < 2 ? 'sm:border-t' : ''}`}
                  >
                    <span className="text-[11px] font-swiss uppercase tracking-[0.12em] text-[var(--editorial-cobalt)]">
                      0{idx + 1}
                    </span>
                    <h3 className="mt-1.5 font-swiss font-semibold text-base text-[var(--editorial-ink)]">
                      {item.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-[var(--editorial-ink-muted)]">
                      {item.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 7. Strong Closing CTA */}
        <section className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-14 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
              <div className="lg:col-span-8 space-y-3">
                <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  06 / Begin
                </div>
                <h2 className="font-swiss font-semibold text-[clamp(2.35rem,4.9vw,4.35rem)] leading-[1] tracking-[-0.035em] text-[var(--editorial-ink)]">
                  Less scrolling.{' '}
                  <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)] block sm:inline">
                    More connecting.
                  </span>
                </h2>
              </div>

              <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col items-start lg:items-end gap-3">
                <button
                  type="button"
                  onClick={onStartConnecting}
                  className="group px-7 h-12 bg-[var(--editorial-cobalt)] hover:bg-[var(--editorial-cobalt-hover)] text-white font-swiss font-medium text-sm tracking-[-0.01em] inline-flex items-center gap-2.5 cursor-pointer active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--editorial-bg)]"
                >
                  Find your people
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>
                <button
                  type="button"
                  onClick={onLogin}
                  className="text-sm font-swiss font-medium text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)] py-1 cursor-pointer"
                >
                  Already have an account? Sign in →
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="bg-[var(--editorial-bg)] py-6">
        <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[var(--editorial-ink-subtle)]">
          <div className="flex items-center gap-3">
            <StudableLogo size="sm" />
            <span>·</span>
            <span>Beyond connections. Beyond boundaries.</span>
          </div>

          <div className="flex items-center gap-5">
            {onOpenAdminPreview && (
              <button
                type="button"
                onClick={onOpenAdminPreview}
                className="hover:text-[var(--editorial-ink)] cursor-pointer"
              >
                Moderation
              </button>
            )}
            <a href="#how-it-works" className="hover:text-[var(--editorial-ink)]">
              How it works
            </a>
            <a href="#inside-beyondpeer" className="hover:text-[var(--editorial-ink)]">
              Product
            </a>
            <a href="#safety" className="hover:text-[var(--editorial-ink)]">
              Safety
            </a>
            <span>© {new Date().getFullYear()} BeyondPeer</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
