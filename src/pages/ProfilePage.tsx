import React, { useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Edit3,
  Flag,
  Globe,
  MessageSquare,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import type { UserProfile } from '../types/domain';

interface ProfilePageProps {
  profile: UserProfile;
  isOwnProfile: boolean;
  isConnected: boolean;
  isPending: boolean;
  onEditProfile: () => void;
  onConnect: () => void;
  onBlock: (peer: UserProfile) => void;
  onReport: (peer: UserProfile, reason: string) => void;
  onMessage: () => void;
}

const REPORT_REASONS = [
  'Harassment or inappropriate behavior',
  'Spam or solicitation',
  'Fake or misleading profile',
  'Unsafe content',
];

export const ProfilePage: React.FC<ProfilePageProps> = ({
  profile,
  isOwnProfile,
  isConnected,
  isPending,
  onEditProfile,
  onConnect,
  onBlock,
  onReport,
  onMessage,
}) => {
  const [reportOpen, setReportOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);

  return (
    <div className="max-w-3xl space-y-6">
      {/* Header Summary Card */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-xs)] p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <Avatar
              name={profile.displayName}
              src={profile.avatarUrl}
              size="xl"
              online={
                profile.presenceStatus === 'ONLINE' || profile.presenceStatus === 'AVAILABLE'
              }
            />
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] truncate">
                  {profile.displayName}
                </h1>
                {profile.isVerified && (
                  <CheckCircle2
                    className="w-4 h-4 text-[var(--accent)] shrink-0"
                    aria-label="Verified"
                  />
                )}
                <span className="px-2 py-0.5 rounded-md text-xs font-medium bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                  {profile.category}
                </span>
              </div>

              <p className="text-sm text-[var(--text-secondary)]">
                {profile.headline || `${profile.category} on Studable`}
              </p>

              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  <strong className="text-[var(--text-primary)] tabular-nums">
                    {profile.connectionCount}
                  </strong>{' '}
                  connections
                </span>
                {profile.languages.length > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5" />
                    {profile.languages.join(', ')}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {isOwnProfile ? (
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Edit3 className="w-3.5 h-3.5" />}
                onClick={onEditProfile}
              >
                Edit Profile
              </Button>
            ) : (
              <>
                {isConnected ? (
                  <>
                    <Button
                      size="sm"
                      leftIcon={<MessageSquare className="w-3.5 h-3.5" />}
                      onClick={onMessage}
                    >
                      Message
                    </Button>
                    <span className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg text-xs font-medium bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success-border)]">
                      <UserCheck className="w-3.5 h-3.5" />
                      Connected
                    </span>
                  </>
                ) : isPending ? (
                  <Button size="sm" variant="secondary" disabled>
                    Request Pending
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                    onClick={onConnect}
                  >
                    Connect
                  </Button>
                )}

                <button
                  type="button"
                  aria-label="Report user"
                  title="Report user"
                  onClick={() => setReportOpen(true)}
                  className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                >
                  <Flag className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Block user"
                  title="Block user"
                  onClick={() => setBlockOpen(true)}
                  className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                >
                  <Ban className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Structured Editorial Details */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
        <div className="p-6 space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            About
          </h2>
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-line">
            {profile.bio?.trim() || 'No bio added yet.'}
          </p>
        </div>

        <div className="p-6 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Skills
          </h2>
          {profile.skills.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {profile.skills.map((skill) => (
                <span
                  key={skill}
                  className="px-2.5 py-1 rounded-md text-xs font-medium bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                >
                  {skill}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">No skills listed.</p>
          )}
        </div>

        <div className="p-6 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Conversation Interests
          </h2>
          {profile.interests.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {profile.interests.map((interest) => (
                <span
                  key={interest}
                  className="px-2.5 py-1 rounded-md text-xs font-medium bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)]"
                >
                  {interest}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">No interests selected.</p>
          )}
        </div>
      </section>

      <Modal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title={`Report ${profile.displayName}`}
        description="Submit a moderation report for safety review."
      >
        <div className="space-y-4">
          <select
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
          >
            {REPORT_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReportOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                onReport(profile, reportReason);
                setReportOpen(false);
              }}
            >
              Submit Report
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={blockOpen}
        onClose={() => setBlockOpen(false)}
        title={`Block ${profile.displayName}?`}
        description="Blocked members cannot message you or be matched with you."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setBlockOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setBlockOpen(false);
              onBlock(profile);
            }}
          >
            Block User
          </Button>
        </div>
      </Modal>
    </div>
  );
};
