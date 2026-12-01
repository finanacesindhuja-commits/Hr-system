import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Lock, User, ShieldCheck, ArrowRight, AlertCircle, MapPin, RefreshCw, ExternalLink } from 'lucide-react';
import axios from 'axios';

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';
const api = axios.create({ baseURL: `${BASE_URL}/api` });

function requestGeoPosition(timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Geolocation not supported in this browser'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
      },
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 }
    );
  });
}

export default function Login() {
  const [staffId, setStaffId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [pinStatus, setPinStatus] = useState('pinning'); // 'pinning' | 'pinned' | 'error'
  const [pinnedLocation, setPinnedLocation] = useState(null);
  const [pinMessage, setPinMessage] = useState('Pinning current location...');

  const navigate = useNavigate();

  const captureLocationPin = useCallback(async (timeoutMs = 8000) => {
    setPinStatus('pinning');
    setPinMessage('Pinning current location...');
    try {
      const coords = await requestGeoPosition(timeoutMs);
      setPinnedLocation(coords);
      setPinStatus('pinned');
      setPinMessage(`Pinned (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`);
      return coords;
    } catch (geoErr) {
      setPinStatus('error');
      if (geoErr?.code === 1) {
        setPinMessage('Location permission denied. Allow GPS to pin.');
      } else {
        setPinMessage('Location unavailable. Tap Pin to retry.');
      }
      return null;
    }
  }, []);

  useEffect(() => {
    captureLocationPin(8000);
  }, [captureLocationPin]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      let coords = pinnedLocation;
      if (!coords && pinStatus !== 'error') {
        coords = await captureLocationPin(3500);
      }

      const payload = {
        staff_id: staffId,
        password,
        ...(coords ? { latitude: coords.lat, longitude: coords.lng } : {}),
      };

      const { data } = await api.post('/auth/login', payload);
      if (data.success) {
        if (data.user.role?.toLowerCase() !== 'hr') {
          setError(`Access Denied: Restricted to HR Administration only.`);
          return;
        }
        localStorage.setItem('user', JSON.stringify(data.user));
        if (!data.user.is_password_set) {
          navigate('/change-password');
        } else {
          navigate('/hr-dashboard');
        }
      }
    } catch (err) {
      if (!err.response) {
        setError('Connection failed. Server unreachable.');
      } else if (err.response.status >= 500) {
        setError(err.response.data?.error || 'Server error. Please check backend logs.');
      } else {
        setError(err.response.data?.error || 'Invalid credentials. Check ID and Password.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#020617] relative overflow-hidden">
      {/* Background Aesthetics */}
      <div className="absolute inset-0 z-0">
         <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-cyan-500/10 blur-[120px] rounded-full" />
         <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-blue-500/10 blur-[120px] rounded-full" />
         <div className="absolute inset-0 opacity-[0.03]" style={{ backgroundImage: 'radial-gradient(circle, #fff 1px, transparent 1px)', backgroundSize: '30px 30px' }} />
      </div>

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md z-10"
      >
        <div className="text-center mb-10">
          <motion.div 
            initial={{ y: -20 }}
            animate={{ y: 0 }}
            className="w-20 h-20 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-3xl mx-auto mb-6 flex items-center justify-center shadow-2xl shadow-cyan-500/20"
          >
            <ShieldCheck className="w-10 h-10 text-white" />
          </motion.div>
          <h1 className="text-4xl font-black font-outfit text-white tracking-tighter mb-2 uppercase">HR PORTAL</h1>
          <p className="text-slate-500 text-sm font-bold uppercase tracking-[0.2em]">Enterprise Security Access</p>
        </div>

        <div className="glass-card bg-slate-900/40 border-white/5 backdrop-blur-2xl shadow-2xl p-8 rounded-[2rem]">
          <form onSubmit={handleLogin} className="space-y-6">
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">Administration ID</label>
              <div className="relative group">
                <User className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 w-5 h-5 group-focus-within:text-cyan-400 transition-colors" />
                <input
                  type="text"
                  placeholder="STF-001"
                  className="w-full bg-slate-900/50 border border-white/10 rounded-2xl py-4 pl-12 pr-4 text-white focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500/20 transition-all font-bold placeholder:text-slate-700"
                  value={staffId}
                  onChange={(e) => setStaffId(e.target.value.toUpperCase())}
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase tracking-widest text-slate-500 ml-1">Access Password</label>
              <div className="relative group">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 w-5 h-5 group-focus-within:text-cyan-400 transition-colors" />
                <input
                  type="password"
                  placeholder="••••••••"
                  className="w-full bg-slate-900/50 border border-white/10 rounded-2xl py-4 pl-12 pr-4 text-white focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500/20 transition-all font-bold placeholder:text-slate-700"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
            </div>

            {/* Login Location Pin Status */}
            <div className={`flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border text-xs transition-all ${
              pinStatus === 'pinned'
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                : pinStatus === 'pinning'
                ? 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                : 'bg-white/5 border-white/10 text-slate-400'
            }`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <MapPin className={`w-4 h-4 flex-shrink-0 ${
                  pinStatus === 'pinned' ? 'text-emerald-400' : pinStatus === 'pinning' ? 'text-amber-400 animate-pulse' : 'text-slate-400'
                }`} />
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-widest leading-tight">
                    {pinStatus === 'pinned' ? 'Location Pinned' : pinStatus === 'pinning' ? 'Pinning GPS...' : 'Location Pin'}
                  </p>
                  <p className="text-[11px] font-mono truncate opacity-90">{pinMessage}</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                {pinnedLocation && (
                  <a
                    href={`https://www.google.com/maps?q=${pinnedLocation.lat},${pinnedLocation.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="View pinned location on Google Maps"
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => captureLocationPin(8000)}
                  disabled={pinStatus === 'pinning'}
                  title="Re-pin current location"
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-black uppercase tracking-wider text-white transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${pinStatus === 'pinning' ? 'animate-spin' : ''}`} />
                  Pin
                </button>
              </div>
            </div>

            <AnimatePresence>
              {error && (
                <motion.div 
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="flex items-center gap-2 text-rose-500 text-xs font-bold justify-center bg-rose-500/10 py-3 rounded-xl border border-rose-500/20"
                >
                  <AlertCircle className="w-4 h-4" /> {error}
                </motion.div>
              )}
            </AnimatePresence>

            <button 
                type="submit" 
                disabled={isSubmitting}
                className="w-full relative group overflow-hidden bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 py-4 rounded-2xl text-white font-black text-xs uppercase tracking-[0.2em] shadow-2xl shadow-cyan-600/20 transition-all active:scale-95 disabled:opacity-50 disabled:pointer-events-none"
            >
              <span className="flex items-center justify-center gap-2">
                {isSubmitting ? 'Authenticating...' : 'Sign In to Dashboard'}
                {!isSubmitting && <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />}
              </span>
            </button>
          </form>

          <p className="text-center mt-8 text-[10px] text-slate-600 font-bold uppercase tracking-widest">
            Cloud Security V2.4 © 2026
          </p>
        </div>
      </motion.div>
    </div>
  );
}
