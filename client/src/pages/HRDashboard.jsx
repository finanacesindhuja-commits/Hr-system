import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Users, Clock, MapPin, Filter, LogOut, ShieldCheck, Radar
} from 'lucide-react';
import axios from 'axios';
import { io } from 'socket.io-client';
import { getTodayIST, getCurrentMonthIST } from '../utils/dateUtils';

// UI Components
import { StatCard, TabButton } from '../components/hr/UI';
import Sidebar from '../components/hr/Sidebar';
import AttendanceTable from '../components/hr/AttendanceTable';
import StaffRegistry from '../components/hr/StaffRegistry';
import LeaveRequests from '../components/hr/LeaveRequests';
import ApplicantsListing from '../components/hr/ApplicantsListing';
import PayrollMgmt from '../components/hr/PayrollMgmt';
import LiveMap from '../components/hr/LiveMap';
import Toast from '../components/hr/Toast';

// Modals
import AddStaffModal from '../components/hr/modals/AddStaffModal';
import EditStaffModal from '../components/hr/modals/EditStaffModal';
import ApplicantDetailModal from '../components/hr/modals/ApplicantDetailModal';
import StaffPassbookModal from '../components/hr/modals/StaffPassbookModal';

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';
const api = axios.create({ baseURL: `${BASE_URL}/api` });
const socket = io(BASE_URL);

export default function HRDashboard() {
  const [user] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('user') || '{}');
    } catch {
      return {};
    }
  });
  
  const [staff, setStaff] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [leaves, setLeaves] = useState([]);
  const [applicants, setApplicants] = useState([]);
  const [proposedSalary, setProposedSalary] = useState(15000);
  const [proposedBranch, setProposedBranch] = useState('Thiruvarur 01');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('attendance');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedApplicant, setSelectedApplicant] = useState(null);
  const [selectedMonth, setSelectedMonth] = useState(() => getCurrentMonthIST());
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingStaff, setEditingStaff] = useState(null);
  const [selectedPassbookStaff, setSelectedPassbookStaff] = useState(null);
  const [newStaff, setNewStaff] = useState({ staff_id: '', name: '', mobile: '', role: 'Staff', password: 'password', base_salary: '', branch: 'Thiruvarur 01' });
  const [error, setError] = useState(null);
  const [connected, setConnected] = useState(() => socket.connected);
  const [toast, setToast] = useState(null); // { message, type }
  const navigate = useNavigate();

  useEffect(() => {
    if (!user.staff_id || user.role?.toLowerCase() !== 'hr') {
      navigate('/login');
      return;
    }

    const handleConnect = () => {
      setConnected(true);
      socket.emit('join-hr');
    };
    const handleDisconnect = () => setConnected(false);

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleDisconnect);

    if (socket.connected) {
      handleConnect();
    }

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleDisconnect);
    };
  }, [user, navigate]);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
  }, []);

  const fetchAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [staffRes, attendanceRes] = await Promise.allSettled([
        api.get('/hr/staff'),
        api.get('/hr/attendance')
      ]);

      const errors = [];
      if (staffRes.status === 'fulfilled') {
        setStaff(staffRes.value.data || []);
      } else {
        const msg = staffRes.reason?.response?.data?.error || staffRes.reason?.message || 'Staff Registry Feed Down';
        errors.push(`Staff: ${msg}`);
      }

      if (attendanceRes.status === 'fulfilled') {
        setAttendance(attendanceRes.value.data || []);
      } else {
        const msg = attendanceRes.reason?.response?.data?.error || attendanceRes.reason?.message || 'Attendance feed unavailable';
        errors.push(`Attendance Logs: ${msg}`);
      }

      setError(errors.length ? errors.join(' | ') : null);
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const fetchLeaves = useCallback(async (month) => {
    try {
      const m = month || selectedMonth;
      const { data } = await api.get(`/hr/leaves?month=${m}`);
      setLeaves(data || []);
    } catch (err) {
      console.error('[DEBUG] Leaves Fetch Error:', err);
    }
  }, [selectedMonth]);

  const fetchApplicants = useCallback(async () => {
    try {
      const { data } = await api.get('/hr/applicants');
      setApplicants(data || []);
    } catch (err) {
      console.error('[DEBUG] Applicants Fetch Error:', err);
    }
  }, []);

  useEffect(() => {
    if (!user.staff_id || user.role?.toLowerCase() !== 'hr') return;

    fetchAll(false);
    fetchLeaves();
    fetchApplicants();

    const interval = setInterval(() => {
      fetchAll(true);
      fetchLeaves();
      fetchApplicants();
    }, 10000);

    return () => clearInterval(interval);
  }, [user, selectedMonth, fetchAll, fetchLeaves, fetchApplicants]);

  const handleMonthChange = (month) => {
    setSelectedMonth(month);
    fetchLeaves(month);
  };

  const handleUpdateLeave = async (id, status) => {
    try {
      await api.put(`/hr/leaves/${id}`, { status });
      fetchLeaves();
      showToast('Leave status updated');
    } catch (err) {
      showToast(err.response?.data?.error || 'Failed to update leave', 'error');
    }
  };

  const handleUpdateApplicant = async (id, action) => {
    try {
      const payload = action === 'approve' ? { base_salary: proposedSalary, branch: proposedBranch } : {};
      await api.put(`/hr/applicants/${id}/${action}`, payload);
      showToast(`Candidate ${action === 'approve' ? 'Approved' : 'Rejected'} Successfully`);
      setSelectedApplicant(null); // Close the modal
      fetchApplicants(); // Refresh the list
      if (action === 'approve') {
        fetchAll(false);
        setProposedSalary(15000);
      }
    } catch (err) {
      showToast('Action failed: ' + (err.response?.data?.error || err.message), 'error');
    }
  };

  const handleUpdateStaff = async (e) => {
    e.preventDefault();
    try {
      await api.put(`/hr/staff/${editingStaff.staff_id}`, editingStaff);
      showToast('Staff Updated Successfully');
      setEditingStaff(null);
      fetchAll(false);
    } catch (err) {
      showToast(err.response?.data?.error || 'Update failed', 'error');
    }
  };

  const handleAddStaff = async () => {
    try {
      await api.post('/hr/staff', newStaff);
      showToast('Staff Registered Successfully');
      setShowAddModal(false);
      setNewStaff({ staff_id: '', name: '', mobile: '', role: 'Staff', password: 'password', base_salary: '', branch: 'Thiruvarur 01' });
      fetchAll(false);
    } catch (err) {
      showToast(err.response?.data?.error || 'Failed to add staff', 'error');
    }
  };

  const handleDeleteStaff = async (id) => {
    if (!window.confirm('Are you sure you want to delete this staff?')) return;
    try {
      await api.delete(`/hr/staff/${id}`);
      fetchAll(false);
      showToast('Staff member removed');
    } catch (err) {
      showToast(err.response?.data?.error || 'Delete failed', 'error');
    }
  };

  const todayIST = getTodayIST();
  const stats = {
    total: staff.length,
    working: attendance.filter(a => a.date === todayIST).length
  };

  const handleSignOut = () => {
    localStorage.clear();
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-[#030014] font-inter text-slate-100 flex overflow-hidden relative">
      {/* Premium Background Glows */}
      <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-indigo-600/10 blur-[150px] rounded-full" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] bg-violet-600/10 blur-[150px] rounded-full" />
        <div className="absolute top-[30%] right-[20%] w-[30%] h-[30%] bg-cyan-600/5 blur-[120px] rounded-full" />
      </div>
      
      <Sidebar 
        tab={tab} 
        setTab={setTab} 
        applicantsCount={applicants.length} 
        user={user} 
        onSignOut={handleSignOut}
        connected={connected}
      />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative z-10">
        {/* Mobile Header */}
        <header className="lg:hidden bg-slate-900 border-b border-white/10 p-4 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-6 h-6 text-cyan-400" />
            <h1 className="font-bold font-outfit uppercase tracking-tighter text-sm">HR CONTROL</h1>
          </div>
          <button onClick={handleSignOut} className="p-2 text-rose-500">
            <LogOut className="w-6 h-6" />
          </button>
        </header>

        {/* Mobile Navigation */}
        <div className="lg:hidden bg-slate-900 border-b border-white/10 p-2 overflow-x-auto">
          <div className="flex gap-2 min-w-max">
            <TabButton active={tab === 'staff'} onClick={() => setTab('staff')} icon={<Users className="w-4 h-4" />} label="Staff" />
            <TabButton active={tab === 'attendance'} onClick={() => setTab('attendance')} icon={<Clock className="w-4 h-4" />} label="Logs" />
            <TabButton active={tab === 'tracking'} onClick={() => setTab('tracking')} icon={<Radar className="w-4 h-4" />} label="Monitor" />
            <TabButton active={tab === 'leaves'} onClick={() => setTab('leaves')} icon={<MapPin className="w-4 h-4" />} label="Leaves" />
            <TabButton active={tab === 'applicants'} onClick={() => setTab('applicants')} icon={<Users className="w-4 h-4" />} label="Appr" />
            <TabButton active={tab === 'payslip'} onClick={() => setTab('payslip')} icon={<Filter className="w-4 h-4" />} label="Payroll" />
          </div>
        </div>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 pb-24 lg:pb-6 relative scroll-smooth">
          <div className="max-w-7xl mx-auto space-y-8">
            {error && (
              <div className="bg-rose-500/10 border border-rose-500/20 text-rose-500 p-4 rounded-xl flex items-center justify-between">
                <p className="text-sm font-bold">⚠️ Error: {error}</p>
                <button onClick={() => fetchAll(false)} className="text-xs underline font-black">Retry</button>
              </div>
            )}
            
            {tab !== 'tracking' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <StatCard icon={<Users className="text-blue-400" />} label="Total Registered Forces" value={stats.total} />
                  <StatCard icon={<Clock className="text-emerald-400" />} label="Field Presence Today" value={stats.working} isSignal />
              </div>
            )}

            <AnimatePresence mode="wait">
              <motion.div
                key={tab}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
              >
                {tab === 'staff' && (
                  <StaffRegistry 
                    staff={staff} 
                    searchTerm={searchTerm} 
                    setSearchTerm={setSearchTerm}
                    onEdit={setEditingStaff}
                    onDelete={handleDeleteStaff}
                    onAddClick={() => setShowAddModal(true)}
                    onViewPassbook={(id) => setSelectedPassbookStaff(id)}
                  />
                )}

                {tab === 'leaves' && (
                  <LeaveRequests
                    leaves={leaves}
                    onUpdate={handleUpdateLeave}
                    selectedMonth={selectedMonth}
                    onMonthChange={handleMonthChange}
                  />
                )}

                {tab === 'applicants' && (
                  <ApplicantsListing 
                    applicants={applicants}
                    searchTerm={searchTerm}
                    setSearchTerm={setSearchTerm}
                    onSelect={setSelectedApplicant}
                  />
                )}

                {tab === 'attendance' && (
                  <AttendanceTable 
                    attendance={attendance} 
                    loading={loading} 
                    onRefresh={() => fetchAll(false)} 
                  />
                )}

                {tab === 'tracking' && (
                  <LiveMap socket={socket} staff={staff} attendance={attendance} />
                )}

                {tab === 'payslip' && (
                  <PayrollMgmt staff={staff} onShowToast={showToast} />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>

        {/* Global Toasts */}
        <AnimatePresence>
           {toast && <Toast {...toast} onClose={() => setToast(null)} />}
        </AnimatePresence>
      </div>

      {/* Modals */}
      <AddStaffModal 
        isOpen={showAddModal} 
        onClose={() => setShowAddModal(false)}
        onAdd={handleAddStaff}
        newStaff={newStaff}
        setNewStaff={setNewStaff}
      />

      <EditStaffModal 
        isOpen={!!editingStaff}
        onClose={() => setEditingStaff(null)}
        onUpdate={handleUpdateStaff}
        editingStaff={editingStaff}
        setEditingStaff={setEditingStaff}
      />

      <ApplicantDetailModal 
        isOpen={!!selectedApplicant}
        onClose={() => setSelectedApplicant(null)}
        applicant={selectedApplicant}
        onUpdate={handleUpdateApplicant}
        proposedSalary={proposedSalary}
        setProposedSalary={setProposedSalary}
        proposedBranch={proposedBranch}
        setProposedBranch={setProposedBranch}
      />

      <StaffPassbookModal
        isOpen={!!selectedPassbookStaff}
        onClose={() => setSelectedPassbookStaff(null)}
        staffId={selectedPassbookStaff}
      />
    </div>
  );
}
