import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, getErrorMessage } from '../api/client';
import { BrandLogo, FeatureImage } from '../components/ui/Common';
import { ASSETS } from '../assets';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setStatusMsg(null);
    try {
      const { data } = await api.post<{ message: string }>('/auth/forgot-password', { email });
      setStatusMsg(data.message);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen navy-gradient flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-3xl p-8 shadow-2xl">
        <FeatureImage
          src={ASSETS.forgotPassword}
          alt="Password recovery"
          containerClassName="mb-6"
          className="max-h-40 object-contain py-2"
        />
        <Link to="/" className="inline-block mb-6">
          <BrandLogo />
        </Link>
        <h1 className="text-xl font-bold text-slate-900">Forgot Password</h1>
        <p className="text-xs text-slate-500 mt-1">
          Enter your email to request a password reset link.
        </p>
        {statusMsg && (
          <div className="mt-4 p-3 rounded-xl bg-teal-50 border border-teal-200 text-xs text-teal-900">
            {statusMsg}
          </div>
        )}
        {error && (
          <div className="mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl bg-[#0f2744] text-white text-sm font-semibold"
          >
            {loading ? 'Sending...' : 'Request Password Reset'}
          </button>
        </form>
        <Link to="/login" className="block text-center text-xs text-teal-600 font-semibold mt-4">
          Back to Sign In
        </Link>
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const [token, setToken] = useState(params.get('token') ?? '');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const { data } = await api.post<{ message: string }>('/auth/reset-password', {
        token,
        password
      });
      setMessage(data.message);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div className="min-h-screen navy-gradient flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-3xl p-8 shadow-2xl">
        <FeatureImage
          src={ASSETS.resetPassword}
          alt="Reset account password"
          containerClassName="mb-6"
          className="max-h-40 object-contain py-2"
        />
        <Link to="/" className="inline-block mb-6">
          <BrandLogo />
        </Link>
        <h1 className="text-xl font-bold text-slate-900">Reset Password</h1>
        {message && (
          <div className="mt-4 p-3 rounded-xl bg-teal-50 border border-teal-200 text-xs text-teal-900">
            {message}
          </div>
        )}
        {error && (
          <div className="mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <input
            type="text"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Reset token"
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
          />
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="New password (min 8 chars)"
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
          />
          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-[#0f2744] text-white text-sm font-semibold"
          >
            Update Password
          </button>
        </form>
        <Link to="/login" className="block text-center text-xs text-teal-600 font-semibold mt-4">
          Back to Sign In
        </Link>
      </div>
    </div>
  );
}
