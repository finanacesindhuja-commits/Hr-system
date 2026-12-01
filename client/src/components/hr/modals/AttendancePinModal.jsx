import React, { useState, useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { X, MapPin, Navigation, LogIn, LogOut, Route } from 'lucide-react';
import axios from 'axios';
import { formatTimeIST } from '../../../utils/dateUtils';

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';
const api = axios.create({ baseURL: `${BASE_URL}/api` });

function isValidCoord(lat, lng) {
  const nLat = parseFloat(lat);
  const nLng = parseFloat(lng);
  return !Number.isNaN(nLat) && !Number.isNaN(nLng) && (nLat !== 0 || nLng !== 0);
}

function pinIcon(color, label) {
  return L.divIcon({
    className: '',
    html: `<div style="text-align:center;">
      <div style="
        background:${color};color:white;font-size:9px;font-weight:900;
        padding:2px 6px;border-radius:4px;white-space:nowrap;
        box-shadow:0 2px 6px rgba(0,0,0,0.45);
      ">${label}</div>
      <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:8px solid ${color};margin:0 auto;"></div>
    </div>`,
    iconSize: [54, 28],
    iconAnchor: [27, 28],
  });
}

function MapViewportSync({ points }) {
  const map = useMap();

  useEffect(() => {
    const t1 = setTimeout(() => map.invalidateSize(), 150);
    const t2 = setTimeout(() => {
      map.invalidateSize();
      if (points.length > 1) {
        map.fitBounds(L.latLngBounds(points), { padding: [50, 50] });
      } else if (points.length === 1) {
        map.setView(points[0], 16);
      }
    }, 300);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [map, points]);

  return null;
}

export default function AttendancePinModal({ record, onClose }) {
  const [routeState, setRouteState] = useState({ key: '', points: [] });
  const [useFallbackTiles, setUseFallbackTiles] = useState(false);

  const recordKey = record ? `${record.staff_id}-${record.date}` : '';
  const loading = Boolean(record) && routeState.key !== recordKey;
  const routePoints = useMemo(
    () => (routeState.key === recordKey ? routeState.points : []),
    [routeState, recordKey]
  );

  useEffect(() => {
    if (!record) return;
    const key = `${record.staff_id}-${record.date}`;
    let cancelled = false;
    api
      .get(`/hr/staff/route/${record.staff_id}?date=${record.date}`)
      .then(({ data }) => {
        if (cancelled) return;
        const pts = (data || [])
          .filter((p) => isValidCoord(p.latitude ?? p.lat, p.longitude ?? p.lng))
          .map((p) => ({
            lat: parseFloat(p.latitude ?? p.lat),
            lng: parseFloat(p.longitude ?? p.lng),
            timestamp: p.timestamp,
          }));
        setRouteState({ key, points: pts });
      })
      .catch(() => {
        if (!cancelled) setRouteState({ key, points: [] });
      });

    return () => {
      cancelled = true;
    };
  }, [record]);

  const checkInCoord = useMemo(() => {
    if (!record || !isValidCoord(record.check_in_lat, record.check_in_lng)) return null;
    return [parseFloat(record.check_in_lat), parseFloat(record.check_in_lng)];
  }, [record]);

  const checkOutCoord = useMemo(() => {
    if (!record || !isValidCoord(record.check_out_lat, record.check_out_lng)) return null;
    return [parseFloat(record.check_out_lat), parseFloat(record.check_out_lng)];
  }, [record]);

  const polyline = useMemo(() => routePoints.map((p) => [p.lat, p.lng]), [routePoints]);

  const allPoints = useMemo(() => {
    const pts = [...polyline];
    if (checkInCoord) pts.push(checkInCoord);
    if (checkOutCoord) pts.push(checkOutCoord);
    return pts;
  }, [polyline, checkInCoord, checkOutCoord]);

  if (!record) return null;

  const center = allPoints[0] || [10.7672, 79.6421];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="relative w-full max-w-3xl bg-slate-900 border border-white/10 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-white/10 flex justify-between items-center bg-slate-900/95 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-500/15 border border-cyan-500/30">
              <MapPin className="w-5 h-5 text-cyan-400" />
            </div>
            <div>
              <h3 className="text-lg font-black font-outfit uppercase tracking-tight text-white">
                {record.staff?.name || record.staff_id} · Location Pin
              </h3>
              <p className="text-[11px] text-slate-400 font-bold uppercase tracking-widest">
                {record.staff_id} • {record.date}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-white/10 rounded-xl transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1">
          {/* Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 border-b border-white/10 bg-slate-950/60">
          <div className="p-3 rounded-xl bg-white/5 border border-white/5">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 flex items-center gap-1">
                <LogIn className="w-3 h-3" /> Check-In Pin
              </span>
              {checkInCoord && (
                <a
                  href={`https://www.google.com/maps?q=${checkInCoord[0]},${checkInCoord[1]}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] font-bold text-cyan-400 hover:underline flex items-center gap-1"
                >
                  <Navigation className="w-3 h-3" /> Maps
                </a>
              )}
            </div>
            <p className="text-xs font-mono text-slate-300">
              {checkInCoord ? `${checkInCoord[0].toFixed(5)}, ${checkInCoord[1].toFixed(5)}` : 'Not recorded'}
            </p>
            {record.check_in && (
              <p className="text-[10px] text-slate-500 mt-0.5">{formatTimeIST(record.check_in)}</p>
            )}
          </div>

          <div className="p-3 rounded-xl bg-white/5 border border-white/5">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-black uppercase tracking-widest text-rose-400 flex items-center gap-1">
                <LogOut className="w-3 h-3" /> Check-Out Pin
              </span>
              {checkOutCoord && (
                <a
                  href={`https://www.google.com/maps?q=${checkOutCoord[0]},${checkOutCoord[1]}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] font-bold text-cyan-400 hover:underline flex items-center gap-1"
                >
                  <Navigation className="w-3 h-3" /> Maps
                </a>
              )}
            </div>
            <p className="text-xs font-mono text-slate-300">
              {checkOutCoord ? `${checkOutCoord[0].toFixed(5)}, ${checkOutCoord[1].toFixed(5)}` : 'Not recorded'}
            </p>
            {record.check_out && (
              <p className="text-[10px] text-slate-500 mt-0.5">{formatTimeIST(record.check_out)}</p>
            )}
          </div>

          <div className="p-3 rounded-xl bg-white/5 border border-white/5">
            <span className="text-[10px] font-black uppercase tracking-widest text-amber-400 flex items-center gap-1 mb-1">
              <Route className="w-3 h-3" /> Day GPS Pings
            </span>
            <p className="text-sm font-black text-white">
              {loading ? 'Loading...' : `${routePoints.length} Points`}
            </p>
            <p className="text-[10px] text-slate-500 mt-0.5">
              {allPoints.length > 0 ? 'Pinned on map below' : 'No GPS data on this date'}
            </p>
          </div>
        </div>

        {/* Map Area */}
        <div className="h-[340px] sm:h-[380px] relative bg-slate-950">
          {allPoints.length > 0 ? (
            <div className="absolute inset-0">
              <MapContainer center={center} zoom={15} style={{ height: '100%', width: '100%' }}>
                <MapViewportSync points={allPoints} />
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

              {polyline.length > 1 && (
                <Polyline
                  positions={polyline}
                  pathOptions={{ color: '#f59e0b', weight: 4, opacity: 0.9, dashArray: '8, 6' }}
                />
              )}

              {checkInCoord && (
                <Marker position={checkInCoord} icon={pinIcon('#10b981', 'IN')}>
                  <Popup>
                    <div className="text-xs font-bold text-slate-800">
                      Check In: {formatTimeIST(record.check_in) || '--'}
                    </div>
                  </Popup>
                </Marker>
              )}

              {checkOutCoord && (
                <Marker position={checkOutCoord} icon={pinIcon('#ef4444', 'OUT')}>
                  <Popup>
                    <div className="text-xs font-bold text-slate-800">
                      Check Out: {formatTimeIST(record.check_out) || '--'}
                    </div>
                  </Popup>
                </Marker>
              )}

              {!checkInCoord && routePoints.length > 0 && (
                <Marker position={[routePoints[0].lat, routePoints[0].lng]} icon={pinIcon('#06b6d4', 'PIN')}>
                  <Popup>
                    <div className="text-xs font-bold text-slate-800">
                      Pinned: {formatTimeIST(routePoints[0].timestamp) || record.date}
                    </div>
                  </Popup>
                </Marker>
              )}
              </MapContainer>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-slate-500 p-6 text-center">
              <MapPin className="w-10 h-10 mb-3 opacity-30" />
              <p className="text-xs font-black uppercase tracking-widest">
                {loading ? 'Checking GPS pins...' : 'No GPS location pins recorded for this day'}
              </p>
            </div>
          )}
        </div>
        </div>
      </div>
    </div>
  );
}
