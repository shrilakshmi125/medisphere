import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Droplets,
  HeartHandshake,
  MapPin,
  ShieldAlert,
  Stethoscope,
  Users
} from 'lucide-react';
import { api, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { BrandLogo, FeatureImage } from '../components/ui/Common';
import { AuthUser, BloodGroup, BLOOD_GROUP_LABELS, UserRole } from '../types';
import { ASSETS } from '../assets';

const ROLE_OPTIONS: Array<{
  role: UserRole;
  title: string;
  desc: string;
  icon: typeof Users;
}> = [
  { role: 'PATIENT', title: 'Patient', desc: 'Appointments, records, meds & SOS', icon: Users },
  { role: 'DOCTOR', title: 'Doctor', desc: 'Slots, Rx & urgent donor alerts', icon: Stethoscope },
  { role: 'DONOR', title: 'Donor', desc: 'Blood & organ pledge coordination', icon: Droplets },
  { role: 'CARETAKER', title: 'Caretaker', desc: 'Assist linked patients safely', icon: HeartHandshake }
];

export function RegisterPage() {
  const [searchParams] = useSearchParams();
  const initialRole = (searchParams.get('role')?.toUpperCase() as UserRole) || 'PATIENT';
  const [role, setRole] = useState<UserRole>(
    ['PATIENT', 'DOCTOR', 'DONOR', 'CARETAKER'].includes(initialRole) ? initialRole : 'PATIENT'
  );

  // Common fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);

  // Patient fields
  const [age, setAge] = useState('');
  const [patientBloodGroup, setPatientBloodGroup] = useState<BloodGroup>('O_POS');
  const [emergencyName, setEmergencyName] = useState('');
  const [emergencyRelation, setEmergencyRelation] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');

  // Doctor fields
  const [specialization, setSpecialization] = useState('');
  const [qualifications, setQualifications] = useState('');
  const [experienceYears, setExperienceYears] = useState('5');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [registrationCouncil, setRegistrationCouncil] = useState('');
  const [hospitalName, setHospitalName] = useState('');
  const [consultationFee, setConsultationFee] = useState('500');

  // Donor fields
  const [donorBloodGroup, setDonorBloodGroup] = useState<BloodGroup>('O_POS');
  const [donationType, setDonationType] = useState<'BLOOD' | 'ORGAN' | 'BOTH'>('BLOOD');
  const [isAvailable, setIsAvailable] = useState(true);
  const [preferredContact, setPreferredContact] = useState<'IN_APP' | 'EMAIL' | 'PHONE'>('IN_APP');
  const [allowPhoneSharing, setAllowPhoneSharing] = useState(false);
  const [consentBloodDonation, setConsentBloodDonation] = useState(true);
  const [consentOrganInterest, setConsentOrganInterest] = useState(false);

  // Caretaker fields
  const [defaultRelationship, setDefaultRelationship] = useState('Family Member');
  const [patientEmail, setPatientEmail] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { setSession } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const handleUseBrowserLocation = () => {
    if (!navigator.geolocation) {
      toast('Geolocation unavailable in this browser', 'warning');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude);
        setLongitude(pos.coords.longitude);
        if (!address) {
          setAddress(`Lat ${pos.coords.latitude.toFixed(4)}, Lon ${pos.coords.longitude.toFixed(4)}`);
        }
        toast('Location coordinates captured', 'success');
      },
      () => {
        toast('Location permission declined. You can enter your city/address manually.', 'info');
      }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const location =
      address || city
        ? {
            address: address || city,
            city: city || null,
            latitude,
            longitude,
            source: latitude != null ? 'BROWSER' : 'MANUAL'
          }
        : undefined;

    let payload: Record<string, unknown> = {
      role,
      fullName,
      email,
      phone,
      password,
      location
    };

    if (role === 'PATIENT') {
      payload = {
        ...payload,
        age: age ? Number(age) : null,
        bloodGroup: patientBloodGroup,
        emergencyContact:
          emergencyName && emergencyPhone
            ? {
                name: emergencyName,
                relationship: emergencyRelation || 'Emergency Contact',
                phone: emergencyPhone
              }
            : undefined
      };
    } else if (role === 'DOCTOR') {
      payload = {
        ...payload,
        specialization,
        qualifications,
        experienceYears: Number(experienceYears || 0),
        registrationNumber,
        registrationCouncil: registrationCouncil || null,
        hospitalName,
        consultationFee: Number(consultationFee || 0)
      };
    } else if (role === 'DONOR') {
      payload = {
        ...payload,
        bloodGroup: donorBloodGroup,
        donationType,
        isAvailable,
        preferredContact,
        allowPhoneSharing,
        consentBloodDonation,
        consentOrganInterest
      };
    } else if (role === 'CARETAKER') {
      payload = {
        ...payload,
        defaultRelationship,
        patientEmail: patientEmail.trim() || null
      };
    }

    try {
      const { data } = await api.post<{
        user: AuthUser;
        accessToken: string;
        refreshToken: string;
      }>('/auth/register', payload);

      setSession(data.user, data.accessToken, data.refreshToken);
      toast('Account created successfully', 'success');
      navigate(`/dashboard/${data.user.role.toLowerCase()}`);
    } catch (err) {
      const msg = getErrorMessage(err, 'Registration failed');
      setError(msg);
      toast('Registration failed', 'error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen navy-gradient py-10 px-4">
      <div className="max-w-3xl mx-auto bg-white rounded-3xl shadow-2xl p-6 sm:p-10 border border-slate-200">
        <FeatureImage
          src={ASSETS.register}
          alt="Join the four-role MediSphere healthcare ecosystem"
          containerClassName="mb-6"
          className="max-h-48 object-contain py-3"
        />
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <Link to="/">
            <BrandLogo />
          </Link>
          <p className="text-xs text-slate-600">
            Already registered?{' '}
            <Link to="/login" className="font-semibold text-teal-600 hover:text-teal-700">
              Sign in
            </Link>
          </p>
        </div>

        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
          Join the MediSphere Ecosystem
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Select your primary account role to begin.
        </p>

        {/* Role Selector Cards */}
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {ROLE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = role === opt.role;
            return (
              <button
                key={opt.role}
                type="button"
                onClick={() => setRole(opt.role)}
                className={`p-3.5 rounded-2xl border text-left transition ${
                  active
                    ? 'border-teal-600 bg-teal-50/70 ring-2 ring-teal-500/30'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <Icon className={`w-5 h-5 mb-2 ${active ? 'text-teal-600' : 'text-slate-500'}`} />
                <p className="text-sm font-bold text-slate-900">{opt.title}</p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{opt.desc}</p>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="mt-5 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-medium text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Enter full name"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Phone Number</label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 9876543210"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Password (8+ chars, letters &amp; numbers)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Create strong password"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Location block */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Location Details
              </span>
              <button
                type="button"
                onClick={handleUseBrowserLocation}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-600 hover:text-teal-700"
              >
                <MapPin className="w-3.5 h-3.5" /> Detect Browser Location
              </button>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street address or area"
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm"
              />
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="City"
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm"
              />
            </div>
          </div>

          {/* Role-specific sections */}
          {role === 'PATIENT' && (
            <div className="space-y-4 border-t border-slate-200 pt-4">
              <h2 className="text-sm font-bold text-slate-900">Patient Health &amp; Emergency Info</h2>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Age</label>
                  <input
                    type="number"
                    min={0}
                    max={130}
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Blood Group</label>
                  <select
                    value={patientBloodGroup}
                    onChange={(e) => setPatientBloodGroup(e.target.value as BloodGroup)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    {Object.entries(BLOOD_GROUP_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={emergencyName}
                  onChange={(e) => setEmergencyName(e.target.value)}
                  placeholder="Emergency contact name"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  value={emergencyRelation}
                  onChange={(e) => setEmergencyRelation(e.target.value)}
                  placeholder="Relationship"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="tel"
                  value={emergencyPhone}
                  onChange={(e) => setEmergencyPhone(e.target.value)}
                  placeholder="Emergency contact phone"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>
          )}

          {role === 'DOCTOR' && (
            <div className="space-y-4 border-t border-slate-200 pt-4">
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Doctor credentials enter <strong>Pending Verification</strong> upon registration.
                  Patients will clearly see your verification status until verified.
                </span>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <input
                  type="text"
                  required
                  value={specialization}
                  onChange={(e) => setSpecialization(e.target.value)}
                  placeholder="Specialization (e.g., Cardiology)"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  required
                  value={qualifications}
                  onChange={(e) => setQualifications(e.target.value)}
                  placeholder="Qualifications (e.g., MBBS, MD)"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  required
                  min={0}
                  value={experienceYears}
                  onChange={(e) => setExperienceYears(e.target.value)}
                  placeholder="Years of experience"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  required
                  value={registrationNumber}
                  onChange={(e) => setRegistrationNumber(e.target.value)}
                  placeholder="Medical Registration Number"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  value={registrationCouncil}
                  onChange={(e) => setRegistrationCouncil(e.target.value)}
                  placeholder="Medical Council / Board"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  required
                  value={hospitalName}
                  onChange={(e) => setHospitalName(e.target.value)}
                  placeholder="Hospital or Clinic Name"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="number"
                  required
                  min={0}
                  value={consultationFee}
                  onChange={(e) => setConsultationFee(e.target.value)}
                  placeholder="Consultation Fee"
                  className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>
          )}

          {role === 'DONOR' && (
            <div className="space-y-4 border-t border-slate-200 pt-4">
              <h2 className="text-sm font-bold text-slate-900">Donor Preferences &amp; Consent</h2>
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Blood Group</label>
                  <select
                    value={donorBloodGroup}
                    onChange={(e) => setDonorBloodGroup(e.target.value as BloodGroup)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    {Object.entries(BLOOD_GROUP_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Donation Type
                  </label>
                  <select
                    value={donationType}
                    onChange={(e) => setDonationType(e.target.value as 'BLOOD' | 'ORGAN' | 'BOTH')}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    <option value="BLOOD">Blood Donation</option>
                    <option value="ORGAN">Organ Interest Pledge</option>
                    <option value="BOTH">Both Blood &amp; Organ Interest</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Preferred Contact
                  </label>
                  <select
                    value={preferredContact}
                    onChange={(e) =>
                      setPreferredContact(e.target.value as 'IN_APP' | 'EMAIL' | 'PHONE')
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    <option value="IN_APP">In-App Messaging (Private)</option>
                    <option value="EMAIL">Email (Upon Consent)</option>
                    <option value="PHONE">Phone (Upon Consent)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2 text-xs text-slate-700">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isAvailable}
                    onChange={(e) => setIsAvailable(e.target.checked)}
                  />
                  Currently available for compatible blood donation requests
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={consentBloodDonation}
                    onChange={(e) => setConsentBloodDonation(e.target.checked)}
                  />
                  I consent to receive compatible blood donation request alerts (medical screening
                  will still be performed by clinicians)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={allowPhoneSharing}
                    onChange={(e) => setAllowPhoneSharing(e.target.checked)}
                  />
                  Allow sharing my phone number only with requestors I explicitly accept
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={consentOrganInterest}
                    onChange={(e) => setConsentOrganInterest(e.target.checked)}
                  />
                  Record my organ donation interest preference (informational only; governed by
                  authorised legal/medical registries)
                </label>
              </div>
            </div>
          )}

          {role === 'CARETAKER' && (
            <div className="space-y-4 border-t border-slate-200 pt-4">
              <h2 className="text-sm font-bold text-slate-900">Caretaker Patient Linking</h2>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Relationship to Patient
                  </label>
                  <input
                    type="text"
                    required
                    value={defaultRelationship}
                    onChange={(e) => setDefaultRelationship(e.target.value)}
                    placeholder="e.g., Daughter, Spouse, Nurse"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Patient Email to Request Link (Optional)
                  </label>
                  <input
                    type="email"
                    value={patientEmail}
                    onChange={(e) => setPatientEmail(e.target.value)}
                    placeholder="patient@example.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3.5 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-bold text-sm transition flex items-center justify-center gap-2 shadow-lg shadow-teal-900/15"
          >
            {submitting ? 'Creating Account...' : `Create ${role.toLowerCase()} Account`}
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
