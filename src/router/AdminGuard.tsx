import React from 'react';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { UserProfile } from '../types/domain';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';

interface AdminGuardProps {
  currentUser: UserProfile;
  children: React.ReactNode;
  onNavigateHome: () => void;
}

/**
 * Client-side admin route guard.
 * NOTE: Backend API endpoints ALSO enforce role='admin' via JWT claims.
 * This guard only prevents rendering the admin UI for non-admins.
 * Never use onSimulateAdminAccess in production — it has been removed.
 */
export const AdminGuard: React.FC<AdminGuardProps> = ({
  currentUser,
  children,
  onNavigateHome,
}) => {
  const isAdmin = currentUser.role === 'admin';

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-[var(--editorial-bg)] flex flex-col justify-center items-center px-4 py-12 text-[var(--editorial-ink)] font-inter">
        <Card className="max-w-md w-full p-7 border-[var(--danger-border)] text-center space-y-5">
          <div className="mx-auto h-12 w-12 bg-[var(--danger-soft)] border border-[var(--danger-border)] flex items-center justify-center">
            <ShieldAlert className="h-6 w-6 text-[var(--danger)]" />
          </div>

          <div className="space-y-2">
            <h1 className="font-swiss text-lg font-semibold text-[var(--editorial-ink)]">
              Administrator Access Restricted
            </h1>
            <p className="text-sm text-[var(--editorial-ink-muted)] leading-relaxed">
              The BeyondPeer Safety Desk is restricted to verified platform administrators.
            </p>
          </div>

          <div className="p-3.5 bg-[var(--editorial-surface)] border border-[var(--editorial-border)] text-xs text-left text-[var(--editorial-ink-muted)] space-y-1">
            <div className="font-swiss font-semibold text-[var(--editorial-ink)]">
              Security Note
            </div>
            <p>
              Admin role is verified server-side via JWT claims on every API request.
              Client-side role checks are a secondary UX guard only.
            </p>
          </div>

          <div className="flex justify-center pt-1">
            <Button variant="outline" onClick={onNavigateHome}>
              <ArrowLeft className="h-4 w-4" /> Return to Home
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
};
