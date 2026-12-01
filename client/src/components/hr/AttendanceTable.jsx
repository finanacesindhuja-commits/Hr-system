import React, { useState, useEffect, useCallback } from 'react';
import { Clock, RefreshCw, Search, Download, Calendar, LogIn, LogOut, Timer, X, MapPin, Navigation } from 'lucide-react';
import axios from 'axios';
import { exportToCSV } from '../../utils/ExportUtils';
import { formatTimeIST, getCurrentMonthIST, getPreviousMonthIST } from '../../utils/dateUtils';
import AttendancePinModal from './modals/AttendancePinModal';

function hasValidPin(lat, lng) {
  const nLat = parseFloat(lat);
  const nLng = parseFloat(lng);
  return !Number.isNaN(nLat) && !Number.isNaN(nLng) && (nLat !== 0 || nLng !== 0);
}

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';
const api = axios.create({ baseURL: `${BASE_URL}/api` });

// Calculate hours worked between check_in and check_out
function calcDuration(checkIn, checkOut) {
  if (!checkIn || !checkOut) return null;
  try {
    const inTime = new Date(checkIn);
    const outTime = new Date(checkOut);
    if (Number.isNaN(inTime.getTime()) || Number.isNaN(outTime.getTime())) return null;
    const diffMs = outTime - inTime;
    if (diffMs <= 0) return null;
    const hours = Math.floor(diffMs / 3600000);
    const mins = Math.floor((diffMs % 3600000) / 60000);
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  } catch {
    return null;
  }
}

export default function AttendanceTable({ attendance, loading, onRefresh }) {
  const [localSearch, setLocalSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  // '' = Last 30 days (from prop), 'all' = All history, 'YYYY-MM' = Specific month
  const [monthFilter, setMonthFilter] = useState('');
  const [customRecords, setCustomRecords] = useState(null);
  const [customLoading, setCustomLoading] = useState(false);
  const [customError, setCustomError] = useState(null);
  const [selectedPinRecord, setSelectedPinRecord] = useState(null);

  const currentMonth = getCurrentMonthIST();
  const previousMonth = getPreviousMonthIST();

  const fetchFilteredAttendance = useCallback(async (mode) => {
    if (!mode) {
      setCustomRecords(null);
      setCustomError(null);
      return;
    }
    setCustomLoading(true);
    setCustomError(null);
    try {
      const endpoint = mode === 'all' ? '/hr/attendance?all=true' : `/hr/attendance?month=${mode}`;
      const { data } = await api.get(endpoint);
      setCustomRecords(data || []);
    } catch (err) {
      setCustomError(err.response?.data?.error || err.message || 'Failed to load attendance logs');
      setCustomRecords([]);
    } finally {
      setCustomLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchFilteredAttendance(monthFilter);
  }, [monthFilter, fetchFilteredAttendance]);

  const activeRows = monthFilter && customRecords !== null ? customRecords : attendance;

  const filtered = (activeRows || []).filter((row) => {
    const query = localSearch.trim().toLowerCase();
    const matchesSearch =
      !query ||
      (row.staff?.name || '').toLowerCase().includes(query) ||
      (row.staff_id || '').toLowerCase().includes(query);
    const matchesDate = !dateFilter || row.date === dateFilter;
    return matchesSearch && matchesDate;
  });

  const handleRefreshClick = () => {
    if (monthFilter) {
      fetchFilteredAttendance(monthFilter);
    } else {
      onRefresh();
    }
  };

  const clearFilters = () => {
    setLocalSearch('');
    setDateFilter('');
    setMonthFilter('');
  };

  const hasFilters = Boolean(localSearch || dateFilter || monthFilter);
  const isBusy = loading || customLoading;

  const handleExport = () => {
    const exportData = filtered.map((r) => ({
      'Staff Name': r.staff?.name || 'Unknown',
      'Staff ID': r.staff_id,
      'Date': r.date,
      'Check In': formatTimeIST(r.check_in) || '--',
      'Check Out': formatTimeIST(r.check_out) || '--',
      'Duration': calcDuration(r.check_in, r.check_out) || '--',
      'Check In Pin': hasValidPin(r.check_in_lat, r.check_in_lng) ? `${r.check_in_lat},${r.check_in_lng}` : '--',
      'Check Out Pin': hasValidPin(r.check_out_lat, r.check_out_lng) ? `${r.check_out_lat},${r.check_out_lng}` : '--',
      'Status': r.status,
    }));
    exportToCSV(exportData, 'Attendance_Report');
  };

  const activeBadge =
    monthFilter === 'all'
      ? 'All History'
      : monthFilter
      ? monthFilter
      : 'Last 30d';

  return (
    <div className="glass-card overflow-hidden !p-0 shadow-2xl border border-white/5">
      {/* Header & Filters */}
      <div className="p-4 border-b border-white/10 space-y-3 bg-white/5">
        <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="font-black flex items-center gap-2 font-outfit uppercase tracking-tighter">
              <Clock className="w-5 h-5 text-cyan-400" /> Staff Attendance Feed
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
              {filtered.length} · {activeBadge}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full xl:w-auto">
            <div className="relative flex-1 min-w-[180px] md:w-56">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 w-4 h-4" />
              <input
                type="text"
                placeholder="Search Name / ID..."
                className="w-full bg-slate-900/50 border border-white/10 rounded-xl py-2 pl-10 pr-4 text-xs focus:border-cyan-500 outline-none"
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
              />
            </div>
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 w-4 h-4 pointer-events-none" />
              <input
                type="date"
                title="Filter by exact date"
                className="bg-slate-900/50 border border-white/10 rounded-xl py-2 pl-10 pr-3 text-xs focus:border-cyan-500 outline-none w-40 text-white"
                value={dateFilter}
                onChange={(e) => {
                  const val = e.target.value;
                  setDateFilter(val);
                  if (val) setMonthFilter(val.slice(0, 7));
                }}
              />
            </div>
            <input
              type="month"
              title="Filter by month"
              className="bg-slate-900/50 border border-white/10 rounded-xl py-2 px-3 text-xs focus:border-cyan-500 outline-none text-white"
              value={monthFilter === 'all' ? '' : monthFilter}
              onChange={(e) => {
                setDateFilter('');
                setMonthFilter(e.target.value);
              }}
            />
            {hasFilters && (
              <button
                onClick={clearFilters}
                className="flex items-center gap-1 px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-xl text-[10px] font-black uppercase tracking-widest border border-rose-500/20 transition-colors"
              >
                <X className="w-3.5 h-3.5" /> Clear
              </button>
            )}
            <button
              onClick={handleExport}
              className="flex items-center gap-2 px-4 py-2 bg-white/5 hover:bg-white/10 rounded-xl text-[10px] font-black uppercase tracking-widest border border-white/5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" /> Export
            </button>
            <button
              onClick={handleRefreshClick}
              className="p-2 hover:bg-white/10 rounded-xl border border-white/5 transition-colors"
              title="Refresh logs"
            >
              <RefreshCw className={`w-4 h-4 ${isBusy ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Quick Period Presets */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: '', label: 'Last 30 Days' },
            { id: currentMonth, label: 'This Month' },
            { id: previousMonth, label: 'Last Month' },
            { id: 'all', label: 'All History' },
          ].map((preset) => {
            const active = monthFilter === preset.id && !dateFilter;
            return (
              <button
                key={preset.label}
                onClick={() => {
                  setDateFilter('');
                  setMonthFilter(preset.id);
                }}
                className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border transition-all ${
                  active
                    ? 'bg-cyan-500 text-white border-cyan-500 shadow-md shadow-cyan-500/20'
                    : 'bg-white/5 border-white/10 text-slate-400 hover:text-white hover:bg-white/10'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {customError && (
        <div className="px-4 py-3 bg-rose-500/10 border-b border-rose-500/20 text-rose-400 text-xs font-bold">
          ⚠️ {customError}
        </div>
      )}

      <div className="overflow-x-auto text-sm">
        <table className="w-full text-left">
          <thead className="bg-white/5 text-[10px] uppercase tracking-widest text-slate-500 font-black">
            <tr>
              <th className="p-4">Name / ID</th>
              <th className="p-4">Log Date</th>
              <th className="p-4">
                <span className="flex items-center gap-1.5">
                  <LogIn className="w-3 h-3 text-emerald-400" /> Check In
                </span>
              </th>
              <th className="p-4">
                <span className="flex items-center gap-1.5">
                  <LogOut className="w-3 h-3 text-rose-400" /> Check Out
                </span>
              </th>
              <th className="p-4">
                <span className="flex items-center gap-1.5">
                  <Timer className="w-3 h-3 text-amber-400" /> Duration
                </span>
              </th>
              <th className="p-4">
                <span className="flex items-center gap-1.5">
                  <MapPin className="w-3 h-3 text-cyan-400" /> Location Pin
                </span>
              </th>
              <th className="p-4 text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {filtered.map((row) => {
              const inTime = formatTimeIST(row.check_in);
              const outTime = formatTimeIST(row.check_out);
              const duration = calcDuration(row.check_in, row.check_out);
              const isPresent = row.status === 'Present';
              const hasInPin = hasValidPin(row.check_in_lat, row.check_in_lng);
              const hasOutPin = hasValidPin(row.check_out_lat, row.check_out_lng);

              return (
                <tr key={row.id || `${row.staff_id}-${row.date}`} className="hover:bg-white/[0.03] transition-colors group">
                  <td className="p-4">
                    <p className="font-black group-hover:text-cyan-400 transition-colors uppercase tracking-tight">{row.staff?.name || 'Unknown'}</p>
                    <p className="text-[10px] text-slate-500 font-bold mt-0.5">{row.staff_id}</p>
                  </td>
                  <td className="p-4">
                    <span className="font-bold text-slate-300 text-xs">{row.date}</span>
                  </td>
                  <td className="p-4">
                    {inTime ? (
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-emerald-400 shadow-lg shadow-emerald-500/50 flex-shrink-0" />
                        <span className="font-mono font-bold text-emerald-400 text-sm tracking-wide">{inTime}</span>
                      </div>
                    ) : (
                      <span className="text-slate-600 font-mono text-xs italic">-- Not In --</span>
                    )}
                  </td>
                  <td className="p-4">
                    {outTime ? (
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-rose-400 shadow-lg shadow-rose-500/50 flex-shrink-0" />
                        <span className="font-mono font-bold text-rose-400 text-sm tracking-wide">{outTime}</span>
                      </div>
                    ) : isPresent ? (
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse flex-shrink-0" />
                        <span className="text-amber-400 font-bold text-[10px] uppercase tracking-widest">In Field</span>
                      </div>
                    ) : (
                      <span className="text-slate-600 font-mono text-xs italic">-- Not Out --</span>
                    )}
                  </td>
                  <td className="p-4">
                    {duration ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-500/10 text-amber-400 border border-amber-500/20 rounded-lg text-[11px] font-bold font-mono">
                        <Timer className="w-3 h-3" /> {duration}
                      </span>
                    ) : (
                      <span className="text-slate-600 text-xs">—</span>
                    )}
                  </td>
                  <td className="p-4">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        onClick={() => setSelectedPinRecord(row)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-colors ${
                          hasInPin || hasOutPin
                            ? 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border-cyan-500/30'
                            : 'bg-white/5 hover:bg-white/10 text-slate-400 border-white/10'
                        }`}
                        title="Open day location map & route pins"
                      >
                        <MapPin className="w-3 h-3" />
                        {hasInPin || hasOutPin ? 'View Pin' : 'Day Pin'}
                      </button>
                      {hasInPin && (
                        <a
                          href={`https://www.google.com/maps?q=${row.check_in_lat},${row.check_in_lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 transition-colors"
                          title={`Check-In: ${row.check_in_lat}, ${row.check_in_lng}`}
                        >
                          <Navigation className="w-2.5 h-2.5" /> In
                        </a>
                      )}
                      {hasOutPin && (
                        <a
                          href={`https://www.google.com/maps?q=${row.check_out_lat},${row.check_out_lng}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition-colors"
                          title={`Check-Out: ${row.check_out_lat}, ${row.check_out_lng}`}
                        >
                          <Navigation className="w-2.5 h-2.5" /> Out
                        </a>
                      )}
                    </div>
                  </td>
                  <td className="p-4 text-right">
                    <span className={`px-3 py-1 text-[10px] font-black rounded-full border shadow-lg uppercase ${
                      isPresent
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20 shadow-emerald-500/10'
                        : 'bg-rose-500/10 text-rose-400 border-rose-500/20 shadow-rose-500/10'
                    }`}>
                      {row.status || 'Absent'}
                    </span>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan="7" className="p-12 text-center text-slate-500 font-black italic uppercase tracking-widest text-xs opacity-50">
                  {isBusy ? 'Loading attendance logs...' : 'No matching records found.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <AttendancePinModal
        record={selectedPinRecord}
        onClose={() => setSelectedPinRecord(null)}
      />
    </div>
  );
}
