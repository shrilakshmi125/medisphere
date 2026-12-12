import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  Bell,
  CalendarCheck,
  CheckCircle2,
  Droplets,
  FileText,
  HeartHandshake,
  Lock,
  MapPin,
  MessageSquare,
  Pill,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  Users
} from 'lucide-react';
import { BrandLogo, FeatureImage } from '../components/ui/Common';
import { useAuth } from '../context/AuthContext';
import { ASSETS } from '../assets';

const ROLE_PORTALS = [
  {
    role: 'PATIENT',
    title: 'Patient Portal',
    icon: Users,
    accent: 'from-teal-500 to-emerald-600',
    bg: 'bg-teal-50',
    text: 'text-teal-700',
    desc: 'Book verified doctor slots, manage medical records with an in-app viewer, track daily medicine doses, discover nearby hospitals, invite caretakers, and trigger SOS.'
  },
  {
    role: 'DOCTOR',
    title: 'Doctor Portal',
    icon: Stethoscope,
    accent: 'from-indigo-600 to-blue-700',
    bg: 'bg-indigo-50',
    text: 'text-indigo-700',
    desc: 'Publish non-overlapping appointment slots, review authorised patient reports, issue versioned prescriptions, coordinate with caretakers, and launch urgent donor requests.'
  },
  {
    role: 'DONOR',
    title: 'Blood & Organ Donor Portal',
    icon: Droplets,
    accent: 'from-rose-500 to-pink-600',
    bg: 'bg-rose-50',
    text: 'text-rose-700',
    desc: 'Control availability and contact consent, receive compatible urgent blood requests, coordinate securely with doctors and patients, and manage organ pledge preferences.'
  },
  {
    role: 'CARETAKER',
    title: 'Caretaker Portal',
    icon: HeartHandshake,
    accent: 'from-purple-600 to-violet-700',
    bg: 'bg-purple-50',
    text: 'text-purple-700',
    desc: 'Support linked patients under granular patient-controlled permissions—coordinating appointments, medication reminders, authorised records, and donor requests.'
  }
];

const FEATURES = [
  {
    icon: CalendarCheck,
    title: 'Conflict-Free Appointment Engine',
    desc: 'Doctors publish exact slots; database transactions guarantee simultaneous bookings never double-book.'
  },
  {
    icon: Droplets,
    title: 'Urgent Donor Matching & Consent',
    desc: 'Doctors trigger urgent compatible blood requests while protecting donor phone numbers until consented.'
  },
  {
    icon: Pill,
    title: 'Persistent Medicine Reminders',
    desc: 'Scheduled dose records recover after restarts, track taken/skipped/snoozed/missed doses, and alert caretakers.'
  },
  {
    icon: FileText,
    title: 'In-App Medical Document Vault',
    desc: 'Authenticated PDF and image viewing with per-record access grants and full audit trails.'
  },
  {
    icon: MessageSquare,
    title: 'Real-Time Multi-Party Messaging',
    desc: 'Role-verified Socket.IO messaging connecting Patient, Doctor, Caretaker, and consenting Donors.'
  },
  {
    icon: MapPin,
    title: 'Live OpenStreetMap Discovery',
    desc: 'Discover genuine nearby hospitals and pharmacies with Haversine distance and interactive Leaflet maps.'
  }
];

export function LandingPage() {
  const { user } = useAuth();

  const dashboardPath = user ? `/dashboard/${user.role.toLowerCase()}` : '/register';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Navigation */}
      <header className="sticky top-0 z-40 bg-white/85 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <a href="#top">
            <BrandLogo />
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#about" className="hover:text-slate-900 transition">
              About
            </a>
            <a href="#features" className="hover:text-slate-900 transition">
              Features
            </a>
            <a href="#portals" className="hover:text-slate-900 transition">
              Four Portals
            </a>
            <a href="#ecosystem" className="hover:text-slate-900 transition">
              Ecosystem
            </a>
            <a href="#contact" className="hover:text-slate-900 transition">
              Contact
            </a>
          </nav>

          <div className="flex items-center gap-3">
            {user ? (
              <Link
                to={dashboardPath}
                className="px-4 py-2 rounded-xl bg-[#0f2744] hover:bg-[#163861] text-white text-sm font-semibold transition flex items-center gap-2"
              >
                Open Dashboard <ArrowRight className="w-4 h-4" />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-100 transition"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold shadow-sm transition flex items-center gap-1.5"
                >
                  Get Started <ArrowRight className="w-4 h-4" />
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section id="top" className="navy-gradient text-white relative overflow-hidden">
        <div className="absolute inset-0 opacity-20 pointer-events-none">
          <div className="absolute -top-24 -right-24 w-96 h-96 rounded-full bg-teal-400 blur-3xl" />
          <div className="absolute -bottom-24 -left-24 w-96 h-96 rounded-full bg-purple-500 blur-3xl" />
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28 relative grid lg:grid-cols-2 gap-12 items-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55 }}
          >
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/15 text-teal-200 text-xs font-semibold mb-6">
              <ShieldCheck className="w-4 h-4" />
              Unified 4-Role Healthcare Coordination Platform
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold leading-tight tracking-tight">
              One Connected Ecosystem for{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-teal-300 to-purple-300">
                Every Care Journey.
              </span>
            </h1>
            <p className="mt-5 text-base sm:text-lg text-slate-200 leading-relaxed max-w-xl">
              MediSphere unites Patients, Doctors, Blood &amp; Organ Donors, and Caretakers into
              one secure, real-time clinical network—from transaction-safe appointment booking and
              urgent donor coordination to medication adherence and encrypted record sharing.
            </p>
            <div className="mt-8 flex flex-wrap gap-4">
              <Link
                to="/register"
                className="px-6 py-3.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-sm transition flex items-center gap-2 shadow-lg shadow-teal-950/30"
              >
                Get Started Free <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href="#ecosystem"
                className="px-6 py-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white font-semibold text-sm transition"
              >
                Explore Ecosystem
              </a>
            </div>

            <div className="mt-10 grid grid-cols-3 gap-4 pt-8 border-t border-white/10 text-xs sm:text-sm">
              <div>
                <p className="font-bold text-teal-300">4 Connected Roles</p>
                <p className="text-slate-300 mt-0.5">Patient, Doctor, Donor, Caretaker</p>
              </div>
              <div>
                <p className="font-bold text-purple-300">Zero Fake Data</p>
                <p className="text-slate-300 mt-0.5">100% real PostgreSQL persistence</p>
              </div>
              <div>
                <p className="font-bold text-white">Consent-First</p>
                <p className="text-slate-300 mt-0.5">Granular permissions &amp; audit logs</p>
              </div>
            </div>
          </motion.div>

          {/* Custom SVG Healthcare Ecosystem Illustration */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            className="relative"
          >
            <div className="rounded-3xl bg-white/10 border border-white/15 backdrop-blur-md p-6 sm:p-8 shadow-2xl">
              <FeatureImage
                src={ASSETS.landingHero}
                alt="Connected healthcare ecosystem"
                containerClassName="mb-5 border-white/20 bg-white/10"
                className="max-h-52 object-contain py-3"
              />
              <div className="grid grid-cols-2 gap-4">
                <div className="rounded-2xl bg-white/10 p-4 border border-teal-400/30">
                  <Users className="w-6 h-6 text-teal-300 mb-2" />
                  <h3 className="font-bold text-sm">Patient</h3>
                  <p className="text-xs text-slate-300 mt-1">
                    Controls record sharing, caretaker permissions, doses &amp; bookings
                  </p>
                </div>
                <div className="rounded-2xl bg-white/10 p-4 border border-indigo-400/30">
                  <Stethoscope className="w-6 h-6 text-indigo-300 mb-2" />
                  <h3 className="font-bold text-sm">Doctor</h3>
                  <p className="text-xs text-slate-300 mt-1">
                    Publishes slots, writes versioned Rx, triggers urgent donor requests
                  </p>
                </div>
                <div className="rounded-2xl bg-white/10 p-4 border border-rose-400/30">
                  <Droplets className="w-6 h-6 text-rose-300 mb-2" />
                  <h3 className="font-bold text-sm">Donor</h3>
                  <p className="text-xs text-slate-300 mt-1">
                    Receives compatible alerts with strict contact consent controls
                  </p>
                </div>
                <div className="rounded-2xl bg-white/10 p-4 border border-purple-400/30">
                  <HeartHandshake className="w-6 h-6 text-purple-300 mb-2" />
                  <h3 className="font-bold text-sm">Caretaker</h3>
                  <p className="text-xs text-slate-300 mt-1">
                    Coordinates care &amp; reminders with patient-approved access
                  </p>
                </div>
              </div>
              <div className="mt-5 rounded-2xl bg-slate-950/50 border border-white/10 p-4 flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-teal-200 font-medium">
                  <Activity className="w-4 h-4" /> Real-time Socket.IO + PostgreSQL Sync
                </span>
                <span className="px-2.5 py-1 rounded-full bg-teal-500/20 text-teal-200 font-semibold">
                  RBAC Secured
                </span>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* About Section */}
      <section id="about" className="py-20 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-2 gap-12 items-center">
          <div>
            <span className="text-xs font-bold uppercase tracking-widest text-teal-600">
              About MediSphere
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 mt-2">
              Healthcare fails when care participants work in silos.
            </h2>
            <p className="mt-4 text-slate-600 leading-relaxed">
              Patients juggle prescriptions and appointments alone, doctors struggle to locate
              compatible blood donors during emergencies, caretakers lack structured permissioned
              visibility, and donors have no privacy-safe way to respond quickly.
            </p>
            <p className="mt-3 text-slate-600 leading-relaxed">
              MediSphere connects all four accounts on one relational platform where every action—a
              booked slot, a new prescription revision, a due medication dose, or an urgent blood
              request—updates authorised stakeholders in real time.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            {[
              {
                icon: Lock,
                title: 'Zero-Trust Authorisation',
                desc: 'Backend RBAC & resource-level ownership checks on every clinical endpoint.'
              },
              {
                icon: Bell,
                title: 'Persistent Reminders',
                desc: 'Server-side cron scheduler recovers due and missed doses across restarts.'
              },
              {
                icon: UserCheck,
                title: 'Doctor Verification',
                desc: 'Unverified clinician signups are never misrepresented as verified.'
              },
              {
                icon: MapPin,
                title: 'Real Facility Data',
                desc: 'Live OpenStreetMap & Overpass discovery—never fabricated clinics.'
              }
            ].map((card) => (
              <div key={card.title} className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <card.icon className="w-6 h-6 text-teal-600 mb-3" />
                <h3 className="font-bold text-slate-900 text-sm">{card.title}</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{card.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Four Portals */}
      <section id="portals" className="py-20 bg-slate-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto">
            <span className="text-xs font-bold uppercase tracking-widest text-purple-600">
              Four Interconnected Portals
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 mt-2">
              Tailored workspaces built on one shared backbone
            </h2>
          </div>

          <div className="mt-12 grid md:grid-cols-2 lg:grid-cols-4 gap-6">
            {ROLE_PORTALS.map((portal) => (
              <motion.div
                key={portal.role}
                whileHover={{ y: -4 }}
                className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm flex flex-col justify-between"
              >
                <div>
                  <div className={`w-12 h-12 rounded-2xl ${portal.bg} ${portal.text} flex items-center justify-center mb-4`}>
                    <portal.icon className="w-6 h-6" />
                  </div>
                  <h3 className="font-bold text-lg text-slate-900">{portal.title}</h3>
                  <p className="text-sm text-slate-600 mt-2 leading-relaxed">{portal.desc}</p>
                </div>
                <Link
                  to={`/register?role=${portal.role}`}
                  className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-teal-600 hover:text-teal-700"
                >
                  Register as {portal.role.toLowerCase()} <ArrowRight className="w-4 h-4" />
                </Link>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* How It Works & Ecosystem Connections */}
      <section id="ecosystem" className="py-20 bg-white border-y border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-widest text-teal-600">
              How MediSphere Works
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 mt-2">
              All 4 roles connected in real clinical workflows
            </h2>
          </div>

          <div className="mt-10 grid md:grid-cols-3 gap-6">
            {[
              {
                step: '01',
                title: 'Register & Configure Consent',
                desc: 'Create your role account. Patients set emergency contacts and caretaker permissions; donors set blood group & contact consent.'
              },
              {
                step: '02',
                title: 'Coordinate Care & Records',
                desc: 'Doctors publish slots and issue versioned prescriptions; patients book slots, upload reports, and schedule medication doses.'
              },
              {
                step: '03',
                title: 'Respond in Real Time',
                desc: 'Urgent donor requests notify compatible donors immediately; due doses and messages arrive live via Socket.IO.'
              }
            ].map((item) => (
              <div key={item.step} className="rounded-2xl border border-slate-200 p-6 bg-slate-50/70">
                <span className="text-xs font-black tracking-widest text-purple-600">
                  STEP {item.step}
                </span>
                <h3 className="text-lg font-bold text-slate-900 mt-2">{item.title}</h3>
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="py-20 bg-slate-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto">
            <span className="text-xs font-bold uppercase tracking-widest text-teal-600">
              Why Choose MediSphere
            </span>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-slate-900 mt-2">
              Production engineering for sensitive care workflows
            </h2>
          </div>

          <div className="mt-12 grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {FEATURES.map((f) => (
              <div
                key={f.title}
                className="rounded-2xl bg-white border border-slate-200 p-6 shadow-xs hover:shadow-md transition"
              >
                <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center mb-4">
                  <f.icon className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-slate-900">{f.title}</h3>
                <p className="text-sm text-slate-600 mt-2 leading-relaxed">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Contact / CTA Section */}
      <section id="contact" className="py-20 navy-gradient text-white">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <h2 className="text-3xl sm:text-4xl font-extrabold">
            Ready to experience connected healthcare?
          </h2>
          <p className="mt-4 text-slate-300 max-w-2xl mx-auto">
            Create an account as a Patient, Doctor, Donor, or Caretaker. Every dashboard starts clean
            and reflects only your verified actions and records.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            <Link
              to="/register"
              className="px-6 py-3.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-sm transition flex items-center gap-2"
            >
              Create Account <CheckCircle2 className="w-4 h-4" />
            </Link>
            <Link
              to="/login"
              className="px-6 py-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white font-semibold text-sm transition"
            >
              Sign In to Existing Account
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-slate-950 text-slate-400 py-10 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
          <BrandLogo dark />
          <div className="flex flex-wrap gap-6">
            <a href="#about" className="hover:text-white transition">
              About
            </a>
            <a href="#features" className="hover:text-white transition">
              Features
            </a>
            <a href="#portals" className="hover:text-white transition">
              Portals
            </a>
            <Link to="/login" className="hover:text-white transition">
              Login
            </Link>
            <Link to="/register" className="hover:text-white transition">
              Register
            </Link>
          </div>
          <p>© {new Date().getFullYear()} MediSphere Healthcare Ecosystem</p>
        </div>
      </footer>
    </div>
  );
}
