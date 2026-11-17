// ============================================================================
// LOGIKA LENGKAP APLIKASI ABSENSI ABI & DASHBOARD ADMINISTRATOR (TAHAP 6)
// ============================================================================

let currentUser = null;
let currentProfile = null;
let pesantrenSettings = null;
let serverOffsetMs = 0;
let clockInterval = null;

// State Kamera & GPS
let mediaStream = null;
let capturedBlob = null;
let currentGps = null;

// Cache Data Admin untuk Filter & Ekspor Excel
let allProfilesCache = [];
let currentReportRows = [];

// ----------------------------------------------------------------------------
// 1. HELPER UMUM & WAKTU SERVER WIB
// ----------------------------------------------------------------------------
function calculateHaversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.asin(Math.sqrt(a));
}

async function syncServerClock() {
  const { data, error } = await supabaseClient.rpc('get_server_wib_info');
  if (error || !data) return;

  const serverUtcMs = new Date(data.server_utc).getTime();
  serverOffsetMs = serverUtcMs - Date.now();

  if (clockInterval) clearInterval(clockInterval);
  updateClockUI();
  clockInterval = setInterval(updateClockUI, 1000);
}

function getEstimatedServerWibParts() {
  const nowServer = new Date(Date.now() + serverOffsetMs);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = {};
  formatter.formatToParts(nowServer).forEach((p) => { parts[p.type] = p.value; });
  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    monthStr: `${parts.year}-${parts.month}`,
    timeStr: `${parts.hour}:${parts.minute}:${parts.second}`,
    dateObj: nowServer
  };
}

function updateClockUI() {
  const { timeStr, dateObj } = getEstimatedServerWibParts();
  document.getElementById('serverClockDisplay').textContent = `${timeStr} WIB`;
  const indoDate = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(dateObj);
  document.getElementById('serverDateDisplay').textContent = indoDate;
}

function formatWibTimeFromIso(isoStr) {
  if (!isoStr) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(isoStr)) + ' WIB';
}

async function openPrivatePhotoModal(photoPath, captionText) {
  if (!photoPath) return;
  const { data, error } = await supabaseClient.storage
    .from('attendance-photos')
    .createSignedUrl(photoPath, 120);

  if (error || !data?.signedUrl) {
    alert('Gagal memuat foto bukti absensi.');
    return;
  }
  document.getElementById('photoViewerCaption').textContent = captionText;
  document.getElementById('photoViewerImg').src = data.signedUrl;
  document.getElementById('photoViewerModal').classList.remove('hidden');
}

// ----------------------------------------------------------------------------
// 2. KAMERA DEPAN & GPS
// ----------------------------------------------------------------------------
function showAttendanceAlert(msg) {
  const box = document.getElementById('attendanceAlert');
  box.textContent = msg;
  box.classList.remove('hidden');
}

function hideAttendanceAlert() {
  document.getElementById('attendanceAlert').classList.add('hidden');
}

async function startFrontCamera() {
  hideAttendanceAlert();
  const video = document.getElementById('cameraVideo');
  const preview = document.getElementById('photoPreview');
  const placeholder = document.getElementById('cameraPlaceholder');
  const btnCapture = document.getElementById('btnCapturePhoto');

  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Browser tidak mendukung akses kamera.');
    }
    stopCameraStream();
    capturedBlob = null;
    updateSubmitButtonState();

    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 540 } },
      audio: false
    });

    video.srcObject = mediaStream;
    video.classList.remove('hidden');
    preview.classList.add('hidden');
    placeholder.classList.add('hidden');
    btnCapture.disabled = false;
  } catch (err) {
    showAttendanceAlert('Izin kamera ditolak atau kamera tidak tersedia. Absensi tidak dapat dilanjutkan.');
  }
}

function stopCameraStream() {
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
}

function captureSelfiePhoto() {
  const video = document.getElementById('cameraVideo');
  const canvas = document.getElementById('photoCanvas');
  const preview = document.getElementById('photoPreview');
  if (!mediaStream || video.videoWidth === 0) return;

  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

  canvas.toBlob((blob) => {
    capturedBlob = blob;
    preview.src = URL.createObjectURL(blob);
    preview.classList.remove('hidden');
    video.classList.add('hidden');
    stopCameraStream();
    document.getElementById('btnCapturePhoto').disabled = true;
    document.getElementById('btnStartCamera').textContent = 'Foto Ulang';
    updateSubmitButtonState();
  }, 'image/jpeg', 0.82);
}

function fetchCurrentGpsLocation() {
  hideAttendanceAlert();
  const statusBox = document.getElementById('gpsStatusBox');
  const detailText = document.getElementById('gpsDetailText');
  const btnGps = document.getElementById('btnGetLocation');

  if (!pesantrenSettings || pesantrenSettings.latitude === null || pesantrenSettings.longitude === null) {
    statusBox.className = 'status-pill err';
    statusBox.textContent = 'Koordinat pesantren belum diatur oleh Admin!';
    return;
  }

  if (!navigator.geolocation) {
    statusBox.className = 'status-pill err';
    statusBox.textContent = 'Perangkat tidak mendukung GPS.';
    return;
  }

  btnGps.disabled = true;
  btnGps.textContent = 'Mengambil sinyal GPS...';
  statusBox.className = 'status-pill warn';
  statusBox.textContent = 'Mencari koordinat lokasi Anda...';

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      btnGps.disabled = false;
      btnGps.textContent = 'Perbarui Lokasi GPS';

      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const acc = pos.coords.accuracy;
      const dist = calculateHaversineMeters(lat, lng, pesantrenSettings.latitude, pesantrenSettings.longitude);
      const maxRadius = pesantrenSettings.max_radius_meters || 50;
      const maxAcc = pesantrenSettings.max_gps_accuracy_meters || 50;

      detailText.textContent = `Lat: ${lat.toFixed(6)}, Lng: ${lng.toFixed(6)} | Akurasi: ±${Math.round(acc)}m | Jarak: ${dist.toFixed(1)}m`;

      if (acc > maxAcc) {
        currentGps = null;
        statusBox.className = 'status-pill err';
        statusBox.textContent = `Akurasi GPS terlalu lemah (±${Math.round(acc)}m, maks ${maxAcc}m). Pindah ke area terbuka.`;
      } else if (dist > maxRadius) {
        currentGps = null;
        statusBox.className = 'status-pill err';
        statusBox.textContent = `Di luar radius pesantren! Jarak ${dist.toFixed(1)}m (Maks. ${maxRadius}m).`;
      } else {
        currentGps = { lat, lng, accuracy: acc, distance: dist };
        statusBox.className = 'status-pill ok';
        statusBox.textContent = `Lokasi Valid! Jarak ${dist.toFixed(1)}m dari pesantren.`;
      }
      updateSubmitButtonState();
    },
    () => {
      btnGps.disabled = false;
      btnGps.textContent = 'Coba Ambil Lokasi Lagi';
      currentGps = null;
      statusBox.className = 'status-pill err';
      statusBox.textContent = 'Izin GPS ditolak atau sinyal lokasi tidak aktif.';
      updateSubmitButtonState();
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
  );
}

function updateSubmitButtonState() {
  document.getElementById('btnAbsenMasuk').disabled = !(capturedBlob && currentGps);
}

// ----------------------------------------------------------------------------
// 3. PENGIRIMAN ABSENSI & MODAL TERLAMBAT
// ----------------------------------------------------------------------------
async function handleAbsenMasukClick() {
  hideAttendanceAlert();
  if (!capturedBlob || !currentGps) return;

  const btn = document.getElementById('btnAbsenMasuk');
  btn.disabled = true;
  btn.textContent = 'Memeriksa waktu server...';

  try {
    const { data: timeInfo, error } = await supabaseClient.rpc('get_server_wib_info');
    if (error) throw error;

    if (timeInfo.is_late) {
      document.getElementById('modalLateTime').textContent = `${timeInfo.wib_time} WIB`;
      document.getElementById('modalToleranceTime').textContent = `${timeInfo.tolerance_time.slice(0, 5)} WIB`;
      document.getElementById('lateReasonInput').value = '';
      document.getElementById('btnConfirmLateSubmit').disabled = true;
      document.getElementById('lateModal').classList.remove('hidden');
      btn.disabled = false;
      btn.textContent = 'ABSEN MASUK SEKARANG';
    } else {
      await executeAttendanceSubmission(null);
    }
  } catch (err) {
    showAttendanceAlert(err.message || 'Gagal memeriksa waktu server.');
    btn.disabled = false;
    btn.textContent = 'ABSEN MASUK SEKARANG';
  }
}

async function executeAttendanceSubmission(lateReason) {
  const btn = document.getElementById('btnAbsenMasuk');
  const btnModal = document.getElementById('btnConfirmLateSubmit');
  btn.disabled = true;
  btn.textContent = 'Menyimpan absensi...';
  btnModal.disabled = true;

  try {
    const { dateStr } = getEstimatedServerWibParts();
    const filePath = `${currentUser.id}/${dateStr}_${Date.now()}.jpg`;

    const { error: uploadErr } = await supabaseClient.storage
      .from('attendance-photos')
      .upload(filePath, capturedBlob, { contentType: 'image/jpeg', upsert: false });

    if (uploadErr) throw new Error('Gagal mengunggah foto: ' + uploadErr.message);

    const { error: submitErr } = await supabaseClient.rpc('submit_attendance', {
      p_latitude: currentGps.lat,
      p_longitude: currentGps.lng,
      p_gps_accuracy: currentGps.accuracy,
      p_photo_path: filePath,
      p_late_reason: lateReason
    });

    if (submitErr) {
      await supabaseClient.storage.from('attendance-photos').remove([filePath]);
      throw new Error(submitErr.message);
    }

    document.getElementById('lateModal').classList.add('hidden');
    await loadTodayAttendanceAndHistory();
  } catch (err) {
    document.getElementById('lateModal').classList.add('hidden');
    showAttendanceAlert(err.message);
    btn.disabled = false;
    btn.textContent = 'ABSEN MASUK SEKARANG';
  }
}

// ----------------------------------------------------------------------------
// 4. STATUS HARI INI & RIWAYAT PRIBADI
// ----------------------------------------------------------------------------
async function loadTodayAttendanceAndHistory() {
  const { dateStr } = getEstimatedServerWibParts();

  const { data: records, error } = await supabaseClient
    .from('attendance')
    .select('*')
    .eq('user_id', currentUser.id)
    .order('attendance_date', { ascending: false })
    .limit(60);

  if (error) return;

  const todayRecord = records.find((r) => r.attendance_date === dateStr);

  if (todayRecord) {
    document.getElementById('attendanceProcessCard').classList.add('hidden');
    document.getElementById('alreadyCheckedInCard').classList.remove('hidden');

    const statusLabel = todayRecord.status === 'TEPAT_WAKTU'
      ? '<span style="color: var(--success); font-weight:700;">HADIR TEPAT WAKTU</span>'
      : '<span style="color: var(--danger); font-weight:700;">TERLAMBAT</span>';

    document.getElementById('todayReceiptDetails').innerHTML = `
      <div><strong>Nama:</strong> ${currentProfile.full_name}</div>
      <div><strong>Tanggal:</strong> ${todayRecord.attendance_date}</div>
      <div><strong>Jam Masuk:</strong> ${formatWibTimeFromIso(todayRecord.check_in_at)}</div>
      <div><strong>Status:</strong> ${statusLabel}</div>
      <div><strong>Jarak GPS:</strong> ${todayRecord.distance_meters} meter (±${todayRecord.gps_accuracy}m)</div>
      ${todayRecord.late_reason ? `<div><strong>Alasan Terlambat:</strong> ${todayRecord.late_reason}</div>` : ''}
    `;

    const { data: signedData } = await supabaseClient.storage
      .from('attendance-photos')
      .createSignedUrl(todayRecord.photo_path, 120);
    if (signedData?.signedUrl) {
      document.getElementById('todayReceiptPhoto').src = signedData.signedUrl;
    }
  } else {
    document.getElementById('attendanceProcessCard').classList.remove('hidden');
    document.getElementById('alreadyCheckedInCard').classList.add('hidden');
  }

  const historyList = document.getElementById('personalHistoryList');
  if (!records || records.length === 0) {
    historyList.innerHTML = '<p style="color: var(--text-muted); font-size: 0.9rem;">Belum ada riwayat absensi.</p>';
    return;
  }

  historyList.innerHTML = records.map((item) => {
    const badge = item.status === 'TEPAT_WAKTU'
      ? '<span class="badge-status badge-tepat">TEPAT WAKTU</span>'
      : '<span class="badge-status badge-telat">TERLAMBAT</span>';

    return `
      <div style="border-bottom: 1px solid var(--border); padding: 12px 0; display:flex; justify-content:space-between; align-items:center; gap:10px;">
        <div>
          <div><strong>${item.attendance_date}</strong> — ${formatWibTimeFromIso(item.check_in_at)} ${badge}</div>
          <div style="font-size:0.8rem; color:var(--text-muted); margin-top:3px;">Jarak: ${item.distance_meters}m | Akurasi: ±${item.gps_accuracy}m</div>
          ${item.late_reason ? `<div style="font-size:0.82rem; color:var(--danger); margin-top:3px;">Alasan: ${item.late_reason}</div>` : ''}
        </div>
        <button type="button" class="btn btn-outline btn-sm" onclick="openPrivatePhotoModal('${item.photo_path}', 'Selfie ${item.attendance_date}')">Lihat Foto</button>
      </div>
    `;
  }).join('');
}

// ----------------------------------------------------------------------------
// 5. DASHBOARD ADMIN, FILTER REKAP HARIAN/BULANAN & EKSPOR EXCEL
// ----------------------------------------------------------------------------
async function loadAdminDashboardData() {
  if (currentProfile.role !== 'admin') return;

  // 1. Ambil seluruh profil pengguna
  const { data: profiles } = await supabaseClient
    .from('profiles')
    .select('*')
    .order('full_name', { ascending: true });
  allProfilesCache = profiles || [];

  const activeUsers = allProfilesCache.filter((p) => p.is_active);
  const mode = document.getElementById('filterMode').value;
  const selectedDate = document.getElementById('filterDate').value;
  const selectedMonth = document.getElementById('filterMonth').value;
  const statusFilter = document.getElementById('filterStatus').value;
  const searchQuery = document.getElementById('filterSearchName').value.trim().toLowerCase();

  let query = supabaseClient.from('attendance').select('*').order('attendance_date', { ascending: false }).order('check_in_at', { ascending: true });

  if (mode === 'harian' && selectedDate) {
    query = query.eq('attendance_date', selectedDate);
  } else if (mode === 'bulanan' && selectedMonth) {
    const startDate = `${selectedMonth}-01`;
    const [y, m] = selectedMonth.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    const endDate = `${selectedMonth}-${String(lastDay).padStart(2, '0')}`;
    query = query.gte('attendance_date', startDate).lte('attendance_date', endDate);
  }

  const { data: attRows } = await query;
  const attendanceList = attRows || [];

  // Map profil berdasarkan ID
  const profileMap = {};
  allProfilesCache.forEach((p) => { profileMap[p.id] = p; });

  // Hitung Statistik
  const totalAbi = activeUsers.length;
  const tepatCount = attendanceList.filter((a) => a.status === 'TEPAT_WAKTU').length;
  const telatCount = attendanceList.filter((a) => a.status === 'TERLAMBAT').length;

  let belumCount = 0;
  let persentase = 0;

  if (mode === 'harian') {
    const hadirIds = new Set(attendanceList.map((a) => a.user_id));
    belumCount = activeUsers.filter((u) => !hadirIds.has(u.id)).length;
    persentase = totalAbi > 0 ? Math.round((attendanceList.length / totalAbi) * 100) : 0;
  } else {
    belumCount = '-';
    const uniqueUsersPresent = new Set(attendanceList.map((a) => a.user_id)).size;
    persentase = totalAbi > 0 ? Math.round((uniqueUsersPresent / totalAbi) * 100) : 0;
  }

  document.getElementById('statTotalAbi').textContent = totalAbi;
  document.getElementById('statTepatWaktu').textContent = tepatCount;
  document.getElementById('statTerlambat').textContent = telatCount;
  document.getElementById('statBelumAbsen').textContent = belumCount;
  document.getElementById('statPersentase').textContent = `${persentase}%`;

  // Gabungkan baris untuk tabel & ekspor Excel
  let combinedRows = attendanceList.map((a) => ({
    tanggal: a.attendance_date,
    nama: profileMap[a.user_id]?.full_name || 'Pengguna Dihapus',
    jam: formatWibTimeFromIso(a.check_in_at),
    status: a.status,
    jarak: `${a.distance_meters}m`,
    akurasi: `±${a.gps_accuracy}m`,
    koordinat: `${a.latitude.toFixed(5)}, ${a.longitude.toFixed(5)}`,
    alasan: a.late_reason || '-',
    photo_path: a.photo_path
  }));

  // Tambahkan daftar "Belum Absen" jika mode harian
  if (mode === 'harian') {
    const hadirIds = new Set(attendanceList.map((a) => a.user_id));
    activeUsers.forEach((u) => {
      if (!hadirIds.has(u.id)) {
        combinedRows.push({
          tanggal: selectedDate,
          nama: u.full_name,
          jam: '-',
          status: 'BELUM_ABSEN',
          jarak: '-',
          akurasi: '-',
          koordinat: '-',
          alasan: '-',
          photo_path: null
        });
      }
    });
  }

  // Terapkan Filter Status & Pencarian Nama
  combinedRows = combinedRows.filter((r) => {
    const matchStatus = statusFilter === 'ALL' || r.status === statusFilter;
    const matchName = !searchQuery || r.nama.toLowerCase().includes(searchQuery);
    return matchStatus && matchName;
  });

  currentReportRows = combinedRows;
  renderAdminAttendanceTable(combinedRows);
}

function renderAdminAttendanceTable(rows) {
  const tbody = document.getElementById('adminAttendanceTableBody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--text-muted);">Tidak ada data yang sesuai filter.</td></tr>';
    return;
  }

  tbody.innerHTML = rows.map((r) => {
    let badge = '<span class="badge-status badge-belum">BELUM ABSEN</span>';
    if (r.status === 'TEPAT_WAKTU') badge = '<span class="badge-status badge-tepat">TEPAT WAKTU</span>';
    if (r.status === 'TERLAMBAT') badge = '<span class="badge-status badge-telat">TERLAMBAT</span>';

    const photoBtn = r.photo_path
      ? `<button type="button" class="btn btn-outline btn-sm" onclick="openPrivatePhotoModal('${r.photo_path}', '${r.nama} (${r.tanggal})')">Lihat</button>`
      : '-';

    return `
      <tr>
        <td>${r.tanggal}</td>
        <td><strong>${r.nama}</strong></td>
        <td>${r.jam}</td>
        <td>${badge}</td>
        <td style="font-size:0.8rem;">${r.jarak} (${r.akurasi})<br><span style="color:var(--text-muted);">${r.koordinat}</span></td>
        <td>${r.alasan}</td>
        <td>${photoBtn}</td>
      </tr>
    `;
  }).join('');
}

function exportAttendanceToExcel() {
  if (!currentReportRows || currentReportRows.length === 0) {
    alert('Tidak ada data untuk diekspor.');
    return;
  }
  const excelData = currentReportRows.map((r, idx) => ({
    'No': idx + 1,
    'Tanggal': r.tanggal,
    'Nama Abi': r.nama,
    'Jam Masuk (WIB)': r.jam,
    'Status Kehadiran': r.status.replace('_', ' '),
    'Jarak dari Pesantren': r.jarak,
    'Akurasi GPS': r.akurasi,
    'Koordinat GPS': r.koordinat,
    'Alasan Keterlambatan': r.alasan
  }));

  const worksheet = XLSX.utils.json_to_sheet(excelData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Rekap Absensi');

  const mode = document.getElementById('filterMode').value;
  const label = mode === 'harian'
    ? document.getElementById('filterDate').value
    : document.getElementById('filterMonth').value;
  XLSX.writeFile(workbook, `Rekap_Absensi_Sulaimaniyah_${label}.xlsx`);
}

// ----------------------------------------------------------------------------
// 6. KELOLA AKUN ABI & ADMIN + PENGATURAN PESANTREN
// ----------------------------------------------------------------------------
async function loadAdminUsersList() {
  if (currentProfile.role !== 'admin') return;
  const { data } = await supabaseClient.from('profiles').select('*').order('created_at', { ascending: true });
  const tbody = document.getElementById('adminUsersTableBody');
  if (!data) return;

  tbody.innerHTML = data.map((u) => `
    <tr>
      <td><strong>${u.full_name}</strong></td>
      <td>${u.email}</td>
      <td><span class="badge-gold">${u.role.toUpperCase()}</span></td>
      <td>${u.is_active ? '<span class="badge-status badge-tepat">AKTIF</span>' : '<span class="badge-status badge-telat">NONAKTIF</span>'}</td>
      <td>
        ${u.id !== currentUser.id ? `
          <button type="button" class="btn btn-outline btn-sm" onclick="toggleUserActive('${u.id}', ${!u.is_active})">
            ${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
          </button>
          <button type="button" class="btn btn-gold btn-sm" onclick="toggleUserRole('${u.id}', '${u.role === 'admin' ? 'abi' : 'admin'}')">
            Ubah ke ${u.role === 'admin' ? 'ABI' : 'ADMIN'}
          </button>
        ` : '<span style="font-size:0.78rem; color:var(--text-muted);">Akun Anda</span>'}
      </td>
    </tr>
  `).join('');
}

async function toggleUserActive(userId, newState) {
  await supabaseClient.from('profiles').update({ is_active: newState }).eq('id', userId);
  await loadAdminUsersList();
  await loadAdminDashboardData();
}

async function toggleUserRole(userId, newRole) {
  if (!confirm(`Ubah peran pengguna ini menjadi ${newRole.toUpperCase()}?`)) return;
  await supabaseClient.from('profiles').update({ role: newRole }).eq('id', userId);
  await loadAdminUsersList();
}

async function loadSettings() {
  const { data } = await supabaseClient.from('settings').select('*').eq('id', 1).single();
  if (!data) return;
  pesantrenSettings = data;

  document.getElementById('headerPesantrenName').textContent = data.pesantren_name;
  document.getElementById('maxRadiusLabel').textContent = data.max_radius_meters;
  document.getElementById('toleranceRuleBadge').textContent = `Batas Toleransi: ${data.tolerance_time.slice(0, 5)} WIB`;

  // Isi form pengaturan admin
  document.getElementById('setPesantrenName').value = data.pesantren_name;
  document.getElementById('setLatitude').value = data.latitude ?? '';
  document.getElementById('setLongitude').value = data.longitude ?? '';
  document.getElementById('setRadius').value = data.max_radius_meters;
  document.getElementById('setToleranceTime').value = data.tolerance_time.slice(0, 5);
}

// ----------------------------------------------------------------------------
// 7. NAVIGASI PANEL & INISIALISASI SESI
// ----------------------------------------------------------------------------
function switchPanel(panelId) {
  const allPanels = ['panelAbsensi', 'panelRiwayat', 'panelDashboard', 'panelUsers', 'panelSettings'];
  allPanels.forEach((id) => document.getElementById(id).classList.add('hidden'));
  document.getElementById(panelId).classList.remove('hidden');

  document.querySelectorAll('.sidebar-btn, .nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-panel') === panelId);
  });

  if (panelId === 'panelDashboard') loadAdminDashboardData();
  if (panelId === 'panelUsers') loadAdminUsersList();
  if (panelId === 'panelSettings') loadSettings();
  if (panelId === 'panelRiwayat') loadTodayAttendanceAndHistory();
}

async function checkSessionAndRoute() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) {
    document.body.classList.remove('is-admin-mode');
    document.getElementById('loginView').classList.remove('hidden');
    document.getElementById('mainAppView').classList.add('hidden');
    document.getElementById('topbarUserArea').classList.add('hidden');
    document.getElementById('bottomNav').classList.add('hidden');
    return;
  }

  const { data: profile, error } = await supabaseClient
    .from('profiles')
    .select('*')
    .eq('id', session.user.id)
    .single();

  if (error || !profile || !profile.is_active) {
    await supabaseClient.auth.signOut();
    return checkSessionAndRoute();
  }

  currentUser = session.user;
  currentProfile = profile;

  document.getElementById('loginView').classList.add('hidden');
  document.getElementById('mainAppView').classList.remove('hidden');
  document.getElementById('topbarUserArea').classList.remove('hidden');
  document.getElementById('bottomNav').classList.remove('hidden');

  document.getElementById('userRoleBadge').textContent = profile.role.toUpperCase();
  document.getElementById('userDisplayName').textContent = profile.full_name;

  const isAdmin = profile.role === 'admin';
  document.body.classList.toggle('is-admin-mode', isAdmin);
  document.getElementById('adminSidebar').classList.toggle('hidden', !isAdmin);
  document.getElementById('contentContainer').classList.toggle('abi-narrow', !isAdmin);
  document.querySelectorAll('.admin-only-nav').forEach((el) => el.classList.toggle('hidden', !isAdmin));

  await loadSettings();
  await syncServerClock();

  const { dateStr, monthStr } = getEstimatedServerWibParts();
  document.getElementById('filterDate').value = dateStr;
  document.getElementById('filterMonth').value = monthStr;

  await loadTodayAttendanceAndHistory();
  switchPanel('panelAbsensi');
}

document.addEventListener('DOMContentLoaded', () => {
  // Login & Logout
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertBox = document.getElementById('loginAlert');
    alertBox.classList.add('hidden');
    const btn = document.getElementById('btnLoginSubmit');
    btn.disabled = true;
    btn.textContent = 'Memeriksa akun...';

    const { error } = await supabaseClient.auth.signInWithPassword({
      email: document.getElementById('loginEmail').value.trim(),
      password: document.getElementById('loginPassword').value
    });
    btn.disabled = false;
    btn.textContent = 'Masuk Sekarang';

    if (error) {
      alertBox.textContent = 'Email atau kata sandi salah.';
      alertBox.classList.remove('hidden');
      return;
    }
    await checkSessionAndRoute();
  });

  document.getElementById('btnLogout').addEventListener('click', async () => {
    stopCameraStream();
    await supabaseClient.auth.signOut();
    await checkSessionAndRoute();
  });

  // Navigasi Sidebar & Bottom Nav
  document.querySelectorAll('.sidebar-btn, .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchPanel(btn.getAttribute('data-panel')));
  });

  // Kamera, GPS & Absen
  document.getElementById('btnStartCamera').addEventListener('click', startFrontCamera);
  document.getElementById('btnCapturePhoto').addEventListener('click', captureSelfiePhoto);
  document.getElementById('btnGetLocation').addEventListener('click', fetchCurrentGpsLocation);
  document.getElementById('btnAbsenMasuk').addEventListener('click', handleAbsenMasukClick);

  // Modal Terlambat & Modal Foto
  document.getElementById('lateReasonInput').addEventListener('input', (e) => {
    document.getElementById('btnConfirmLateSubmit').disabled = e.target.value.trim().length < 3;
  });
  document.getElementById('btnCancelLateModal').addEventListener('click', () => {
    document.getElementById('lateModal').classList.add('hidden');
  });
  document.getElementById('btnConfirmLateSubmit').addEventListener('click', () => {
    const reason = document.getElementById('lateReasonInput').value.trim();
    if (reason) executeAttendanceSubmission(reason);
  });
  document.getElementById('btnClosePhotoViewer').addEventListener('click', () => {
    document.getElementById('photoViewerModal').classList.add('hidden');
  });

  // Filter Dashboard & Ekspor Excel
  document.getElementById('filterMode').addEventListener('change', (e) => {
    const isHarian = e.target.value === 'harian';
    document.getElementById('filterDateWrapper').classList.toggle('hidden', !isHarian);
    document.getElementById('filterMonthWrapper').classList.toggle('hidden', isHarian);
    loadAdminDashboardData();
  });
  ['filterDate', 'filterMonth', 'filterStatus'].forEach((id) => {
    document.getElementById(id).addEventListener('change', loadAdminDashboardData);
  });
  document.getElementById('filterSearchName').addEventListener('input', loadAdminDashboardData);
  document.getElementById('btnExportExcel').addEventListener('click', exportAttendanceToExcel);

  // Form Buat Akun Baru (Admin)
  document.getElementById('createUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertBox = document.getElementById('createUserAlert');
    const btn = document.getElementById('btnCreateUser');
    alertBox.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'Membuat akun...';

    const { error } = await supabaseClient.rpc('admin_create_user', {
      p_email: document.getElementById('newUserEmail').value.trim(),
      p_password: document.getElementById('newUserPassword').value,
      p_full_name: document.getElementById('newUserName').value.trim(),
      p_role: document.getElementById('newUserRole').value
    });

    btn.disabled = false;
    btn.textContent = 'Buat Akun';

    if (error) {
      alertBox.className = 'alert alert-err';
      alertBox.textContent = error.message;
      alertBox.classList.remove('hidden');
      return;
    }

    alertBox.className = 'alert alert-ok';
    alertBox.textContent = 'Akun baru berhasil dibuat dan siap digunakan untuk login!';
    alertBox.classList.remove('hidden');
    document.getElementById('createUserForm').reset();
    await loadAdminUsersList();
  });

  // Form Pengaturan Pesantren (Admin)
  document.getElementById('btnUseCurrentGpsSettings').addEventListener('click', () => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        document.getElementById('setLatitude').value = pos.coords.latitude;
        document.getElementById('setLongitude').value = pos.coords.longitude;
      },
      () => alert('Gagal membaca GPS perangkat. Pastikan izin lokasi diaktifkan.'),
      { enableHighAccuracy: true }
    );
  });

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertBox = document.getElementById('settingsAlert');
    const btn = document.getElementById('btnSaveSettings');
    alertBox.classList.add('hidden');
    btn.disabled = true;

    const { error } = await supabaseClient
      .from('settings')
      .update({
        pesantren_name: document.getElementById('setPesantrenName').value.trim(),
        latitude: parseFloat(document.getElementById('setLatitude').value),
        longitude: parseFloat(document.getElementById('setLongitude').value),
        max_radius_meters: parseInt(document.getElementById('setRadius').value, 10),
        tolerance_time: document.getElementById('setToleranceTime').value + ':00',
        updated_by: currentUser.id,
        updated_at: new Date().toISOString()
      })
      .eq('id', 1);

    btn.disabled = false;
    if (error) {
      alertBox.className = 'alert alert-err';
      alertBox.textContent = 'Gagal menyimpan: ' + error.message;
      alertBox.classList.remove('hidden');
      return;
    }

    await loadSettings();
    alertBox.className = 'alert alert-ok';
    alertBox.textContent = 'Pengaturan pesantren berhasil diperbarui!';
    alertBox.classList.remove('hidden');
  });

  checkSessionAndRoute();
});