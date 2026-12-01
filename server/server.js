require('dotenv').config();
const express = require('express');
const compression = require('compression');
const NodeCache = require('node-cache');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const nodemailer = require('nodemailer');
const moment = require('moment-timezone');
const fileUpload = require('express-fileupload');

const IST_TZ = 'Asia/Kolkata';
const nowIST = () => moment().tz(IST_TZ);
const formatLogTime = () => nowIST().format('YYYY-MM-DD HH:mm:ss [IST]');
const normalizeStaffId = (id) => String(id || '').trim().toUpperCase();

const logInfo = (tag, message, meta) => {
  if (meta !== undefined) {
    console.log(`[${formatLogTime()}] [${tag}] ${message}`, meta);
  } else {
    console.log(`[${formatLogTime()}] [${tag}] ${message}`);
  }
};

const logError = (tag, message, err) => {
  const detail = err?.message || err || '';
  console.error(`[${formatLogTime()}] [${tag}] ❌ ${message}${detail ? `: ${detail}` : ''}`);
};

const app = express();

const cache = new NodeCache({ stdTTL: 15 });
const flushCache = () => cache.flushAll();
const cacheMiddleware = (duration = 15) => (req, res, next) => {
  if (req.method !== 'GET') return next();
  const key = req.originalUrl;
  const cachedResponse = cache.get(key);
  if (cachedResponse !== undefined) return res.json(cachedResponse);

  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      cache.set(key, body, duration);
    }
    return originalJson(body);
  };
  next();
};

const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

app.use(compression());
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
  },
});

app.use(cors());
app.use(express.json());

// Request/response logger + cache invalidation on writes
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method) && res.statusCode >= 200 && res.statusCode < 300) {
      flushCache();
    }
    if (req.originalUrl !== '/api/health') {
      const duration = Date.now() - start;
      logInfo('HTTP', `${req.method} ${req.originalUrl} -> ${res.statusCode} (${duration}ms)`);
    }
  });
  next();
});

app.use(fileUpload());

// Validate Environment Variables
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  logError('STARTUP', 'Missing SUPABASE_URL or SUPABASE key in .env');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

function getMonthVariants(yyyyMm) {
  if (!yyyyMm || !/^\d{4}-\d{2}$/.test(yyyyMm)) return [yyyyMm];
  const [y, m] = yyyyMm.split('-');
  return [yyyyMm, `${m}-${y}`];
}

function normalizeMonthYear(val) {
  const s = String(val || '').trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  const mmYyyy = s.match(/^(\d{2})-(\d{4})$/);
  if (mmYyyy) return `${mmYyyy[2]}-${mmYyyy[1]}`;
  return s;
}

async function fetchAllRows(buildQuery) {
  const PAGE_SIZE = 1000;
  const all = [];
  let from = 0;

  while (true) {
    const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    const chunk = data || [];
    all.push(...chunk);
    if (chunk.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return { data: all, error: null };
}

// Fetch rows with staff(name) join, falling back cleanly if PostgREST FK join fails
async function queryWithStaffNames(buildJoinQuery, buildPlainQuery) {
  const { data, error } = await fetchAllRows(buildJoinQuery);
  if (!error) {
    const rows = data || [];
    const missingNames = rows.some((r) => r.staff_id && !r.staff?.name);
    if (!missingNames) return rows;
    return attachStaffNames(rows);
  }

  logError('DB_JOIN_FALLBACK', 'Join query failed, falling back to manual staff merge', error);
  const { data: plainData, error: plainError } = await fetchAllRows(buildPlainQuery);
  if (plainError) throw plainError;
  return attachStaffNames(plainData || []);
}

async function attachStaffNames(rows) {
  if (!rows.length) return rows;
  const { data: staffRows, error: staffErr } = await supabase.from('staff').select('staff_id, name');
  if (staffErr) {
    logError('DB', 'Failed to fetch staff names for fallback merge', staffErr);
    return rows;
  }
  const nameMap = new Map((staffRows || []).map((s) => [normalizeStaffId(s.staff_id), s.name]));
  return rows.map((row) => {
    if (row.staff?.name) return row;
    const matchedName = nameMap.get(normalizeStaffId(row.staff_id));
    return {
      ...row,
      staff: matchedName ? { name: matchedName } : row.staff || null,
    };
  });
}

// --- EMAIL CONFIGURATION ---
const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 465,
  secure: true,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

async function sendEmail(to, subject, html) {
  try {
    const response = await fetch('https://candidate-phi.vercel.app/api/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, subject, html }),
    });

    if (!response.ok) throw new Error(`Email API failed: ${response.statusText}`);
    const data = await response.json();
    logInfo('EMAIL', `Sent to ${to} via Vercel`, data);
  } catch (err) {
    logError('EMAIL', `Failed sending to ${to}`, err);
  }
}

// --- HEALTH CHECK ---
app.get('/api/health', asyncHandler(async (req, res) => {
  const { error, count } = await supabase
    .from('staff')
    .select('staff_id', { count: 'exact', head: true });

  if (error) {
    logError('HEALTH', 'Supabase health check failed', error);
    return res.status(500).json({ ok: false, error: error.message, timestamp: nowIST().toISOString() });
  }

  res.json({
    ok: true,
    supabase: 'connected',
    staffCount: count ?? 0,
    timestamp: nowIST().toISOString(),
  });
}));

// --- AUTH & PROFILE ROUTES ---
async function recordLoginLocation(staffRecord, body) {
  const rawLat = body?.latitude ?? body?.lat;
  const rawLng = body?.longitude ?? body?.lng;
  const lat = rawLat != null ? parseFloat(rawLat) : NaN;
  const lng = rawLng != null ? parseFloat(rawLng) : NaN;
  if (Number.isNaN(lat) || Number.isNaN(lng) || (lat === 0 && lng === 0)) {
    return staffRecord;
  }

  const istTime = nowIST().toISOString();
  const staffId = normalizeStaffId(staffRecord.staff_id);

  const { error: locErr } = await supabase
    .from('staff_locations')
    .insert([{ staff_id: staffId, latitude: lat, longitude: lng, timestamp: istTime }]);
  if (locErr) logError('LOGIN_PIN', `Failed saving login location for ${staffId}`, locErr);

  const { error: staffErr } = await supabase
    .from('staff')
    .update({ current_lat: lat, current_lng: lng, last_active: istTime })
    .eq('staff_id', staffId);
  if (staffErr) logError('LOGIN_PIN', `Failed updating staff location for ${staffId}`, staffErr);

  io.to('hr-room').emit('live-location', {
    staff_id: staffId,
    name: staffRecord.name || staffId,
    latitude: lat,
    longitude: lng,
    timestamp: istTime,
    source: 'login',
  });

  logInfo('LOGIN_PIN', `Pinned login location for ${staffId}: (${lat}, ${lng})`);
  return {
    ...staffRecord,
    current_lat: lat,
    current_lng: lng,
    last_active: istTime,
  };
}

// Admin/Desktop Login
app.post('/api/auth/login', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.body.staff_id);
  const { password } = req.body;
  if (!staffId || !password) {
    return res.status(400).json({ error: 'Staff ID and password are required' });
  }

  const { data, error } = await supabase
    .from('staff')
    .select('*')
    .eq('staff_id', staffId)
    .maybeSingle();

  if (error) {
    logError('AUTH', `Login DB error for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }

  if (!data || data.password !== password) {
    logInfo('AUTH', `Failed login attempt for ${staffId}`);
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const updatedUser = await recordLoginLocation(data, req.body);
  logInfo('AUTH', `Login successful for ${staffId} (${updatedUser.role})`);
  res.json({ success: true, user: updatedUser });
}));

// Mobile/Staff App Login (Sync with hr att)
app.post('/api/staff/login', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.body.staff_id);
  const { password } = req.body;
  if (!staffId || !password) {
    return res.status(400).json({ error: 'Staff ID and password are required' });
  }

  const { data: staff, error } = await supabase
    .from('staff')
    .select('*')
    .eq('staff_id', staffId)
    .maybeSingle();

  if (error) {
    logError('STAFF_AUTH', `Staff login DB error for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }

  if (!staff || staff.password !== password) {
    logInfo('STAFF_AUTH', `Failed staff login for ${staffId}`);
    return res.status(401).json({ error: 'Invalid Staff ID or password' });
  }

  const updatedStaff = await recordLoginLocation(staff, req.body);
  logInfo('STAFF_AUTH', `Staff login successful for ${staffId}`);
  res.json({ message: 'Login successful', staff: updatedStaff });
}));

app.post('/api/auth/change-password', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.body.staff_id);
  const { new_password } = req.body;
  if (!staffId || !new_password) {
    return res.status(400).json({ error: 'Staff ID and new password are required' });
  }

  const { error } = await supabase
    .from('staff')
    .update({ password: new_password, is_password_set: true })
    .eq('staff_id', staffId);

  if (error) {
    logError('AUTH', `Password update failed for ${staffId}`, error);
    return res.status(500).json({ error: 'Failed to update password' });
  }

  logInfo('AUTH', `Password updated for ${staffId}`);
  res.json({ success: true });
}));

// Mobile/Staff Password Change (Sync with hr att)
app.post('/api/staff/change-password', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.body.staff_id);
  const { newPassword } = req.body;
  if (!staffId || !newPassword) {
    return res.status(400).json({ error: 'Staff ID and newPassword are required' });
  }

  const { data, error } = await supabase
    .from('staff')
    .update({ password: newPassword, is_password_set: true })
    .eq('staff_id', staffId)
    .select()
    .single();

  if (error) {
    logError('STAFF_AUTH', `Staff password update failed for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }

  logInfo('STAFF_AUTH', `Staff password updated for ${staffId}`);
  res.json({ message: 'Success', staff: data });
}));

app.get('/api/staff/profile/:staff_id', cacheMiddleware(10), asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.params.staff_id);
  const { data, error } = await supabase
    .from('staff')
    .select('*')
    .eq('staff_id', staffId)
    .maybeSingle();

  if (error) {
    logError('STAFF', `Failed to fetch profile for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }
  res.json(data || null);
}));

// --- ATTENDANCE & TRACKING (Sync with hr att) ---
app.post('/api/attendance/check-in', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.body.staff_id);
  const { lat, lng } = req.body;
  if (!staffId) return res.status(400).json({ error: 'staff_id is required' });

  const istNow = nowIST();
  const istDate = istNow.format('YYYY-MM-DD');
  const currentMonth = istDate.slice(0, 7);
  const istTime = istNow.toISOString();

  // Salary Lock Check
  const { data: salaryCheck } = await supabase
    .from('salary_payments')
    .select('id')
    .eq('staff_id', staffId)
    .in('month_year', getMonthVariants(currentMonth))
    .maybeSingle();
  if (salaryCheck) return res.status(403).json({ error: 'Salary already processed for this month. Attendance is locked.' });

  const { data: existing } = await supabase
    .from('staff_attendance')
    .select('*')
    .eq('staff_id', staffId)
    .eq('date', istDate)
    .maybeSingle();
  if (existing) return res.status(400).json({ error: 'Already checked in today' });

  const { error } = await supabase.from('staff_attendance').insert([{
    staff_id: staffId,
    date: istDate,
    check_in: istTime,
    check_in_lat: lat,
    check_in_lng: lng,
    status: 'Present',
  }]);

  if (error) {
    logError('ATTENDANCE', `Check-in failed for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }

  if (lat != null && lng != null) {
    await supabase.from('staff_locations').insert([{ staff_id: staffId, latitude: lat, longitude: lng, timestamp: istTime }]);
    const { data: staffRow } = await supabase.from('staff').select('name').eq('staff_id', staffId).maybeSingle();
    io.to('hr-room').emit('live-location', {
      staff_id: staffId,
      name: staffRow?.name || staffId,
      latitude: lat,
      longitude: lng,
      timestamp: istTime,
    });
    const { error: staffUpdErr } = await supabase.from('staff').update({
      current_lat: lat,
      current_lng: lng,
      last_active: istTime,
    }).eq('staff_id', staffId);
    if (staffUpdErr) logError('ATTENDANCE', `Staff location update skipped for ${staffId}`, staffUpdErr);
  }

  logInfo('ATTENDANCE', `Check-in recorded for ${staffId} on ${istDate}`);
  res.json({ success: true, time: istTime });
}));

app.post('/api/attendance/check-out', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.body.staff_id);
  const { lat, lng } = req.body;
  if (!staffId) return res.status(400).json({ error: 'staff_id is required' });

  const istNow = nowIST();
  const istDate = istNow.format('YYYY-MM-DD');
  const currentMonth = istDate.slice(0, 7);
  const istTime = istNow.toISOString();

  // Salary Lock Check
  const { data: salaryCheck } = await supabase
    .from('salary_payments')
    .select('id')
    .eq('staff_id', staffId)
    .in('month_year', getMonthVariants(currentMonth))
    .maybeSingle();
  if (salaryCheck) return res.status(403).json({ error: 'Salary already processed for this month. Attendance is locked.' });

  const { error } = await supabase.from('staff_attendance').update({
    check_out: istTime,
    check_out_lat: lat,
    check_out_lng: lng,
  }).eq('staff_id', staffId).eq('date', istDate);

  if (error) {
    logError('ATTENDANCE', `Check-out failed for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }

  if (lat != null && lng != null) {
    await supabase.from('staff_locations').insert([{ staff_id: staffId, latitude: lat, longitude: lng, timestamp: istTime }]);
    const { error: staffUpdErr } = await supabase.from('staff').update({
      current_lat: lat,
      current_lng: lng,
      last_active: istTime,
    }).eq('staff_id', staffId);
    if (staffUpdErr) logError('ATTENDANCE', `Staff location update skipped for ${staffId}`, staffUpdErr);
  }

  logInfo('ATTENDANCE', `Check-out recorded for ${staffId} on ${istDate}`);
  res.json({ success: true, time: istTime });
}));

app.post('/api/staff/update-location', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.body.staff_id);
  const latitude = req.body.latitude ?? req.body.lat;
  const longitude = req.body.longitude ?? req.body.lng;
  let { name } = req.body;

  if (!staffId || latitude == null || longitude == null) {
    return res.status(400).json({ error: 'staff_id, latitude, and longitude are required' });
  }

  if (!name) {
    const { data: staffRow } = await supabase.from('staff').select('name').eq('staff_id', staffId).maybeSingle();
    name = staffRow?.name || staffId;
  }

  const timestamp = nowIST().toISOString();
  const locationData = { staff_id: staffId, name, latitude, longitude, timestamp };
  io.to('hr-room').emit('live-location', locationData);

  const { error: locErr } = await supabase.from('staff_locations').insert([{
    staff_id: staffId,
    latitude,
    longitude,
    timestamp,
  }]);
  if (locErr) logError('LOCATION', `Failed to insert location for ${staffId}`, locErr);

  const { error: staffErr } = await supabase.from('staff').update({
    current_lat: latitude,
    current_lng: longitude,
    last_active: timestamp,
  }).eq('staff_id', staffId);
  if (staffErr) logError('LOCATION', `Failed to update staff table location for ${staffId}`, staffErr);

  logInfo('LOCATION', `Updated location for ${staffId}: (${latitude}, ${longitude})`);
  res.json({ success: true });
}));

app.get('/api/staff/attendance/status/:staff_id', cacheMiddleware(10), asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.params.staff_id);
  const istDate = nowIST().format('YYYY-MM-DD');
  const { data, error } = await supabase
    .from('staff_attendance')
    .select('*')
    .eq('staff_id', staffId)
    .eq('date', istDate)
    .maybeSingle();

  if (error) {
    logError('ATTENDANCE', `Failed to fetch status for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }
  res.json(data || null);
}));

app.get('/api/staff/attendance/history/:staff_id', cacheMiddleware(10), asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.params.staff_id);
  const { month, all } = req.query;

  const { data, error } = await fetchAllRows(() => {
    let query = supabase
      .from('staff_attendance')
      .select('*')
      .eq('staff_id', staffId)
      .order('date', { ascending: false });

    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const m = moment.tz(month, 'YYYY-MM', IST_TZ);
      query = query
        .gte('date', m.clone().startOf('month').format('YYYY-MM-DD'))
        .lte('date', m.clone().endOf('month').format('YYYY-MM-DD'));
    } else if (all !== 'true') {
      const dateLimit = nowIST().subtract(60, 'days').format('YYYY-MM-DD');
      query = query.gte('date', dateLimit);
    }
    return query;
  });

  if (error) {
    logError('ATTENDANCE', `History fetch failed for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }
  res.json(data || []);
}));

// Fetch Payslips (Sync with HR Dashboard Payouts)
app.get('/api/staff/payslips/:staff_id', cacheMiddleware(10), asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.params.staff_id);
  const { data, error } = await supabase
    .from('salary_payments')
    .select('*')
    .eq('staff_id', staffId);

  if (error) {
    logError('PAYSLIPS', `Failed to fetch payslips for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }

  const normalized = (data || [])
    .map((p) => ({ ...p, month_year: normalizeMonthYear(p.month_year) }))
    .sort((a, b) => String(b.month_year).localeCompare(String(a.month_year)));
  res.json(normalized);
}));

// Police Verification Upload (Sync with hr att)
app.post('/api/staff/upload-verification', asyncHandler(async (req, res) => {
  if (!req.files || Object.keys(req.files).length === 0 || !req.files.verificationFile) {
    return res.status(400).json({ error: 'No files uploaded' });
  }
  const staffId = normalizeStaffId(req.body.staff_id);
  if (!staffId) return res.status(400).json({ error: 'staff_id is required' });

  const uploadFile = req.files.verificationFile;
  const fileName = `${staffId}_verification_${Date.now()}.${uploadFile.name.split('.').pop()}`;
  const { error: uploadError } = await supabase.storage
    .from('verification')
    .upload(fileName, uploadFile.data, { contentType: uploadFile.mimetype });

  if (uploadError) {
    logError('STORAGE', `Verification upload failed for ${staffId}`, uploadError);
    return res.status(500).json({ error: uploadError.message });
  }

  const { data: { publicUrl } } = supabase.storage.from('verification').getPublicUrl(fileName);
  const { error: updateErr } = await supabase
    .from('staff')
    .update({ police_verification_url: publicUrl })
    .eq('staff_id', staffId);

  if (updateErr) {
    logError('STAFF', `Failed to save verification URL for ${staffId}`, updateErr);
    return res.status(500).json({ error: updateErr.message });
  }

  logInfo('STORAGE', `Uploaded verification for ${staffId}`);
  res.json({ success: true, url: publicUrl });
}));

// --- HR ADMIN ROUTES ---
// Fetch All Leaves
app.get('/api/hr/leaves', cacheMiddleware(15), asyncHandler(async (req, res) => {
  const { month: requestedMonth, all } = req.query;

  if (all === 'true') {
    const data = await queryWithStaffNames(
      () => supabase.from('staff_leaves').select('*, staff(name)').order('id', { ascending: false }),
      () => supabase.from('staff_leaves').select('*').order('id', { ascending: false })
    );
    return res.json(data);
  }

  const monthMoment = requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth)
    ? moment.tz(requestedMonth, 'YYYY-MM', IST_TZ)
    : nowIST();

  const startOfMonth = monthMoment.clone().startOf('month').format('YYYY-MM-DD');
  const endOfMonth = monthMoment.clone().endOf('month').format('YYYY-MM-DD');

  const data = await queryWithStaffNames(
    () => supabase
      .from('staff_leaves')
      .select('*, staff(name)')
      .lte('start_date', endOfMonth)
      .gte('end_date', startOfMonth)
      .order('id', { ascending: false }),
    () => supabase
      .from('staff_leaves')
      .select('*')
      .lte('start_date', endOfMonth)
      .gte('end_date', startOfMonth)
      .order('id', { ascending: false })
  );

  res.json(data);
}));

// Update Leave Status
app.put('/api/hr/leaves/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  // Salary Lock Check
  const { data: leaveData } = await supabase
    .from('staff_leaves')
    .select('staff_id, start_date')
    .eq('id', id)
    .maybeSingle();

  if (leaveData?.start_date) {
    const leaveMonth = leaveData.start_date.substring(0, 7);
    const { data: salaryCheck } = await supabase
      .from('salary_payments')
      .select('id')
      .eq('staff_id', leaveData.staff_id)
      .in('month_year', getMonthVariants(leaveMonth))
      .maybeSingle();
    if (salaryCheck) {
      return res.status(403).json({ error: 'Salary already processed for this month. Leave status is locked.' });
    }
  }

  const { error } = await supabase
    .from('staff_leaves')
    .update({ status })
    .eq('id', id);

  if (error) {
    logError('LEAVES', `Failed to update leave ${id}`, error);
    return res.status(500).json({ error: error.message });
  }

  logInfo('LEAVES', `Leave #${id} updated to ${status}`);
  res.json({ success: true });
}));

app.get('/api/hr/staff', cacheMiddleware(15), asyncHandler(async (req, res) => {
  const { data: staff, error: staffError } = await supabase
    .from('staff')
    .select('*')
    .order('created_at', { ascending: false });

  if (staffError) {
    logError('STAFF', 'Failed to fetch staff list', staffError);
    return res.status(500).json({ error: staffError.message });
  }

  const { data: locations, error: locError } = await supabase
    .from('staff_locations')
    .select('staff_id,latitude,longitude,timestamp')
    .order('timestamp', { ascending: false })
    .limit(1000);

  if (locError) {
    logError('STAFF', 'Failed to fetch latest staff locations', locError);
  }

  const latestByStaff = new Map();
  for (const loc of locations || []) {
    const key = normalizeStaffId(loc.staff_id);
    if (!latestByStaff.has(key)) latestByStaff.set(key, loc);
  }

  const staffWithLocation = (staff || []).map((s) => {
    const lastLoc = latestByStaff.get(normalizeStaffId(s.staff_id));
    const staffTs = s.last_active ? new Date(s.last_active).getTime() : 0;
    const locTs = lastLoc?.timestamp ? new Date(lastLoc.timestamp).getTime() : 0;
    const useLoc = lastLoc && locTs > staffTs;

    return {
      ...s,
      current_lat: useLoc ? lastLoc.latitude : (s.current_lat ?? lastLoc?.latitude ?? null),
      current_lng: useLoc ? lastLoc.longitude : (s.current_lng ?? lastLoc?.longitude ?? null),
      last_active: useLoc ? lastLoc.timestamp : (s.last_active ?? lastLoc?.timestamp ?? null),
    };
  });

  res.json(staffWithLocation);
}));

app.get('/api/hr/staff/route/:staff_id', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.params.staff_id);
  const targetDate = req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
    ? req.query.date
    : nowIST().format('YYYY-MM-DD');

  const dayMoment = moment.tz(targetDate, 'YYYY-MM-DD', IST_TZ);
  const startTime = dayMoment.clone().startOf('day').toISOString();
  const endTime = dayMoment.clone().endOf('day').toISOString();

  const { data, error } = await fetchAllRows(() =>
    supabase
      .from('staff_locations')
      .select('*')
      .eq('staff_id', staffId)
      .gte('timestamp', startTime)
      .lte('timestamp', endTime)
      .order('timestamp', { ascending: true })
  );

  if (error) {
    logError('ROUTE', `Failed to fetch route for ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }

  if (data && data.length > 0) {
    return res.json(data);
  }

  // Fallback to check-in / check-out coordinates if no intermediate pings were logged
  const { data: attRow } = await supabase
    .from('staff_attendance')
    .select('check_in, check_in_lat, check_in_lng, check_out, check_out_lat, check_out_lng')
    .eq('staff_id', staffId)
    .eq('date', targetDate)
    .maybeSingle();

  const fallbackPoints = [];
  if (attRow?.check_in_lat != null && attRow?.check_in_lng != null) {
    fallbackPoints.push({
      staff_id: staffId,
      latitude: attRow.check_in_lat,
      longitude: attRow.check_in_lng,
      timestamp: attRow.check_in,
    });
  }
  if (attRow?.check_out_lat != null && attRow?.check_out_lng != null) {
    fallbackPoints.push({
      staff_id: staffId,
      latitude: attRow.check_out_lat,
      longitude: attRow.check_out_lng,
      timestamp: attRow.check_out,
    });
  }

  res.json(fallbackPoints);
}));

app.post('/api/hr/staff', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.body.staff_id);
  const { name, mobile, role, password, base_salary, branch } = req.body;

  if (!staffId || !name || !mobile) {
    return res.status(400).json({ error: 'Staff ID, name, and mobile are required' });
  }

  const { data: existing } = await supabase
    .from('staff')
    .select('staff_id')
    .eq('staff_id', staffId)
    .maybeSingle();

  if (existing) {
    return res.status(400).json({ error: `Staff ID ${staffId} already exists` });
  }

  const { data, error } = await supabase
    .from('staff')
    .insert([{
      staff_id: staffId,
      name: String(name).trim(),
      mobile: String(mobile).trim(),
      role: role || 'Staff',
      password: password || 'password',
      base_salary: parseFloat(base_salary) || 0,
      branch: branch || 'Thiruvarur 01',
      is_password_set: true,
    }])
    .select()
    .single();

  if (error) {
    logError('STAFF', `Failed to add staff ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }

  logInfo('STAFF', `Added new staff ${staffId} (${name})`);
  res.json({ success: true, staff: data });
}));

app.put('/api/hr/staff/:staff_id', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.params.staff_id);
  const { name, mobile, role, branch, base_salary, police_verification_url, password } = req.body;

  const updates = {};
  if (name !== undefined) updates.name = String(name).trim();
  if (mobile !== undefined) updates.mobile = String(mobile).trim();
  if (role !== undefined) updates.role = role;
  if (branch !== undefined) updates.branch = branch;
  if (base_salary !== undefined) updates.base_salary = parseFloat(base_salary) || 0;
  if (police_verification_url !== undefined) updates.police_verification_url = police_verification_url || null;
  if (password && String(password).trim()) updates.password = String(password).trim();

  const { data, error } = await supabase
    .from('staff')
    .update(updates)
    .eq('staff_id', staffId)
    .select()
    .maybeSingle();

  if (error) {
    logError('STAFF', `Failed to update staff ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }
  if (!data) return res.status(404).json({ error: `Staff ${staffId} not found` });

  logInfo('STAFF', `Updated staff ${staffId}`);
  res.json({ success: true, staff: data });
}));

app.delete('/api/hr/staff/:staff_id', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.params.staff_id);

  // Clean up dependent rows first since schema foreign keys do not cascade
  const childTables = ['staff_locations', 'staff_attendance', 'staff_leaves', 'salary_payments'];
  for (const table of childTables) {
    const { error: childErr } = await supabase.from(table).delete().eq('staff_id', staffId);
    if (childErr) {
      logError('STAFF', `Failed clearing ${table} for ${staffId}`, childErr);
      return res.status(500).json({ error: `Failed to clean up ${table}: ${childErr.message}` });
    }
  }

  const { error } = await supabase.from('staff').delete().eq('staff_id', staffId);
  if (error) {
    logError('STAFF', `Failed to delete staff ${staffId}`, error);
    return res.status(500).json({ error: error.message });
  }

  logInfo('STAFF', `Deleted staff ${staffId}`);
  res.json({ success: true });
}));

// --- APPLICANT APPROVAL WITH EMAIL ---
app.post('/api/hr/applicants', asyncHandler(async (req, res) => {
  const { name, mobile, alternative_mobile, email, area, fathers_name, mothers_name, experience, degree, role, image_url, cert_10th_url, cert_12th_url, cert_degree_url } = req.body;

  const { data, error } = await supabase.from('applicants').insert([{
    name, mobile, alternative_mobile, email, area, fathers_name, mothers_name, experience, degree, role, image_url, cert_10th_url, cert_12th_url, cert_degree_url, status: 'pending',
  }]).select().single();

  if (error) {
    logError('APPLICANTS', 'Failed to insert applicant', error);
    return res.status(500).json({ error: error.message });
  }

  if (email) {
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
        <div style="background: #06b6d4; padding: 30px; text-align: center;">
          <h1 style="color: white; margin: 0; font-size: 24px;">Application Received</h1>
        </div>
        <div style="padding: 30px;">
          <p style="font-size: 16px;">Hello <b>${name}</b>,</p>
          <p style="font-size: 16px; line-height: 1.6;">Thank you for applying to Sindhuja Finance! We have successfully received your application for the <b>${role || 'Staff'}</b> position.</p>
          <p style="font-size: 16px; line-height: 1.6;">Our HR team will review your details and get back to you soon regarding the next steps.</p>
          <p style="font-size: 15px; margin-top: 30px; border-top: 1px solid #f1f5f9; padding-top: 20px;">Best Regards,<br><b>HR Department</b><br>Sindhuja Finance</p>
        </div>
      </div>
    `;
    await sendEmail(email, 'Application Received - Sindhuja Finance', html);
  }

  logInfo('APPLICANTS', `New applicant submitted: ${name}`);
  res.json({ success: true, applicant: data });
}));

app.get('/api/hr/applicants', cacheMiddleware(15), asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('applicants')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  if (error) {
    logError('APPLICANTS', 'Failed to fetch pending applicants', error);
    return res.status(500).json({ error: error.message });
  }
  res.json(data || []);
}));

app.put('/api/hr/applicants/:id/approve', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { base_salary, branch } = req.body;

  const { data: applicant, error: fetchErr } = await supabase
    .from('applicants')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (fetchErr) {
    logError('APPLICANTS', `Error loading applicant #${id}`, fetchErr);
    return res.status(500).json({ error: fetchErr.message });
  }
  if (!applicant) return res.status(404).json({ error: 'Applicant not found' });
  if (applicant.status !== 'pending') return res.status(400).json({ error: 'Applicant already processed' });

  const { data: existingStaff } = await supabase.from('staff').select('staff_id');
  let maxNumber = 0;
  for (const row of existingStaff || []) {
    const match = String(row.staff_id || '').match(/^STF(\d+)$/i);
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNumber) maxNumber = num;
    }
  }
  const staffId = `STF${String(maxNumber + 1).padStart(3, '0')}`;
  const tempPassword = Math.random().toString(36).slice(-8).toUpperCase();
  const assignedBranch = branch || 'Thiruvarur 01';

  const { error: insertError } = await supabase.from('staff').insert([{
    staff_id: staffId,
    name: applicant.name,
    mobile: applicant.mobile,
    role: applicant.role || 'Staff',
    password: tempPassword,
    base_salary: parseFloat(base_salary) || 15000,
    branch: assignedBranch,
    is_password_set: false,
  }]);

  if (insertError) {
    logError('APPLICANTS', `Failed creating staff for applicant #${id}`, insertError);
    return res.status(500).json({ error: insertError.message });
  }

  const { error: updErr } = await supabase
    .from('applicants')
    .update({ status: 'approved' })
    .eq('id', id);

  if (updErr) logError('APPLICANTS', `Failed updating applicant #${id} status`, updErr);

  if (applicant.email) {
    logInfo('APPROVAL', `Sending approval email to ${applicant.email} for ${staffId}`);
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
        <div style="background: #06b6d4; padding: 30px; text-align: center;">
          <h1 style="color: white; margin: 0; font-size: 24px;">Welcome to Sindhuja Finance!</h1>
        </div>
        <div style="padding: 30px;">
          <p style="font-size: 16px;">Hello <b>${applicant.name}</b>,</p>
          <p style="font-size: 16px; line-height: 1.6;">Congratulations! Your application has been <b style="color: #10b981;">Approved</b>. You are now officially part of our team as a <b style="color: #06b6d4;">${applicant.role || 'Staff'}</b> at the <b style="color: #06b6d4;">${assignedBranch}</b> branch.</p>
          <div style="background: #f8fafc; padding: 25px; border-radius: 10px; margin: 25px 0; border: 1px dashed #cbd5e1;">
            <p style="margin: 0 0 15px 0; font-weight: bold; color: #475569; text-transform: uppercase; font-size: 12px; letter-spacing: 0.1em;">LOGIN CREDENTIALS</p>
            <p style="margin: 0 0 10px 0; font-size: 16px;"><b>Staff ID:</b> <span style="color: #06b6d4; font-family: monospace;">${staffId}</span></p>
            <p style="margin: 0; font-size: 16px;"><b>Password:</b> <span style="color: #06b6d4; font-family: monospace;">${tempPassword}</span></p>
          </div>
          <p style="font-size: 15px; color: #64748b;">Please download the Staff App, log in using these credentials, and update your password immediately.</p>
          <p style="font-size: 15px; margin-top: 30px; border-top: 1px solid #f1f5f9; padding-top: 20px;">Best Regards,<br><b>HR Department</b><br>Sindhuja Finance</p>
        </div>
      </div>
    `;
    sendEmail(applicant.email, 'Welcome to the Team! - Selection Letter', html);
  } else {
    logInfo('APPROVAL', `No email found for applicant ${applicant.name}. Skipping email.`);
  }

  logInfo('APPLICANTS', `Approved applicant #${id} as ${staffId}`);
  res.json({ success: true, staff_id: staffId });
}));

app.put('/api/hr/applicants/:id/reject', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { data: applicant } = await supabase.from('applicants').select('*').eq('id', id).maybeSingle();

  const { error } = await supabase.from('applicants').update({ status: 'rejected' }).eq('id', id);
  if (error) {
    logError('APPLICANTS', `Failed rejecting applicant #${id}`, error);
    return res.status(500).json({ error: error.message });
  }

  if (applicant?.email) {
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
        <h2 style="color: #e11d48;">Application Status Update</h2>
        <p>Hello <b>${applicant.name}</b>,</p>
        <p>Thank you for your interest in joining Sindhuja Finance. After careful review, we regret to inform you that we will not be moving forward with your application at this time.</p>
        <p>We appreciate the time and effort you put into your application and wish you the best in your career pursuits.</p>
        <p>Best Regards,<br>HR Department<br>Sindhuja Finance</p>
      </div>
    `;
    sendEmail(applicant.email, 'Application Status - Sindhuja Finance', html);
  }

  logInfo('APPLICANTS', `Rejected applicant #${id}`);
  res.json({ success: true });
}));

// --- PAYROLL & ATTENDANCE DATA ---
app.get('/api/hr/attendance', cacheMiddleware(15), asyncHandler(async (req, res) => {
  const { month, days, date, all } = req.query;

  let exactDate = null;
  let startDate = null;
  let endDate = null;

  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    exactDate = date;
  } else if (month && /^\d{4}-\d{2}$/.test(month)) {
    const m = moment.tz(month, 'YYYY-MM', IST_TZ);
    startDate = m.clone().startOf('month').format('YYYY-MM-DD');
    endDate = m.clone().endOf('month').format('YYYY-MM-DD');
  } else if (all !== 'true') {
    const lookbackDays = Math.min(Math.max(parseInt(days, 10) || 30, 1), 365);
    startDate = nowIST().subtract(lookbackDays, 'days').format('YYYY-MM-DD');
  }

  const applyFilters = (q) => {
    let query = q.order('date', { ascending: false }).order('check_in', { ascending: false });
    if (exactDate) return query.eq('date', exactDate);
    if (startDate) query = query.gte('date', startDate);
    if (endDate) query = query.lte('date', endDate);
    return query;
  };

  const data = await queryWithStaffNames(
    () => applyFilters(supabase.from('staff_attendance').select('*, staff(name)')),
    () => applyFilters(supabase.from('staff_attendance').select('*'))
  );

  res.json(data);
}));

// Get Payroll Stats (Attendance count for the month)
app.get('/api/hr/payroll/stats/:month', asyncHandler(async (req, res) => {
  const { month } = req.params; // Format: YYYY-MM
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return res.status(400).json({ error: 'Invalid month format. Expected YYYY-MM' });
  }
  const m = moment.tz(month, 'YYYY-MM', IST_TZ);
  const startDate = m.clone().startOf('month').format('YYYY-MM-DD');
  const endDate = m.clone().endOf('month').format('YYYY-MM-DD');

  const { data: attendance, error } = await fetchAllRows(() =>
    supabase
      .from('staff_attendance')
      .select('staff_id, status')
      .gte('date', startDate)
      .lte('date', endDate)
  );

  if (error) {
    logError('PAYROLL', `Failed fetching stats for ${month}`, error);
    return res.status(500).json({ error: error.message });
  }

  const stats = (attendance || []).reduce((acc, curr) => {
    const key = normalizeStaffId(curr.staff_id);
    if (curr.status === 'Present') acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  res.json(stats);
}));

// Get Disbursement History for a month
app.get('/api/hr/payroll/history/:month', asyncHandler(async (req, res) => {
  const { month } = req.params;
  const variants = getMonthVariants(month);
  const data = await queryWithStaffNames(
    () => supabase.from('salary_payments').select('*, staff(name)').in('month_year', variants),
    () => supabase.from('salary_payments').select('*').in('month_year', variants)
  );
  res.json(data);
}));

app.post('/api/hr/payroll/disburse', asyncHandler(async (req, res) => {
  const staffId = normalizeStaffId(req.body.staff_id);
  const { month_year, present_days, base_salary, deductions, net_salary } = req.body;

  if (!staffId || !month_year) {
    return res.status(400).json({ error: 'staff_id and month_year are required' });
  }

  const gross_salary = parseFloat(base_salary) || 0;
  const { error } = await supabase.from('salary_payments').upsert(
    {
      staff_id: staffId,
      month_year,
      present_days: parseInt(present_days, 10) || 0,
      base_salary: gross_salary,
      gross_salary,
      deductions: parseFloat(deductions) || 0,
      net_salary: parseFloat(net_salary) || 0,
      status: 'Paid',
      processed_at: nowIST().toISOString(),
    },
    { onConflict: 'staff_id,month_year' }
  );

  if (error) {
    logError('PAYROLL', `Disbursement failed for ${staffId} (${month_year})`, error);
    return res.status(500).json({ error: error.message });
  }

  logInfo('PAYROLL', `Salary disbursed for ${staffId} (${month_year})`);
  res.json({ success: true });
}));

// Global Express error handler
app.use((err, req, res, next) => {
  logError('SERVER_ERROR', `${req.method} ${req.originalUrl}`, err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: err?.message || 'Internal server error' });
});

// --- SOCKET.IO ---
io.on('connection', (socket) => {
  logInfo('SOCKET', `Client connected: ${socket.id}`);

  socket.on('join-hr', () => {
    socket.join('hr-room');
    logInfo('SOCKET', `Socket ${socket.id} joined hr-room`);
  });

  socket.on('location-update', (data) => {
    if (!data?.staff_id) return;
    const latitude = data.latitude ?? data.lat;
    const longitude = data.longitude ?? data.lng;
    if (latitude == null || longitude == null) return;
    const staffId = normalizeStaffId(data.staff_id);
    logInfo('SOCKET', `Live location from ${staffId}: (${latitude}, ${longitude})`);
    io.to('hr-room').emit('live-location', {
      ...data,
      staff_id: staffId,
      latitude,
      longitude,
      timestamp: data.timestamp || nowIST().toISOString(),
    });
  });

  socket.on('disconnect', (reason) => {
    logInfo('SOCKET', `Client disconnected: ${socket.id} (${reason})`);
  });
});

async function verifySupabaseConnection() {
  try {
    const { error, count } = await supabase
      .from('staff')
      .select('staff_id', { count: 'exact', head: true });
    if (error) {
      logError('SUPABASE', 'Initial connection check failed', error);
    } else {
      logInfo('SUPABASE', `✅ Real-time Supabase Connected (Staff count: ${count ?? 0})`);
    }
  } catch (err) {
    logError('SUPABASE', 'Initial connection check threw an error', err);
  }
}

const PORT = process.env.PORT || 5001;

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    logError('SERVER', `Port ${PORT} is already in use. Stop the other process using port ${PORT} and try again.`);
    process.exit(1);
  }
  logError('SERVER', 'HTTP server error', err);
  process.exit(1);
});

server.listen(PORT, () => {
  logInfo('SERVER', `🚀 Master Server Ready at Port ${PORT}`);
  verifySupabaseConnection();
});
