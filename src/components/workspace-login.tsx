'use client';
import { ArrowRight, CirclesFour } from '@phosphor-icons/react';
import type { useWorkspace } from '../client/use-workspace';
export function LoginPanel({ workspace }: { workspace: ReturnType<typeof useWorkspace> }) {
  const { login, password, setPassword, busy, error } = workspace;
  return (
    <main className="login-page">
      <div className="login-brand">
        <span className="brand-mark">
          <CirclesFour size={23} weight="fill" />
        </span>
        <strong>memora</strong>
      </div>
      <section className="login-card">
        <div className="eyebrow">YOUR PERSONAL WORKSPACE</div>
        <h1>Welcome back.</h1>
        <p>Sign in to pick up where you left off.</p>
        <form onSubmit={login}>
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button className="primary full" disabled={busy}>
            {busy ? 'Signing in...' : 'Sign in'} <ArrowRight size={18} />
          </button>
        </form>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
      <p className="login-foot">A little space for everything that matters.</p>
    </main>
  );
}
