import React from 'react';
import { Button } from '../Button';
import { PasswordInput } from '../PasswordInput';
import { ChurchLogo } from '../ChurchLogo';

interface DeveloperLoginViewProps {
  username: string;
  password: string;
  error: string;
  busy: boolean;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const DeveloperLoginView: React.FC<DeveloperLoginViewProps> = ({
  username,
  password,
  error,
  busy,
  onUsernameChange,
  onPasswordChange,
  onSubmit,
}) => (
  <main className="min-h-screen flex items-center justify-center bg-background p-6">
    <form
      onSubmit={onSubmit}
      className="w-full max-w-sm rounded-3xl border border-border bg-card p-8 shadow-xl space-y-5"
    >
      <div className="flex items-center gap-3">
        <ChurchLogo />
        <div>
          <p className="text-xs uppercase tracking-widest text-muted-foreground">CEKB Group</p>
          <h1 className="text-2xl font-headline">Developer Sign In</h1>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Administrative console for platform operations, churches management, approvals, SMS, and database maintenance.
      </p>
      <label className="block space-y-1">
        <span className="text-sm font-semibold">Username</span>
        <input
          value={username}
          onChange={(e) => onUsernameChange(e.target.value)}
          autoComplete="username"
          required
          className="w-full rounded-xl border border-input bg-background px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
        />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-semibold">Password</span>
        <PasswordInput
          value={password}
          onChange={(e: any) => onPasswordChange(e.target.value)}
          autoComplete="current-password"
          required
          className="w-full rounded-xl border border-input bg-background px-4 py-3 text-sm"
        />
      </label>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy} className="w-full">
        {busy ? 'Signing in…' : 'Sign In to Console'}
      </Button>
    </form>
  </main>
);
