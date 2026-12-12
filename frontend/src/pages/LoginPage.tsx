import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Lock, Mail } from 'lucide-react';
import { api, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { BrandLogo, FeatureImage } from '../components/ui/Common';
import { AuthUser } from '../types';
import { ASSETS } from '../assets';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { setSession } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { data } = await api.post<{
        user: AuthUser;
        accessToken: string;
        refreshToken: string;
      }>('/auth/login', { email, password });

      setSession(data.user, data.accessToken, data.refreshToken);
      toast('Welcome back to MediSphere', 'success');
      navigate(`/dashboard/${data.user.role.toLowerCase()}`);
    } catch (err) {
      const msg = getErrorMessage(err, 'Unable to sign in');
      setError(msg);
      toast('Sign in failed', 'error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen navy-gradient flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl p-8 border border-slate-200">
        <FeatureImage
          src={ASSETS.login}
          alt="Secure healthcare sign in"
          containerClassName="mb-6"
          className="max-h-40 object-contain py-2"
        />
        <div className="flex justify-between items-center mb-6">
          <Link to="/">
            <BrandLogo />
          </Link>
          <Link to="/register" className="text-xs font-semibold text-teal-600 hover:text-teal-700">
            Create account
          </Link>
        </div>

        <h1 className="text-2xl font-extrabold text-slate-900">Sign in to MediSphere</h1>
        <p className="text-sm text-slate-500 mt-1">
          Access your Patient, Doctor, Donor, or Caretaker workspace.
        </p>

        {error && (
          <div className="mt-4 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-medium text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="login-email">
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-slate-700" htmlFor="login-password">
                Password
              </label>
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-teal-600 hover:text-teal-700"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-[#0f2744] hover:bg-[#173963] disabled:opacity-60 text-white font-semibold text-sm transition flex items-center justify-center gap-2"
          >
            {submitting ? 'Signing in...' : 'Sign In'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
