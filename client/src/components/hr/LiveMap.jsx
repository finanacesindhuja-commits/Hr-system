import React, { useState, useEffect, useRef, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { motion } from 'framer-motion';
import { Map as MapIcon, Navigation, History, X, UserCheck, UserX, ChevronRight, Calendar, Globe } from 'lucide-react';
import axios from 'axios';
import { getTodayIST, formatTimeIST } from '../../utils/dateUtils';

delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';
const api = axios.create({ baseURL: `${BASE_URL}/api` });

// Custom dot icon
function dotIcon(color, size = 14) {
  return L.divIcon({
    className: '',
    html: `<div style="
      width:${size}px;height:${size}px;
      background:${color};
      border:2.5px solid white;
      border-radius:50%;
      box-shadow:0 0 8px ${color};
    "></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size],
  });
}

// Start/End pin icons
function pinIcon(color, label) {
  return L.divIcon({
    className: '',
    html: `<div style="text-align:center;">
      <div style="
        background:${color};color:white;font-size:9px;font-weight:900;
        padding:2px 6px;border-radius:4px;white-space:nowrap;
        box-shadow:0 2px 6px rgba(0,0,0,0.4);
      ">${label}</div>
      <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:8px solid ${color};margin:0 auto;"></div>
    </div>`,
    iconSize: [50, 28],
    iconAnchor: [25, 28],
  });
}

function isValidCoord(lat, lng) {
  return !Number.isNaN(lat) && !Number.isNaN(lng) && (lat !== 0 || lng !== 0);
}

function toISTDateString(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function MapInvalidator() {
  const map = useMap();

  useEffect(() => {
    const t1 = setTimeout(() => map.invalidateSize(), 150);
    const t2 = setTimeout(() => map.invalidateSize(), 450);

    const container = map.getContainer();
    let observer;
    if (typeof ResizeObserver !== 'undefined' && container) {
      observer = new ResizeObserver(() => map.invalidateSize());
      observer.observe(container);
    }

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      if (observer) observer.disconnect();
    };
  }, [map]);

  return null;
}

function FitBounds({ path, markers, resetKey }) {
  const map = useMap();
  const lastFittedKey = useRef('');

  useEffect(() => {
    if (path && path.length > 1) {
      map.fitBounds(L.latLngBounds(path), { padding: [60, 60] });
    } else if (path && path.length === 1) {
      map.setView(path[0], 15);
    } else if (markers && markers.length > 0 && lastFittedKey.current !== resetKey) {
      lastFittedKey.current = resetKey;
      map.fitBounds(
        L.latLngBounds(markers.map((m) => [m.latitude, m.longitude])),
        { padding: [80, 80], maxZoom: 14 }
      );
    }
  }, [path, markers, resetKey, map]);

  return null;
}

export default function LiveMap({ socket, staff, attendance }) {
  const todayIST = getTodayIST();
  const [selectedDate, setSelectedDate] = useState(() => todayIST);
  const [showAllKnown, setShowAllKnown] = useState(false);
  const [historicalAttendance, setHistoricalAttendance] = useState([]);
  const [loadingDate, setLoadingDate] = useState(false);

  const [activeDots, setActiveDots] = useState({});
  const [movingIds, setMovingIds] = useState(new Set());
  const [selectedStaff, setSelectedStaff] = useState(null); // { staff_id, name }
  const [route, setRoute] = useState([]); // [[lat,lng], ...]
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [routeNotice, setRouteNotice] = useState('');
  const [useFallbackTiles, setUseFallbackTiles] = useState(false);
  const movingTimers = useRef({});
  const liveSocketDotsRef = useRef({});

  const isLiveToday = selectedDate === todayIST;

  useEffect(() => {
    setSelectedStaff(null);
    setRoute([]);
    setRouteNotice('');
    if (isLiveToday) {
      setHistoricalAttendance([]);
      return;
    }

    let cancelled = false;
    setLoadingDate(true);
    api
      .get(`/hr/attendance?date=${selectedDate}`)
      .then(({ data }) => {
        if (!cancelled) setHistoricalAttendance(data || []);
      })
      .catch((err) => {
        console.error('Historical attendance fetch error:', err);
        if (!cancelled) setHistoricalAttendance([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingDate(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDate, isLiveToday]);

  const dateAttendance = useMemo(() => {
    if (isLiveToday) {
      return (attendance || []).filter((a) => a.date === todayIST && a.check_in);
    }
    return (historicalAttendance || []).filter((a) => a.check_in || a.check_out);
  }, [isLiveToday, attendance, todayIST, historicalAttendance]);

  const checkedInIds = useMemo(() => {
    return new Set(dateAttendance.map((a) => String(a.staff_id).trim().toUpperCase()));
  }, [dateAttendance]);

  const isLiveTodayRef = useRef(isLiveToday);
  useEffect(() => {
    isLiveTodayRef.current = isLiveToday;
  }, [isLiveToday]);

  useEffect(() => {
    const attendanceMap = new Map();
    dateAttendance.forEach((a) => {
      const id = String(a.staff_id).trim().toUpperCase();
      if (!attendanceMap.has(id)) attendanceMap.set(id, a);
    });

    const staffNameMap = new Map(
      (staff || []).map((s) => [String(s.staff_id).trim().toUpperCase(), s.name])
    );

    if (!isLiveToday) {
      const histDots = {};
      dateAttendance.forEach((a) => {
        const id = String(a.staff_id).trim().toUpperCase();
        const lat = parseFloat(a.check_out_lat ?? a.check_in_lat);
        const lng = parseFloat(a.check_out_lng ?? a.check_in_lng);
        if (isValidCoord(lat, lng)) {
          histDots[id] = {
            staff_id: id,
            name: a.staff?.name || staffNameMap.get(id) || id,
            latitude: lat,
            longitude: lng,
            timestamp: a.check_out || a.check_in,
          };
        }
      });
      setActiveDots(histDots);
      return;
    }

    const nextDots = {};

    if (Array.isArray(staff)) {
      staff.forEach((s) => {
        const id = String(s.staff_id).trim().toUpperCase();
        const att = attendanceMap.get(id);
        const activeToday = toISTDateString(s.last_active) === todayIST;
        const hasSocketToday = Boolean(liveSocketDotsRef.current[id]);

        if (!showAllKnown && !checkedInIds.has(id) && !activeToday && !hasSocketToday) {
          return;
        }

        const staffLat = parseFloat(s.current_lat);
        const staffLng = parseFloat(s.current_lng);
        const attLat = parseFloat(att?.check_out_lat ?? att?.check_in_lat);
        const attLng = parseFloat(att?.check_out_lng ?? att?.check_in_lng);

        const lat = isValidCoord(staffLat, staffLng) ? staffLat : attLat;
        const lng = isValidCoord(staffLat, staffLng) ? staffLng : attLng;
        if (!isValidCoord(lat, lng)) return;

        const socketDot = liveSocketDotsRef.current[id];
        const socketTs = socketDot?.timestamp ? new Date(socketDot.timestamp).getTime() : 0;
        const staffTs = s.last_active ? new Date(s.last_active).getTime() : 0;

        if (socketDot && socketTs >= staffTs) {
          nextDots[id] = socketDot;
        } else {
          nextDots[id] = {
            staff_id: id,
            name: s.name || id,
            latitude: lat,
            longitude: lng,
            timestamp: s.last_active || att?.check_out || att?.check_in || null,
          };
        }
      });
    }

    // Also include any checked-in staff or live socket dots not found in staff array
    attendanceMap.forEach((att, id) => {
      if (nextDots[id]) return;
      const lat = parseFloat(att.check_out_lat ?? att.check_in_lat);
      const lng = parseFloat(att.check_out_lng ?? att.check_in_lng);
      if (isValidCoord(lat, lng)) {
        nextDots[id] = {
          staff_id: id,
          name: att.staff?.name || staffNameMap.get(id) || id,
          latitude: lat,
          longitude: lng,
          timestamp: att.check_out || att.check_in || null,
        };
      }
    });

    Object.entries(liveSocketDotsRef.current).forEach(([id, dot]) => {
      if (!nextDots[id]) nextDots[id] = dot;
    });

    setActiveDots(nextDots);
  }, [isLiveToday, showAllKnown, staff, dateAttendance, checkedInIds, todayIST]);

  useEffect(() => {
    if (!socket) return;

    const handleLiveLocation = (data) => {
      if (!data || !data.staff_id) return;
      const id = String(data.staff_id).trim().toUpperCase();
      const lat = parseFloat(data.latitude ?? data.lat);
      const lng = parseFloat(data.longitude ?? data.lng);
      if (!isValidCoord(lat, lng)) return;

      const dot = {
        ...data,
        staff_id: id,
        name: data.name || id,
        latitude: lat,
        longitude: lng,
        timestamp: data.timestamp || new Date().toISOString(),
      };
      liveSocketDotsRef.current[id] = dot;

      if (isLiveTodayRef.current) {
        setActiveDots((prev) => ({
          ...prev,
          [id]: {
            ...prev[id],
            ...dot,
            name: data.name || prev[id]?.name || id,
          },
        }));
      }

      setMovingIds((prev) => new Set([...prev, id]));
      clearTimeout(movingTimers.current[id]);
      movingTimers.current[id] = setTimeout(() => {
        setMovingIds((prev) => {
          const n = new Set(prev);
          n.delete(id);
          return n;
        });
      }, 30000);
    };

    socket.on('live-location', handleLiveLocation);
    return () => {
      socket.off('live-location', handleLiveLocation);
    };
  }, [socket]);

  useEffect(() => {
    const timers = movingTimers.current;
    return () => {
      Object.values(timers).forEach((t) => clearTimeout(t));
    };
  }, []);

  // Auto-fetch route when a staff is selected
  const selectStaff = async (staff_id, name) => {
    setRouteNotice('');
    if (selectedStaff?.staff_id === staff_id) {
      setSelectedStaff(null);
      setRoute([]);
      return;
    }
    setSelectedStaff({ staff_id, name });
    setRoute([]);
    setLoadingRoute(true);
    try {
      const { data } = await api.get(`/hr/staff/route/${staff_id}?date=${selectedDate}`);
      const points = (data || [])
        .map((loc) => [parseFloat(loc.latitude ?? loc.lat), parseFloat(loc.longitude ?? loc.lng)])
        .filter(([lat, lng]) => isValidCoord(lat, lng));
      if (points.length > 0) {
        setRoute(points);
        if (points.length === 1) {
          setRouteNotice('Only 1 location point logged on this date.');
        }
      } else {
        setRoute([]);
        setRouteNotice(`No travel history found for ${selectedDate}.`);
      }
    } catch (err) {
      console.error('Route fetch error:', err);
      setRouteNotice(err.response?.data?.error || 'Failed to load travel route.');
    } finally {
      setLoadingRoute(false);
    }
  };

  const dots = Object.values(activeDots);
  const allKnownAvailableCount = useMemo(
    () => (staff || []).filter((s) => isValidCoord(parseFloat(s.current_lat), parseFloat(s.current_lng))).length,
    [staff]
  );
  const centerPosition = [10.7672, 79.6421];
  const fitResetKey = `${selectedDate}-${showAllKnown}`;

  return (
    <div className="glass-card !p-0 overflow-hidden shadow-2xl border border-white/5 h-[700px] flex flex-col relative">
      {/* Header */}
      <div className="z-[1000] p-5 border-b border-white/10 flex flex-wrap gap-3 justify-between items-center bg-slate-900/90 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <MapIcon className="w-6 h-6 text-cyan-400" />
          <div>
            <h3 className="font-outfit font-black uppercase tracking-tighter text-xl">
              {isLiveToday ? 'Live Field Tracking' : `Route Archive · ${selectedDate}`}
            </h3>
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">
              {isLiveToday
                ? showAllKnown
                  ? 'Showing all staff last known GPS locations'
                  : "Today's active & checked-in field staff"
                : 'Select any date to replay past routes'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-3 py-1.5">
            <Calendar className="w-3.5 h-3.5 text-cyan-400" />
            <input
              type="date"
              max={todayIST}
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value || todayIST)}
              className="bg-transparent text-xs font-bold text-white outline-none"
            />
            {!isLiveToday && (
              <button
                onClick={() => setSelectedDate(todayIST)}
                className="text-[10px] font-black uppercase text-cyan-400 hover:text-cyan-300 ml-1"
              >
                Today
              </button>
            )}
          </div>

          {isLiveToday && (
            <button
              onClick={() => setShowAllKnown((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest border transition-all ${
                showAllKnown
                  ? 'bg-indigo-500 text-white border-indigo-400'
                  : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
              }`}
            >
              <Globe className="w-3 h-3" />
              {showAllKnown ? 'All Last Known' : 'Checked-In Only'}
            </button>
          )}

          <div className="flex items-center gap-2 px-3 py-1.5 bg-cyan-500/10 border border-cyan-500/20 rounded-full">
            <UserCheck className="w-3 h-3 text-cyan-400" />
            <span className="text-[10px] font-black text-cyan-400 uppercase tracking-widest">
              {loadingDate ? '...' : `${checkedInIds.size} Checked In`}
            </span>
          </div>
          {isLiveToday && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-500/10 border border-emerald-500/20 rounded-full">
              <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
              <span className="text-[10px] font-black text-emerald-400 uppercase tracking-widest">{movingIds.size} Moving</span>
            </div>
          )}

          {selectedStaff && (
            <motion.div
              initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}
              className="flex items-center gap-3 bg-amber-500/10 border border-amber-500/20 px-4 py-2 rounded-xl"
            >
              <History className="w-4 h-4 text-amber-400" />
              <span className="text-xs font-black uppercase text-amber-400">
                {loadingRoute ? 'Loading route...' : routeNotice ? `${selectedStaff.name}: ${routeNotice}` : `Route: ${selectedStaff.name}`}
              </span>
              <button onClick={() => { setSelectedStaff(null); setRoute([]); setRouteNotice(''); }} className="p-1 hover:bg-white/10 rounded-full">
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </motion.div>
          )}
        </div>
      </div>

      {/* Map */}
      <div className="flex-1 relative z-10 min-h-[450px]">
        <div className="absolute inset-0">
          <MapContainer center={centerPosition} zoom={13} style={{ height: '100%', width: '100%', background: '#020617' }}>
            <MapInvalidator />
            <TileLayer
              key={useFallbackTiles ? 'esri' : 'osm'}
              url={
                useFallbackTiles
                  ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
                  : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
              }
              attribution={useFallbackTiles ? 'Tiles &copy; Esri' : '&copy; OpenStreetMap contributors'}
              maxZoom={19}
              eventHandlers={{
                tileerror: () => {
                  if (!useFallbackTiles) setUseFallbackTiles(true);
                },
              }}
            />

          {/* All staff markers */}
          {dots.map((dot) => {
            const isMoving = isLiveToday && movingIds.has(dot.staff_id);
            const isSelected = selectedStaff?.staff_id === dot.staff_id;
            const lastSeenText = dot.timestamp ? `${toISTDateString(dot.timestamp)} ${formatTimeIST(dot.timestamp) || ''}` : null;
            return (
              <Marker
                key={dot.staff_id}
                position={[dot.latitude, dot.longitude]}
                icon={dotIcon(isSelected ? '#f59e0b' : isMoving ? '#10b981' : '#06b6d4', isSelected ? 18 : 14)}
                eventHandlers={{ click: () => selectStaff(dot.staff_id, dot.name) }}
              >
                <Popup className="premium-popup">
                  <div className="p-3 min-w-[180px]">
                    <p className="text-sm font-black uppercase text-slate-800 mb-1">{dot.name}</p>
                    <p className="text-[10px] text-slate-500 mb-1">ID: {dot.staff_id}</p>
                    {lastSeenText && (
                      <p className="text-[10px] text-slate-500 mb-1">Last Seen: {lastSeenText}</p>
                    )}
                    <p className="text-[10px] mb-3">
                      Status: <span className={`font-bold ${isMoving ? 'text-emerald-600' : 'text-blue-500'}`}>
                        {isLiveToday ? (isMoving ? '🟢 Moving' : '🔵 Static') : `📅 ${selectedDate}`}
                      </span>
                    </p>
                    <button
                      onClick={() => selectStaff(dot.staff_id, dot.name)}
                      className="w-full bg-amber-500 text-white text-[10px] font-black uppercase py-2 rounded-lg hover:bg-amber-400 transition-colors flex items-center justify-center gap-2"
                    >
                      <History className="w-3 h-3" />
                      {isSelected ? 'Hide Route' : 'Show Full Route'}
                    </button>
                    <button
                      onClick={() => window.open(`https://www.google.com/maps?q=${dot.latitude},${dot.longitude}`, '_blank')}
                      className="w-full mt-2 bg-slate-100 text-slate-800 text-[10px] font-black uppercase py-2 rounded-lg hover:bg-white transition-colors flex items-center justify-center gap-2 border border-slate-200"
                    >
                      <Navigation className="w-3 h-3" /> Google Maps
                    </button>
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {/* Selected staff route */}
          {route.length > 1 && (
            <>
              <Polyline
                positions={route}
                pathOptions={{ color: '#f59e0b', weight: 5, opacity: 0.9, dashArray: '10, 6' }}
              />
              <Marker position={route[0]} icon={pinIcon('#10b981', '▶ START')} />
              <Marker position={route[route.length - 1]} icon={pinIcon('#ef4444', 'END ■')} />
            </>
          )}

          {route.length === 1 && (
            <Marker position={route[0]} icon={pinIcon('#10b981', '● POINT')} />
          )}

            <FitBounds path={route.length > 0 ? route : null} markers={route.length === 0 ? dots : null} resetKey={fitResetKey} />
          </MapContainer>
        </div>

        <style dangerouslySetInnerHTML={{ __html: `
          .premium-popup .leaflet-popup-content-wrapper { background:white; border-radius:12px; padding:0; box-shadow:0 10px 30px rgba(0,0,0,0.3); }
          .premium-popup .leaflet-popup-content { margin:0; }
          .leaflet-container { font-family:inherit; }
        `}} />
      </div>

      {/* Footer: Staff List */}
      <div className="z-[1000] p-4 border-t border-white/10 bg-slate-900/90 backdrop-blur-md">
        {dots.length > 0 ? (
          <div className="flex gap-2 flex-wrap">
            {dots.map((dot) => {
              const isMoving = isLiveToday && movingIds.has(dot.staff_id);
              const isSelected = selectedStaff?.staff_id === dot.staff_id;
              return (
                <button
                  key={dot.staff_id}
                  onClick={() => selectStaff(dot.staff_id, dot.name)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-[10px] font-bold border transition-all whitespace-nowrap ${
                    isSelected
                      ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                      : isMoving
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:border-emerald-400'
                      : 'bg-white/5 border-white/10 text-slate-300 hover:border-cyan-500/50'
                  }`}
                >
                  <div className={`w-2 h-2 rounded-full ${isSelected ? 'bg-amber-400' : isMoving ? 'bg-emerald-400 animate-pulse' : 'bg-cyan-500'}`} />
                  {dot.name}
                  {isSelected && <span className="text-amber-400 uppercase ml-1">· Route</span>}
                  {!isSelected && isMoving && <span className="text-emerald-400 uppercase ml-1">· Moving</span>}
                  <ChevronRight className="w-3 h-3 opacity-50" />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-3 py-1">
            <UserX className="w-4 h-4 text-slate-600" />
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">
              {loadingDate ? 'Loading field logs...' : `No field staff check-ins on ${selectedDate}`}
            </p>
            {isLiveToday && !showAllKnown && allKnownAvailableCount > 0 && (
              <button
                onClick={() => setShowAllKnown(true)}
                className="px-3 py-1 rounded-full bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/30 text-[10px] font-black uppercase tracking-widest transition-colors"
              >
                Show {allKnownAvailableCount} Last Known Locations
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
