import { useEffect, useState, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import { signInWithGoogle, signOut, watchUser } from '../auth/firebaseClient';

/** Shows a sign-in screen until a user is signed in, then renders the app. */
export function AuthGate({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => watchUser(setUser), []);

  if (user === undefined) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-[#475569]">
        Checking sign-in…
      </div>
    );
  }

  if (!user) {
    const handleSignIn = async () => {
      setBusy(true);
      setError(null);
      try {
        await signInWithGoogle();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Sign-in failed.');
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] px-4">
        <div className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-8 shadow-sm">
          <h1 className="text-lg font-semibold text-[#0F172A]">PAL Command Center</h1>
          <p className="mt-2 text-sm text-[#475569]">Sign in with the Google account PAL has approved.</p>
          <button
            type="button"
            onClick={() => void handleSignIn()}
            disabled={busy}
            className="mt-6 w-full rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60"
          >
            {busy ? 'Signing in…' : 'Sign in with Google'}
          </button>
          {error && <p className="mt-4 text-sm text-[#B91C1C]">{error}</p>}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center justify-end gap-3 bg-white px-4 py-1.5 text-xs text-[#475569] border-b border-[#E2E8F0]">
        <span>{user.email}</span>
        <button type="button" onClick={() => void signOut()} className="underline hover:text-[#0F172A]">
          Sign out
        </button>
      </div>
      {children}
    </>
  );
}
