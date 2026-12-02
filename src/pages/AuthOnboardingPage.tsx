import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Moon,
  ShieldCheck,
  Sun,
  Upload,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { INTEREST_OPTIONS } from '../constants/appContent';
import {
  AuthError,
  getMeFullApi,
  loginApi,
  registerApi,
  updateProfileApi,
} from '../services/authApi';
import type {
  AccountCategory,
  AudiencePreference,
  InterestTag,
  MatchingMode,
  OwnAccountSettings,
  UserProfile,
} from '../types/domain';
import { useTheme } from '../utils/theme';

interface AuthOnboardingPageProps {
  initialMode?: 'login' | 'register';
  onComplete: (profile: UserProfile, email: string, settings?: OwnAccountSettings) => void;
  onBackToLanding: () => void;
}

const CATEGORIES: { value: AccountCategory; desc: string }[] = [
  { value: 'Student', desc: 'University, graduate, or independent learner' },
  { value: 'Working Professional', desc: 'Engineer, designer, researcher, or operator' },
  { value: 'Entrepreneur', desc: 'Founder building a product or company' },
  { value: 'Mentor', desc: 'Experienced peer sharing practical guidance' },
];

const LANGUAGES = ['English', 'Spanish', 'French', 'German', 'Hindi', 'Japanese', 'Mandarin'];

function deriveUsername(displayName: string, email: string): string {
  const raw = (displayName || email.split('@')[0] || 'member')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 18);
  const base = raw.length >= 3 ? raw : `user${raw}`;
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base}_${suffix}`;
}

export const AuthOnboardingPage: React.FC<AuthOnboardingPageProps> = ({
  initialMode = 'register',
  onComplete,
  onBackToLanding,
}) => {
  const { theme, toggleTheme } = useTheme();
  const [stage, setStage] = useState<'auth' | 'onboarding'>('auth');
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);

  // Auth form fields
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [ageInput, setAgeInput] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Onboarding wizard fields
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [category, setCategory] = useState<AccountCategory>('Student');
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const [interests, setInterests] = useState<InterestTag[]>(['Technology', 'Career Development']);
  const [preferredAudience, setPreferredAudience] = useState<AudiencePreference>('Anyone');
  const [preferredLanguage, setPreferredLanguage] = useState('English');
  const [defaultMatchingMode, setDefaultMatchingMode] = useState<MatchingMode>('interest');
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [savingOnboarding, setSavingOnboarding] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const passwordChecks = useMemo(
    () => ({
      length: password.length >= 8,
      upper: /[A-Z]/.test(password),
      digit: /[0-9]/.test(password),
    }),
    [password]
  );

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const normalizedEmail = email.trim();
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setAuthError('Please enter a valid email address.');
      return;
    }

    if (mode === 'login') {
      if (!password) {
        setAuthError('Please enter your password.');
        return;
      }
      setAuthSubmitting(true);
      try {
        await loginApi({ email: normalizedEmail, password });
        const { profile, settings } = await getMeFullApi();
        onComplete(profile, settings.email || normalizedEmail, settings);
      } catch (err) {
        setAuthError(
          err instanceof AuthError ? err.detail : 'Unable to sign in. Please try again.'
        );
      } finally {
        setAuthSubmitting(false);
      }
      return;
    }

    // Registration validation
    if (displayName.trim().length < 2) {
      setAuthError('Display name must be at least 2 characters.');
      return;
    }
    const parsedAge = Number(ageInput);
    if (!ageInput || Number.isNaN(parsedAge) || parsedAge < 18 || parsedAge > 120) {
      setAuthError('Studable is exclusively for adults aged 18 or older.');
      return;
    }
    if (!passwordChecks.length || !passwordChecks.upper || !passwordChecks.digit) {
      setAuthError('Password must be 8+ characters with at least one uppercase letter and number.');
      return;
    }
    if (!acceptedTerms) {
      setAuthError('Please confirm the 18+ community guidelines to continue.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const username = deriveUsername(displayName, normalizedEmail);
      await registerApi({
        username,
        email: normalizedEmail,
        password,
        displayName: displayName.trim(),
        age: Math.floor(parsedAge),
      });
      setStage('onboarding');
      setStep(1);
    } catch (err) {
      setAuthError(
        err instanceof AuthError ? err.detail : 'Registration failed. Please verify your details.'
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setOnboardingError('Please choose an image file (PNG, JPG, or WebP).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setOnboardingError('Profile image must be smaller than 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarUrl(reader.result);
        setOnboardingError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const toggleInterest = (tag: InterestTag) => {
    setInterests((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const handleFinishOnboarding = async () => {
    setOnboardingError(null);
    if (interests.length === 0) {
      setOnboardingError('Select at least one interest so we can match you well.');
      return;
    }
    setSavingOnboarding(true);
    try {
      const { profile, settings } = await updateProfileApi({
        display_name: displayName.trim() || undefined,
        category,
        headline: headline.trim() || `${category} on Studable`,
        bio: bio.trim(),
        avatar_url: avatarUrl,
        interests,
        preferred_audience: preferredAudience,
        preferred_language: preferredLanguage,
        languages: [preferredLanguage],
        default_matching_mode: defaultMatchingMode,
      });
      onComplete(profile, settings.email || email.trim(), settings);
    } catch (err) {
      setOnboardingError(
        err instanceof AuthError ? err.detail : 'Failed to save your onboarding preferences.'
      );
    } finally {
      setSavingOnboarding(false);
    }
  };

  const inputClass =
    'w-full h-10 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]';

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col">
      {/* Slim Top Bar */}
      <header className="h-14 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 sm:px-6 flex items-center justify-between">
        <button
          type="button"
          onClick={onBackToLanding}
          className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Studable
        </button>

        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-[var(--accent)] text-white flex items-center justify-center font-display font-bold text-xs">
            S
          </div>
          <span className="font-display font-semibold text-sm">Studable</span>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        {stage === 'auth' ? (
          <div className="w-full max-w-md space-y-5">
            <div className="text-center space-y-1.5">
              <h1 className="text-2xl font-bold text-[var(--text-primary)]">
                {mode === 'login' ? 'Welcome back' : 'Create your account'}
              </h1>
              <p className="text-sm text-[var(--text-secondary)]">
                {mode === 'login'
                  ? 'Sign in to resume conversations and live matching.'
                  : 'Join students and professionals for real 1-on-1 conversations.'}
              </p>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)] p-6">
              {/* Segmented Toggle */}
              <div className="grid grid-cols-2 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setAuthError(null);
                  }}
                  className={`h-8 rounded-md text-xs font-semibold cursor-pointer ${
                    mode === 'login'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setAuthError(null);
                  }}
                  className={`h-8 rounded-md text-xs font-semibold cursor-pointer ${
                    mode === 'register'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Sign up
                </button>
              </div>

              {authError && (
                <div className="mb-4 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2.5 text-xs text-[var(--danger)]">
                  {authError}
                </div>
              )}

              <form onSubmit={handleAuthSubmit} className="space-y-4">
                {mode === 'register' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="auth-display-name"
                        className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                      >
                        Full name
                      </label>
                      <input
                        id="auth-display-name"
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Maya Chen"
                        className={inputClass}
                        required
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="auth-age"
                        className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                      >
                        Age (18+)
                      </label>
                      <input
                        id="auth-age"
                        type="number"
                        min={18}
                        max={120}
                        value={ageInput}
                        onChange={(e) => setAgeInput(e.target.value)}
                        placeholder="21"
                        className={inputClass}
                        required
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  >
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@domain.com"
                    className={inputClass}
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'login' ? 'Enter your password' : 'At least 8 characters'}
                      className={`${inputClass} pr-10`}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  {mode === 'register' && (
                    <div className="mt-2 flex flex-wrap gap-3 text-[11px]">
                      <span
                        className={
                          passwordChecks.length ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'
                        }
                      >
                        8+ chars
                      </span>
                      <span
                        className={
                          passwordChecks.upper ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'
                        }
                      >
                        1 uppercase
                      </span>
                      <span
                        className={
                          passwordChecks.digit ? 'text-[var(--success)]' : 'text-[var(--text-muted)]'
                        }
                      >
                        1 number
                      </span>
                    </div>
                  )}
                </div>

                {mode === 'register' && (
                  <label className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => setAcceptedTerms(e.target.checked)}
                      className="mt-0.5 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                    />
                    <span>
                      I confirm I am at least 18 years old and agree to respectful 1-on-1 conduct.
                    </span>
                  </label>
                )}

                <Button
                  type="submit"
                  className="w-full"
                  size="lg"
                  loading={authSubmitting}
                >
                  {mode === 'login' ? 'Sign in' : 'Continue to profile setup'}
                </Button>
              </form>
            </div>

            <div className="flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--success)]" />
              HttpOnly cookie sessions · Protected by rate limiting
            </div>
          </div>
        ) : (
          /* 4-Step Onboarding */
          <div className="w-full max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)] p-6 sm:p-8 space-y-6">
            <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
              <div>
                <p className="text-xs font-mono font-semibold text-[var(--accent)]">
                  Step {step} of 4
                </p>
                <h2 className="text-lg font-bold text-[var(--text-primary)] mt-0.5">
                  {step === 1 && 'How would you like to introduce yourself?'}
                  {step === 2 && 'Add a headline and short bio'}
                  {step === 3 && 'Pick topics you want to talk about'}
                  {step === 4 && 'Set your default matching preferences'}
                </h2>
              </div>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4].map((idx) => (
                  <span
                    key={idx}
                    className={`h-1.5 rounded-full transition-all ${
                      idx <= step ? 'w-5 bg-[var(--accent)]' : 'w-2 bg-[var(--border-subtle)]'
                    }`}
                  />
                ))}
              </div>
            </div>

            {onboardingError && (
              <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2.5 text-xs text-[var(--danger)]">
                {onboardingError}
              </div>
            )}

            {step === 1 && (
              <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] overflow-hidden">
                {CATEGORIES.map((item) => {
                  const selected = category === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setCategory(item.value)}
                      className={`w-full px-4 py-3.5 flex items-center justify-between text-left cursor-pointer ${
                        selected
                          ? 'bg-[var(--accent-soft)]'
                          : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <div>
                        <p className="text-sm font-semibold text-[var(--text-primary)]">
                          {item.value}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">{item.desc}</p>
                      </div>
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                          selected
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                            : 'border-[var(--border-strong)]'
                        }`}
                      >
                        {selected && <Check className="w-2.5 h-2.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div className="flex items-center gap-4">
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt="Profile preview"
                      className="w-14 h-14 rounded-full object-cover border border-[var(--border-subtle)]"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-full bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex items-center justify-center text-sm font-semibold text-[var(--text-secondary)]">
                      {(displayName || 'ST').slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="space-y-1">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleAvatarUpload}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      leftIcon={<Upload className="w-3.5 h-3.5" />}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Upload photo
                    </Button>
                    <p className="text-[11px] text-[var(--text-muted)]">Optional · Max 2 MB</p>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="onboard-headline"
                    className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  >
                    Headline
                  </label>
                  <input
                    id="onboard-headline"
                    type="text"
                    value={headline}
                    onChange={(e) => setHeadline(e.target.value)}
                    placeholder={`e.g. CS Undergrad interested in distributed systems`}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label
                    htmlFor="onboard-bio"
                    className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  >
                    Short bio
                  </label>
                  <textarea
                    id="onboard-bio"
                    rows={3}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="What are you currently learning, building, or looking to discuss?"
                    className="w-full px-3 py-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]"
                  />
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-3">
                <p className="text-xs text-[var(--text-secondary)]">
                  Select one or more interests ({interests.length} selected):
                </p>
                <div className="flex flex-wrap gap-2">
                  {INTEREST_OPTIONS.map((tag) => {
                    const active = interests.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => toggleInterest(tag)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                          active
                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                            : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="space-y-4">
                <div>
                  <label
                    htmlFor="onboard-audience"
                    className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  >
                    Who do you prefer connecting with?
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['Anyone', 'Students', 'Professionals'] as AudiencePreference[]).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setPreferredAudience(opt)}
                        className={`h-9 rounded-lg text-xs font-medium border cursor-pointer ${
                          preferredAudience === opt
                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                            : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="onboard-language"
                    className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  >
                    Primary conversation language
                  </label>
                  <select
                    id="onboard-language"
                    value={preferredLanguage}
                    onChange={(e) => setPreferredLanguage(e.target.value)}
                    className={inputClass}
                  >
                    {LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                    Default matching mode
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: 'interest', label: 'Shared Interests' },
                        { id: 'random', label: 'Random Peer' },
                      ] as { id: MatchingMode; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDefaultMatchingMode(opt.id)}
                        className={`h-9 rounded-lg text-xs font-medium border cursor-pointer ${
                          defaultMatchingMode === opt.id
                            ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                            : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)]">
              {step > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setStep((prev) => (prev - 1) as 1 | 2 | 3 | 4)}
                >
                  Back
                </Button>
              ) : (
                <span />
              )}

              {step < 4 ? (
                <Button
                  type="button"
                  onClick={() => {
                    if (step === 3 && interests.length === 0) {
                      setOnboardingError('Select at least one interest to continue.');
                      return;
                    }
                    setOnboardingError(null);
                    setStep((prev) => (prev + 1) as 1 | 2 | 3 | 4);
                  }}
                >
                  Continue
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              ) : (
                <Button
                  type="button"
                  loading={savingOnboarding}
                  onClick={handleFinishOnboarding}
                >
                  Enter Studable
                  <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
