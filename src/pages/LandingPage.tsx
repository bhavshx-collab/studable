import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowDownRight,
  ArrowRight,
  Menu,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import heroPhoto from '../assets/images/editorial_hero.jpg';
import conversationPhoto from '../assets/images/editorial_conversation.jpg';
import communityPhoto from '../assets/images/editorial_community.jpg';
import { useTheme } from '../utils/theme';

interface LandingPageProps {
  onStartConnecting: () => void;
  onLogin: () => void;
  onOpenAdminPreview?: () => void;
}

const EASE_SWISS: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const LandingPage: React.FC<LandingPageProps> = ({
  onStartConnecting,
  onLogin,
  onOpenAdminPreview,
}) => {
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="min-h-screen bg-[var(--editorial-bg)] text-[var(--editorial-ink)] font-inter selection:bg-[var(--editorial-cobalt)] selection:text-white flex flex-col">
      {/* Minimal Branded Navigation */}
      <header className="sticky top-0 z-40 border-b border-[var(--editorial-border)] bg-[var(--editorial-bg)]/95 backdrop-blur-sm">
        <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 h-16 flex items-center justify-between gap-6">
          <a
            href="#top"
            className="inline-flex items-center gap-2.5 text-[var(--editorial-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)]"
          >
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 bg-[var(--editorial-cobalt)] inline-block"
            />
            <span className="font-swiss font-semibold text-base tracking-[-0.03em]">
              Studable
            </span>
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
              href="#communication"
              className="hover:text-[var(--editorial-ink)] transition-colors"
            >
              Conversations
            </a>
            <a
              href="#safety"
              className="hover:text-[var(--editorial-ink)] transition-colors"
            >
              Safety &amp; Privacy
            </a>
          </nav>

          <div className="hidden md:flex items-center gap-3">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              title={theme === 'dark' ? 'Warm paper light mode' : 'Charcoal dark mode'}
              className="w-9 h-9 inline-flex items-center justify-center border border-[var(--editorial-border)] hover:border-[var(--editorial-border-strong)] text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)] cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onLogin}
              className="px-3.5 h-9 text-[13px] font-medium text-[var(--editorial-ink)] hover:text-[var(--editorial-cobalt)] cursor-pointer"
            >
              Sign in
            </button>

            <button
              type="button"
              onClick={onStartConnecting}
              className="px-4 h-9 bg-[var(--editorial-cobalt)] hover:bg-[var(--editorial-cobalt-hover)] text-white text-[13px] font-swiss font-medium tracking-[-0.01em] inline-flex items-center gap-2 cursor-pointer"
            >
              Find your people
              <ArrowRight className="w-3.5 h-3.5" />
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
          <div className="md:hidden border-t border-[var(--editorial-border)] bg-[var(--editorial-bg)] px-5 py-5 space-y-4">
            <div className="flex flex-col space-y-3 text-sm font-medium text-[var(--editorial-ink)]">
              <a
                href="#how-it-works"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1 border-b border-[var(--editorial-border)]"
              >
                How it works
              </a>
              <a
                href="#communication"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1 border-b border-[var(--editorial-border)]"
              >
                Conversations
              </a>
              <a
                href="#safety"
                onClick={() => setMobileMenuOpen(false)}
                className="py-1 border-b border-[var(--editorial-border)]"
              >
                Safety &amp; Privacy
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
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 pt-10 pb-14 lg:pt-16 lg:pb-20">
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease: EASE_SWISS }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start"
            >
              {/* Left Typographic Column */}
              <div className="lg:col-span-7 space-y-7 lg:pr-6">
                <div className="flex items-center gap-3 text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  <span>00</span>
                  <span className="w-8 h-px bg-[var(--editorial-border-strong)]" />
                  <span>Students &amp; Professionals · Direct Dialogue</span>
                </div>

                <h1 className="font-swiss font-semibold text-[clamp(2.6rem,5.6vw,5.15rem)] leading-[0.98] tracking-[-0.035em] text-[var(--editorial-ink)]">
                  The world is full of people.{' '}
                  <span className="font-editorial italic font-normal text-[1.06em] tracking-[-0.015em] text-[var(--editorial-cobalt)] block sm:inline">
                    Find yours.
                  </span>
                </h1>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 pt-2 border-t border-[var(--editorial-border)]">
                  <p className="sm:col-span-7 text-base sm:text-[17px] leading-[1.6] text-[var(--editorial-ink-muted)]">
                    Meet like-minded people, exchange ideas and build meaningful connections through
                    real conversations.
                  </p>

                  <div className="sm:col-span-5 flex flex-col items-start gap-3">
                    <button
                      type="button"
                      onClick={onStartConnecting}
                      className="w-full sm:w-auto px-6 h-12 bg-[var(--editorial-cobalt)] hover:bg-[var(--editorial-cobalt-hover)] text-white font-swiss font-medium text-sm tracking-[-0.01em] inline-flex items-center justify-center gap-2.5 cursor-pointer"
                    >
                      Find your people
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <a
                      href="#how-it-works"
                      className="inline-flex items-center gap-1.5 text-sm font-swiss font-medium text-[var(--editorial-ink)] hover:text-[var(--editorial-cobalt)] py-1 border-b border-[var(--editorial-border-strong)] hover:border-[var(--editorial-cobalt)]"
                    >
                      Explore how it works
                      <ArrowDownRight className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              </div>

              {/* Right Editorial Photograph */}
              <div className="lg:col-span-5">
                <figure className="space-y-2.5">
                  <div className="aspect-[4/3] lg:aspect-[5/4] overflow-hidden bg-[var(--editorial-surface)] border border-[var(--editorial-border)]">
                    <img
                      src={heroPhoto}
                      alt="Two peers engaged in an unhurried real-world conversation beside a sunlit architectural window"
                      className="w-full h-full object-cover object-center"
                    />
                  </div>
                  <figcaption className="flex items-center justify-between text-[11px] font-swiss uppercase tracking-[0.08em] text-[var(--editorial-ink-subtle)]">
                    <span>Fig. 01 — Curious minds, direct dialogue</span>
                    <span>1-on-1 Space</span>
                  </figcaption>
                </figure>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 2. Human Connection & Problem Statement */}
        <section className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-16 lg:py-24">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.55, ease: EASE_SWISS }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start"
            >
              <div className="lg:col-span-4 space-y-6">
                <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  01 / Why Studable Exists
                </div>

                <figure className="space-y-2.5">
                  <div className="aspect-[3/4] overflow-hidden bg-[var(--editorial-surface)] border border-[var(--editorial-border)]">
                    <img
                      src={communityPhoto}
                      alt="Two professionals walking together through a sunlit courtyard after a seminar, deep in conversation"
                      className="w-full h-full object-cover object-top"
                    />
                  </div>
                  <figcaption className="text-[11px] font-swiss uppercase tracking-[0.08em] text-[var(--editorial-ink-subtle)]">
                    Fig. 02 — Conversations shouldn&apos;t require an introduction
                  </figcaption>
                </figure>
              </div>

              <div className="lg:col-span-8 lg:pl-8 space-y-8">
                <h2 className="font-swiss font-semibold text-[clamp(1.85rem,3.6vw,3.1rem)] leading-[1.08] tracking-[-0.03em] text-[var(--editorial-ink)]">
                  Most platforms give you an audience.{' '}
                  <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                    Very few give you a conversation.
                  </span>
                </h2>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-8 pt-6 border-t border-[var(--editorial-border)] text-[15px] leading-[1.7] text-[var(--editorial-ink-muted)]">
                  <p>
                    Students and working professionals spend hours scrolling through curated feeds,
                    polished status updates, and endless comment threads—surrounded by activity yet
                    rarely speaking directly with someone who shares their questions.
                  </p>
                  <p>
                    Studable removes the public stage. Instead of performing for strangers or collecting
                    passive contacts, you browse thoughtful peers or step straight into a real-time
                    one-on-one conversation built around shared curiosity.
                  </p>
                </div>

                <div className="pt-6 border-t border-[var(--editorial-border)] grid grid-cols-1 sm:grid-cols-3 gap-6">
                  <div>
                    <p className="font-swiss font-medium text-xs uppercase tracking-[0.1em] text-[var(--editorial-cobalt)]">
                      No public feeds
                    </p>
                    <p className="mt-1.5 text-sm text-[var(--editorial-ink-muted)] leading-relaxed">
                      Attention stays on the person in front of you, never on viral performance.
                    </p>
                  </div>
                  <div>
                    <p className="font-swiss font-medium text-xs uppercase tracking-[0.1em] text-[var(--editorial-cobalt)]">
                      No vanity metrics
                    </p>
                    <p className="mt-1.5 text-sm text-[var(--editorial-ink-muted)] leading-relaxed">
                      Profiles foreground interests, skills, and context—never follower counts.
                    </p>
                  </div>
                  <div>
                    <p className="font-swiss font-medium text-xs uppercase tracking-[0.1em] text-[var(--editorial-cobalt)]">
                      Shared intent
                    </p>
                    <p className="mt-1.5 text-sm text-[var(--editorial-ink-muted)] leading-relaxed">
                      Every conversation starts either by thoughtful discovery or mutual match consent.
                    </p>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 3. Discover, Connect & Build Relationships */}
        <section id="how-it-works" className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-16 lg:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 pb-12 border-b border-[var(--editorial-border)] items-end">
              <div className="lg:col-span-7 space-y-3">
                <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  02 / How Studable Works
                </div>
                <h2 className="font-swiss font-semibold text-[clamp(1.85rem,3.4vw,3rem)] leading-[1.08] tracking-[-0.03em]">
                  Three deliberate ways people{' '}
                  <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                    find each other.
                  </span>
                </h2>
              </div>
              <p className="lg:col-span-5 text-[15px] leading-[1.65] text-[var(--editorial-ink-muted)]">
                Whether you prefer exploring profiles quietly or jumping straight into an unscripted
                dialogue, Studable keeps the path simple.
              </p>
            </div>

            <div className="divide-y divide-[var(--editorial-border)]">
              {[
                {
                  index: '01',
                  eyebrow: 'Directory',
                  title: 'Discover',
                  summary:
                    'Browse real profiles across disciplines, filter by students or working professionals, and search by skills, languages, or topics worth discussing.',
                  points: [
                    'Filter by academic focus, industry role, or live availability',
                    'Read bios and conversation interests before reaching out',
                  ],
                },
                {
                  index: '02',
                  eyebrow: 'Real-Time Matching',
                  title: 'Connect',
                  summary:
                    'Enter Connect Live when you have time for a conversation right now. Match spontaneously at random or narrow the queue around a shared topic.',
                  points: [
                    'Choose text chat, audio call, or video call from one studio',
                    'Review each match proposal and topic before either side joins',
                  ],
                },
                {
                  index: '03',
                  eyebrow: 'Continuity',
                  title: 'Build Relationships',
                  summary:
                    'When a conversation resonates, send a connection request. Accepted connections remain in your network for ongoing one-on-one messaging.',
                  points: [
                    'Keep conversations alive beyond a single random session',
                    'Manage incoming requests cleanly without public noise',
                  ],
                },
              ].map((step) => (
                <motion.article
                  key={step.index}
                  initial={{ opacity: 0, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{ duration: 0.45, ease: EASE_SWISS }}
                  className="py-10 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-start"
                >
                  <div className="lg:col-span-4 flex items-baseline gap-5">
                    <span className="font-editorial italic text-4xl sm:text-5xl text-[var(--editorial-cobalt)] leading-none">
                      {step.index}
                    </span>
                    <div>
                      <p className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-subtle)]">
                        {step.eyebrow}
                      </p>
                      <h3 className="font-swiss font-semibold text-2xl sm:text-3xl tracking-[-0.025em] text-[var(--editorial-ink)] mt-1">
                        {step.title}
                      </h3>
                    </div>
                  </div>

                  <p className="lg:col-span-5 text-[15px] leading-[1.7] text-[var(--editorial-ink-muted)]">
                    {step.summary}
                  </p>

                  <ul className="lg:col-span-3 space-y-2.5 text-[13px] text-[var(--editorial-ink)] border-l border-[var(--editorial-border)] pl-4">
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

        {/* 4. Text, Audio & Video Communication */}
        <section id="communication" className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-16 lg:py-24">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.55, ease: EASE_SWISS }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start"
            >
              <div className="lg:col-span-6 space-y-8">
                <div className="space-y-3">
                  <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                    03 / Modes of Presence
                  </div>
                  <h2 className="font-swiss font-semibold text-[clamp(1.85rem,3.4vw,2.9rem)] leading-[1.08] tracking-[-0.03em]">
                    Talk in the medium that fits{' '}
                    <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                      the moment.
                    </span>
                  </h2>
                  <p className="text-[15px] leading-[1.68] text-[var(--editorial-ink-muted)] max-w-xl">
                    Some ideas unfold best over quiet writing; others need a quick voice conversation
                    or face-to-face screen presence. Studable supports all three seamlessly.
                  </p>
                </div>

                <div className="border-t border-[var(--editorial-border)] divide-y divide-[var(--editorial-border)]">
                  {[
                    {
                      mode: 'Text Chat',
                      tag: 'Thoughtful pace',
                      desc: 'Real-time one-on-one text messaging with live typing awareness, message status, and persistent history once you connect.',
                    },
                    {
                      mode: 'Audio Call',
                      tag: 'Voice-first focus',
                      desc: 'Low-latency peer-to-peer audio calls with an integrated microphone level check before joining, keeping conversation effortless and distraction-free.',
                    },
                    {
                      mode: 'Video Call',
                      tag: 'Face-to-face dialogue',
                      desc: 'Direct WebRTC video sessions with local camera preview, mute and camera controls, mobile camera switching, and side-by-side text chat.',
                    },
                  ].map((item) => (
                    <div
                      key={item.mode}
                      className="py-5 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4 items-baseline"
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
                <figure className="space-y-2.5">
                  <div className="aspect-[4/3] overflow-hidden bg-[var(--editorial-surface)] border border-[var(--editorial-border)]">
                    <img
                      src={conversationPhoto}
                      alt="A creative professional smiling naturally during an audio and video conversation at a sunlit desk"
                      className="w-full h-full object-cover object-center"
                    />
                  </div>
                  <figcaption className="flex items-center justify-between text-[11px] font-swiss uppercase tracking-[0.08em] text-[var(--editorial-ink-subtle)]">
                    <span>Fig. 03 — Peer-to-peer audio &amp; video studio</span>
                    <span>Preview First</span>
                  </figcaption>
                </figure>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 5. Trust, Privacy & Safety */}
        <section id="safety" className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-16 lg:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
              <div className="lg:col-span-5 space-y-4">
                <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  04 / Trust &amp; Boundaries
                </div>
                <h2 className="font-swiss font-semibold text-[clamp(1.85rem,3.3vw,2.75rem)] leading-[1.08] tracking-[-0.03em]">
                  Designed around{' '}
                  <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                    consent and control.
                  </span>
                </h2>
                <p className="text-[15px] leading-[1.68] text-[var(--editorial-ink-muted)]">
                  Meeting someone new online works only when boundaries are clear, simple to reach,
                  and never buried inside nested menus.
                </p>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 border-t sm:border-t-0 border-[var(--editorial-border)]">
                {[
                  {
                    title: 'Mutual match confirmation',
                    body: 'Every live match shows who you are pairing with and your shared topic. Conversation opens only after both participants confirm.',
                  },
                  {
                    title: 'Pre-call device verification',
                    body: 'Audio and video previews run locally before you enter a queue, letting you check microphone input and camera framing on your terms.',
                  },
                  {
                    title: 'Immediate skip, report & block',
                    body: 'You can end a session, advance to another person, block future matches with a user, or submit a safety report straight from any conversation.',
                  },
                  {
                    title: 'Configurable discovery privacy',
                    body: 'Control whether your profile appears in random matching or shows online status anytime directly inside Account Settings.',
                  },
                ].map((item, idx) => (
                  <div
                    key={item.title}
                    className={`py-6 sm:px-6 border-b border-[var(--editorial-border)] ${
                      idx % 2 === 1 ? 'sm:border-l' : ''
                    } ${idx < 2 ? 'sm:border-t' : ''}`}
                  >
                    <span className="text-[11px] font-swiss uppercase tracking-[0.12em] text-[var(--editorial-cobalt)]">
                      0{idx + 1}
                    </span>
                    <h3 className="mt-2 font-swiss font-semibold text-base text-[var(--editorial-ink)]">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-[var(--editorial-ink-muted)]">
                      {item.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 6. Strong Closing CTA */}
        <section className="border-b border-[var(--editorial-border)]">
          <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-20 lg:py-28">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
              <div className="lg:col-span-8 space-y-4">
                <div className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-muted)]">
                  05 / Begin
                </div>
                <h2 className="font-swiss font-semibold text-[clamp(2.4rem,5vw,4.5rem)] leading-[1] tracking-[-0.035em] text-[var(--editorial-ink)]">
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
                  className="px-7 h-12 bg-[var(--editorial-cobalt)] hover:bg-[var(--editorial-cobalt-hover)] text-white font-swiss font-medium text-sm tracking-[-0.01em] inline-flex items-center gap-2.5 cursor-pointer"
                >
                  Find your people
                  <ArrowRight className="w-4 h-4" />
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
      <footer className="bg-[var(--editorial-bg)] py-8">
        <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[var(--editorial-ink-subtle)]">
          <div className="flex items-center gap-3">
            <span className="w-2 h-2 bg-[var(--editorial-cobalt)] inline-block" />
            <span className="font-swiss font-semibold text-[var(--editorial-ink)]">Studable</span>
            <span>·</span>
            <span>Real-time conversation platform for students and professionals</span>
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
            <a href="#safety" className="hover:text-[var(--editorial-ink)]">
              Safety
            </a>
            <span>© {new Date().getFullYear()} Studable</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
