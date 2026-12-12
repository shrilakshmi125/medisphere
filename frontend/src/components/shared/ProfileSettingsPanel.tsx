import React, { useState } from 'react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

export function ProfileSettingsPanel() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();

  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [address, setAddress] = useState(
    user?.patientProfile?.location?.address ??
      user?.doctorProfile?.location?.address ??
      user?.donorProfile?.location?.address ??
      user?.caretakerProfile?.location?.address ??
      ''
  );
  const [city, setCity] = useState(
    user?.patientProfile?.location?.city ??
      user?.doctorProfile?.location?.city ??
      user?.donorProfile?.location?.city ??
      user?.caretakerProfile?.location?.city ??
      ''
  );

  // Role-specific quick fields
  const [isAvailable, setIsAvailable] = useState(user?.donorProfile?.isAvailable ?? true);
  const [allowPhoneSharing, setAllowPhoneSharing] = useState(
    user?.donorProfile?.allowPhoneSharing ?? false
  );
  const [consultationFee, setConsultationFee] = useState(
    String(user?.doctorProfile?.consultationFee ?? 0)
  );
  const [hospitalName, setHospitalName] = useState(user?.doctorProfile?.hospitalName ?? '');
  const [allergies, setAllergies] = useState(user?.patientProfile?.allergies ?? '');
  const [registrationNumber, setRegistrationNumber] = useState(
    user?.doctorProfile?.registrationNumber ?? ''
  );
  const [issuingAuthority, setIssuingAuthority] = useState(
    user?.doctorProfile?.registrationCouncil ?? ''
  );
  const [verificationDocumentUrl, setVerificationDocumentUrl] = useState('');
  const [verificationNotes, setVerificationNotes] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  if (!user) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.patch('/auth/profile', {
        fullName,
        phone,
        ...(address || city ? { location: { address: address || city, city } } : {}),
        profileData:
          user.role === 'DONOR'
            ? { isAvailable, allowPhoneSharing }
            : user.role === 'DOCTOR'
              ? { consultationFee: Number(consultationFee), hospitalName }
              : user.role === 'PATIENT'
                ? { allergies }
                : {}
      });
      await refreshUser();
      toast('Profile updated successfully', 'success');
    } catch (err) {
      toast('Failed to update profile', 'error', getErrorMessage(err));
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      toast('Password updated successfully', 'success');
    } catch (err) {
      toast('Password update failed', 'error', getErrorMessage(err));
    }
  };

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/doctors/me/verification', {
        registrationNumber,
        issuingAuthority,
        documentUrl: verificationDocumentUrl || undefined,
        notes: verificationNotes || undefined
      });
      await refreshUser();
      toast('Verification details submitted', 'success');
    } catch (err) {
      toast('Could not submit verification details', 'error', getErrorMessage(err));
    }
  };

  return (
    <div className="grid lg:grid-cols-2 gap-6">
      <form
        onSubmit={handleSaveProfile}
        className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4"
      >
        <h2 className="text-base font-bold text-slate-900">Account &amp; Role Profile</h2>
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Phone</label>
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
          </div>

          {user.role === 'PATIENT' && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Allergies</label>
              <input
                type="text"
                value={allergies}
                onChange={(e) => setAllergies(e.target.value)}
                placeholder="List known allergies"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
          )}

          {user.role === 'DOCTOR' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Hospital / Clinic
                </label>
                <input
                  type="text"
                  value={hospitalName}
                  onChange={(e) => setHospitalName(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Consultation Fee
                </label>
                <input
                  type="number"
                  value={consultationFee}
                  onChange={(e) => setConsultationFee(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>
          )}

          {user.role === 'DONOR' && (
            <div className="space-y-2 pt-2 text-xs text-slate-700">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={isAvailable}
                  onChange={(e) => setIsAvailable(e.target.checked)}
                />
                Available for compatible blood requests
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={allowPhoneSharing}
                  onChange={(e) => setAllowPhoneSharing(e.target.checked)}
                />
                Allow sharing phone number when I accept &amp; consent on a request
              </label>
            </div>
          )}
        </div>

        <button
          type="submit"
          className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold"
        >
          Save Changes
        </button>
      </form>

      {user.role === 'DOCTOR' && (
        <form
          onSubmit={handleSubmitVerification}
          className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 lg:col-span-2"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900">Medical Credential Verification</h2>
            <p className="text-xs text-slate-500 mt-1">
              Verified status is granted only after official credential review. Unverified doctors
              cannot view organ pledge records or initiate organ contact requests.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <input
              required
              value={registrationNumber}
              onChange={(event) => setRegistrationNumber(event.target.value)}
              placeholder="Registration number"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              required
              value={issuingAuthority}
              onChange={(event) => setIssuingAuthority(event.target.value)}
              placeholder="Issuing medical authority"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="url"
              value={verificationDocumentUrl}
              onChange={(event) => setVerificationDocumentUrl(event.target.value)}
              placeholder="Credential document URL (optional)"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              value={verificationNotes}
              onChange={(event) => setVerificationNotes(event.target.value)}
              placeholder="Verification notes (optional)"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold"
          >
            Submit Credential Review
          </button>
        </form>
      )}

      <form
        onSubmit={handleChangePassword}
        className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 h-fit"
      >
        <h2 className="text-base font-bold text-slate-900">Account Security</h2>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            Current Password
          </label>
          <input
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">
            New Password (min 8 chars)
          </label>
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
          />
        </div>
        <button
          type="submit"
          className="px-5 py-2.5 rounded-xl bg-[#0f2744] text-white text-sm font-semibold"
        >
          Update Password
        </button>
      </form>
    </div>
  );
}
