import React, { useState } from 'react';
import { Check, LogOut, Moon, Shield, Sun, Trash2 } from 'lucide-react';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { INTEREST_OPTIONS } from '../constants/appContent';
import { AuthError, changePasswordApi } from '../services/authApi';
import { deleteAccountApi } from '../services/messagingService';
import type {
  AccountCategory,
  AudiencePreference,
  InterestTag,
  MatchingMode,
  OwnAccountSettings,
  UserProfile,
} from '../types/domain';
import { useTheme } from '../utils/theme';

interface SettingsPageProps {
  profile: UserProfile;
  settings: OwnAccountSettings;
  blockedUsers: UserProfile[];
  onSaveProfileAndSettings: (
    updatedProfile: UserProfile,
    updatedSettings: OwnAccountSettings
  ) => Promise<void> | void;
  onUnblockUser: (userId: string) => void;
  onLogout: () => void;
}

const CATEGORIES: AccountCategory[] = [
  'Student',
  'Working Professional',
  'Entrepreneur',
  'Mentor',
];
const LANGUAGES = ['English', 'Spanish', 'French', 'German', 'Hindi', 'Japanese', 'Mandarin'];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  profile,
  settings,
  blockedUsers,
  onSaveProfileAndSettings,
  onUnblockUser,
  onLogout,
}) => {
  const { theme, setTheme } = useTheme();

  // Profile form state
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [category, setCategory] = useState<AccountCategory>(profile.category);
  const [headline, setHeadline] = useState(profile.headline);
  const [bio, setBio] = useState(profile.bio);
  const [skillsText, setSkillsText] = useState(profile.skills.join(', '));
  const [interests, setInterests] = useState<InterestTag[]>(profile.interests);
  const [languagesText, setLanguagesText] = useState(profile.languages.join(', '));

  // Matching & privacy state
  const [preferredAudience, setPreferredAudience] = useState<AudiencePreference>(
    settings.preferredAudience
  );
  const [preferredLanguage, setPreferredLanguage] = useState(settings.preferredLanguage);
  const [defaultMatchingMode, setDefaultMatchingMode] = useState<MatchingMode>(
    settings.defaultMatchingMode
  );
  const [allowRandomDiscovery, setAllowRandomDiscovery] = useState(
    settings.allowRandomDiscovery
  );
  const [showOnlineStatus, setShowOnlineStatus] = useState(settings.showOnlineStatus);
  const [notifyConnectionRequests, setNotifyConnectionRequests] = useState(
    settings.notifyConnectionRequests
  );
  const [notifyMessages, setNotifyMessages] = useState(settings.notifyMessages);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);

  // Account deletion modal
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const toggleInterest = (tag: InterestTag) => {
    setInterests((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    try {
      const parsedSkills = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedLanguages = languagesText
        .split(',')
        .map((l) => l.trim())
        .filter(Boolean);

      await onSaveProfileAndSettings(
        {
          ...profile,
          displayName: displayName.trim() || profile.displayName,
          category,
          headline: headline.trim(),
          bio: bio.trim(),
          skills: parsedSkills,
          interests,
          languages: parsedLanguages.length > 0 ? parsedLanguages : [preferredLanguage],
        },
        {
          ...settings,
          preferredAudience,
          preferredLanguage,
          defaultMatchingMode,
          allowRandomDiscovery,
          showOnlineStatus,
          notifyConnectionRequests,
          notifyMessages,
        }
      );
      setSaveMessage({ kind: 'success', text: 'Profile and preferences saved.' });
    } catch (err) {
      setSaveMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save changes.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordStatus(null);
    if (!currentPassword || newPassword.length < 8) {
      setPasswordStatus({
        kind: 'error',
        text: 'Enter your current password and a new password of at least 8 characters.',
      });
      return;
    }
    setChangingPassword(true);
    try {
      await changePasswordApi(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setPasswordStatus({ kind: 'success', text: 'Password updated successfully.' });
    } catch (err) {
      setPasswordStatus({
        kind: 'error',
        text: err instanceof AuthError ? err.detail : 'Failed to update password.',
      });
    } finally {
      setChangingPassword(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    const ok = await deleteAccountApi();
    setDeleting(false);
    if (ok) {
      setDeleteOpen(false);
      onLogout();
    }
  };

  const inputClass =
    'w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]';

  return (
    <div className="max-w-3xl space-y-8 pb-8">
      <div className="border-b border-[var(--border-subtle)] pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Preferences</p>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] mt-1">
            Account Settings
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            {settings.email || 'Manage your profile, matching defaults, privacy, and theme.'}
          </p>
        </div>

        <Button
          size="sm"
          variant="outline"
          leftIcon={<LogOut className="w-3.5 h-3.5" />}
          onClick={onLogout}
        >
          Sign out
        </Button>
      </div>

      {/* Appearance */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Appearance</h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Switch between the warm light workspace and dark theme.
          </p>
        </div>
        <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-0.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setTheme('light')}
            className={`px-3 h-8 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              theme === 'light'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            Light
          </button>
          <button
            type="button"
            onClick={() => setTheme('dark')}
            className={`px-3 h-8 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              theme === 'dark'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            Dark
          </button>
        </div>
      </section>

      {/* Main Profile + Matching + Privacy Form */}
      <form
        onSubmit={handleSave}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]"
      >
        <div className="p-5 sm:p-6 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Public Profile</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Display name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as AccountCategory)}
                className={inputClass}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Headline
            </label>
            <input
              type="text"
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              className={inputClass}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Bio
            </label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Skills (comma separated)
              </label>
              <input
                type="text"
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="TypeScript, Python, Product Design"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Languages (comma separated)
              </label>
              <input
                type="text"
                value={languagesText}
                onChange={(e) => setLanguagesText(e.target.value)}
                placeholder="English, Spanish"
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-2">
              Interests
            </label>
            <div className="flex flex-wrap gap-1.5">
              {INTEREST_OPTIONS.map((tag) => {
                const active = interests.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleInterest(tag)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Matching Preferences */}
        <div className="p-5 sm:p-6 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Matching Defaults</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Preferred audience
              </label>
              <select
                value={preferredAudience}
                onChange={(e) => setPreferredAudience(e.target.value as AudiencePreference)}
                className={inputClass}
              >
                <option value="Anyone">Anyone</option>
                <option value="Students">Students</option>
                <option value="Professionals">Professionals</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Preferred language
              </label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value)}
                className={inputClass}
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Default mode
              </label>
              <select
                value={defaultMatchingMode}
                onChange={(e) => setDefaultMatchingMode(e.target.value as MatchingMode)}
                className={inputClass}
              >
                <option value="interest">Shared Interests</option>
                <option value="random">Random Peer</option>
              </select>
            </div>
          </div>
        </div>

        {/* Privacy & Notifications */}
        <div className="p-5 sm:p-6 space-y-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Privacy &amp; Notifications
          </h2>
          <div className="space-y-2.5 text-sm text-[var(--text-secondary)]">
            {[
              {
                label: 'Allow random & directory discovery',
                checked: allowRandomDiscovery,
                onChange: setAllowRandomDiscovery,
              },
              {
                label: 'Show live online status to peers',
                checked: showOnlineStatus,
                onChange: setShowOnlineStatus,
              },
              {
                label: 'Notify on incoming connection requests',
                checked: notifyConnectionRequests,
                onChange: setNotifyConnectionRequests,
              },
              {
                label: 'Notify on new messages',
                checked: notifyMessages,
                onChange: setNotifyMessages,
              },
            ].map((item) => (
              <label key={item.label} className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={(e) => item.onChange(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span className="text-xs sm:text-sm">{item.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="px-5 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[var(--bg-subtle)]/35">
          {saveMessage ? (
            <span
              className={`text-xs font-medium inline-flex items-center gap-1.5 ${
                saveMessage.kind === 'success' ? 'text-[var(--success)]' : 'text-[var(--danger)]'
              }`}
            >
              {saveMessage.kind === 'success' && <Check className="w-3.5 h-3.5" />}
              {saveMessage.text}
            </span>
          ) : (
            <span className="text-xs text-[var(--text-muted)]">
              Changes sync immediately to PostgreSQL.
            </span>
          )}
          <Button type="submit" loading={saving}>
            Save Changes
          </Button>
        </div>
      </form>

      {/* Blocked Users */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Blocked Users</h2>
          <span className="text-xs text-[var(--text-muted)] tabular-nums">
            {blockedUsers.length}
          </span>
        </div>
        {blockedUsers.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">You have not blocked anyone.</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg">
            {blockedUsers.map((user) => (
              <div key={user.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar name={user.displayName} src={user.avatarUrl} size="sm" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {user.displayName}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      {user.headline || user.category}
                    </p>
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => onUnblockUser(user.id)}>
                  Unblock
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Password & Security */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-[var(--accent)]" />
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Password</h2>
        </div>

        <form onSubmit={handlePasswordChange} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Current password
            </label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              New password
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputClass}
            />
          </div>
          <Button type="submit" variant="outline" loading={changingPassword}>
            Update Password
          </Button>
        </form>

        {passwordStatus && (
          <p
            className={`text-xs ${
              passwordStatus.kind === 'success' ? 'text-[var(--success)]' : 'text-[var(--danger)]'
            }`}
          >
            {passwordStatus.text}
          </p>
        )}
      </section>

      {/* Danger Zone */}
      <section className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)]/50 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[var(--danger)]">Delete Account</h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Permanently remove your profile, connections, and active sessions.
          </p>
        </div>
        <Button
          variant="danger"
          size="sm"
          leftIcon={<Trash2 className="w-3.5 h-3.5" />}
          onClick={() => setDeleteOpen(true)}
        >
          Delete Account
        </Button>
      </section>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete your Studable account?"
        description="This action permanently deletes your account and cannot be undone."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" loading={deleting} onClick={handleDeleteAccount}>
            Confirm Deletion
          </Button>
        </div>
      </Modal>
    </div>
  );
};
