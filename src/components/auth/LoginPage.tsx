import React, { useState } from 'react';
import { supabase } from '../../db/supabaseClient';

export const LoginPage: React.FC = () => {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(() =>
    new URLSearchParams(window.location.search).has('error') ||
    new URLSearchParams(window.location.hash.slice(1)).has('error')
  );

  const signIn = async () => {
    setPending(true);
    setError(false);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin + window.location.pathname,
          queryParams: { prompt: 'select_account' } }
      });
      if (error) throw error;
    } catch {
      setPending(false);
      setError(true);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-md w-full p-6 md:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-lg bg-slate-900 text-white font-bold text-xl tracking-wider">
            AE
          </div>
          <h1 className="text-xl font-bold text-slate-900">Ayzoh Enji Trading Journal</h1>
          <p className="text-xs text-slate-500">Cloud Sync Edition — Multi-Device Performance Journal</p>
        </div>

        {error && (
          <p role="alert" className="p-3 bg-rose-50 text-rose-700 text-xs rounded-lg">
            Google sign-in did not finish. Please try again.
          </p>
        )}
        <button type="button" disabled={pending} onClick={signIn}
          className="w-full bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-lg py-3 text-sm font-semibold">
          {pending ? 'Connecting…' : 'Continue with Google'}
        </button>
      </div>
    </div>
  );
};
