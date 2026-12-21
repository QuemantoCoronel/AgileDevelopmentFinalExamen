/**
 * PAYCONTROL ENTERPRISE - SISTEMA DE CONTROL DE CUENTAS POR PAGAR
 * Lógica de frontend con Autenticación (Gerente / Asistente) y Vista Post-it
 */

// System Date Computation (Dynamic real-time detection)
function getSystemToday() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function getTodayFormattedFull() {
  const now = new Date();
  const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
  const str = now.toLocaleDateString('es-PE', options);
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function updateLiveDateDisplay() {
  const el = document.getElementById('liveDateText');
  if (el) {
    el.textContent = `Hoy: ${getTodayFormattedFull()}`;
  }
}

// Global State
const state = {
  currentUser: null, // { role: 'gerente' | 'asistente', name, title, email }
  currentMonth: getTodayStr().slice(0, 7), // Siempre inicia en el mes actual real
  get todayDate() {
    return getSystemToday();
  },
  viewMode: 'postits', // 'postits' (default) or 'table'
  debts: [],
  filteredDebts: [],
  monthStats: null,
  yearlyAnalytics: null,
  drillMonth: null,
  reportDebtsMap: {},
  swRegistration: null,
  dueTodayCount: 0,
  lastNotifiedKey: '',
  config: {
    ownerName: 'TechSolutions Perú S.A.C.',
    ownerDocument: '20601827361',
    ownerAliases: ['Carlos Mendoza'],
    locations: [{ id: 'loc-1', name: 'Sede Principal', address: '', supplies: [] }],
    paymentMethods: [],
    emailSettings: { defaultRecipient: '', fromEmail: '', smtpHost: '', smtpPort: 465, smtpUser: '', hasSmtpPass: false, hasResendApiKey: false },
    mpSettings: { env: 'sandbox', currency: 'PEN', publicBaseUrl: '', defaultPayerEmail: 'test_user@testuser.com', configured: false, tokenPreview: '' }
  },
  selectedReceiptFile: null,
  selectedPaymentProofFile: null,
  activePaymentMethod: 'Transferencia',
  selectedDirectMethodId: '',
  receiptCodeValid: false,
  editReceiptCodeValid: true,
  paymentRefValid: false
};

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Setiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

// Initialize on DOM Ready
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  buildMonthPickerOptions();
  checkSession();
  setupEventListeners();
  updateLiveDateDisplay();
  updateDateHelperTexts();
  initAutoDayTracker();
  initDeviceNotifications();
});

let lastObservedDay = '';

function initAutoDayTracker() {
  lastObservedDay = getTodayStr();

  // Check day change periodically (every 15 seconds)
  setInterval(() => {
    const currentDay = getTodayStr();
    if (currentDay !== lastObservedDay) {
      lastObservedDay = currentDay;
      updateLiveDateDisplay();
      updateDateHelperTexts();
      applyFiltersAndRender();
      updateSummaryKPIs();
    }
  }, 15000);

  // Check on window focus or visibility change
  window.addEventListener('focus', () => {
    updateLiveDateDisplay();
    updateDateHelperTexts();
    applyFiltersAndRender();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      updateLiveDateDisplay();
      updateDateHelperTexts();
      applyFiltersAndRender();
    }
  });
}

// ==========================================================================
// THEME SETUP & CONTRAST FIX
// ==========================================================================
function initTheme() {
  const saved = localStorage.getItem('paycontrol_theme');
  const theme = (saved === 'dark' || saved === 'light') ? saved : 'light';
  document.documentElement.setAttribute('data-theme', theme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('paycontrol_theme', next);
  showToast(`Modo visual cambiado a: ${next === 'dark' ? 'Oscuro' : 'Claro'}`, 'info');
}

// ==========================================================================
// AUTHENTICATION & SESSION MANAGEMENT
// ==========================================================================
function checkSession() {
  const sessionUser = sessionStorage.getItem('paycontrol_user');
  if (sessionUser) {
    try {
      state.currentUser = JSON.parse(sessionUser);
      showApp();
      return;
    } catch {
      // Invalid session, proceed to login
    }
  }
  showLogin();
}

function showLogin() {
  document.getElementById('loginOverlay').style.display = 'flex';
  document.getElementById('appContainer').style.display = 'none';
  document.getElementById('loginErrorAlert').style.display = 'none';
}

function showApp() {
  document.getElementById('loginOverlay').style.display = 'none';
  document.getElementById('appContainer').style.display = 'block';

  // Apply User Profile Info
  const userName = document.getElementById('currentUserName');
  const userTitle = document.getElementById('currentUserTitle');
  const roleBanner = document.getElementById('roleBanner');
  const roleBannerText = document.getElementById('roleBannerText');
  const toolbarActions = document.getElementById('toolbarActions');

  userName.textContent = state.currentUser.name;
  userTitle.textContent = state.currentUser.title;

  const analyticsSection = document.getElementById('adminAnalyticsSection');
  const btnEditMgrName = document.getElementById('btnEditManagerName');

  if (state.currentUser.role === 'gerente') {
    userTitle.style.color = '#818cf8';
    if (analyticsSection) analyticsSection.style.display = 'block';
    if (btnEditMgrName) btnEditMgrName.style.display = 'inline-flex';
    if (roleBanner) {
      roleBanner.className = 'role-banner gerente-mode';
    }
    if (roleBannerText) {
      roleBannerText.innerHTML = `
        <strong>Pantalla Principal de Administración / Gerencia:</strong> Deudas activas no pagadas (mes actual + arrastradas), gráfico dinámico anual con navegación Nivel 2 y configuración de medios de pago.
      `;
    }

    toolbarActions.innerHTML = `
      <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
        <span class="badge-pill indigo" style="padding: 6px 12px; font-size: 0.8rem;" id="activeOwnerPill">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right: 4px;"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          Titular: ${escapeHtml(state.config.ownerName)}
        </span>
        <button type="button" class="btn btn-success btn-sm" onclick="openMonthlyReportModal()" title="Ver deudas pagadas del mes, descargar PDF y enviar al correo">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          Reporte Mensual PDF
        </button>
        <button type="button" class="btn btn-primary btn-sm" onclick="openCompanyConfigModal()" title="Configurar titular, locales, billeteras/tarjetas, correo PDF y datos demo">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          Config. Admin / Medios
        </button>
      </div>
    `;
  } else {
    // Asistente Role
    userTitle.style.color = 'var(--accent-primary)';
    if (analyticsSection) analyticsSection.style.display = 'none';
    if (btnEditMgrName) btnEditMgrName.style.display = 'none';
    if (roleBanner) {
      roleBanner.className = 'role-banner asistente-mode';
    }
    if (roleBannerText) {
      roleBannerText.innerHTML = `
        <strong>Modo Operativo (Asistente):</strong> Encargada de crear tareas de pago, adjuntar recibos y ejecutar pagos (con voucher o Pago Directo a proveedores).
      `;
    }

    toolbarActions.innerHTML = `
      <span class="badge-pill indigo" style="padding: 6px 10px; font-size: 0.76rem;" id="activeOwnerPill" title="Titular autorizado configurado por Gerencia">
        Titular: ${escapeHtml(state.config.ownerName)}
      </span>
      <button type="button" class="btn btn-primary" id="btnNewDebt" onclick="openNewDebtModal()">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        Nueva Tarea de Pago
      </button>
      <button type="button" class="btn btn-success btn-sm" onclick="openMonthlyReportModal()" title="Ver deudas pagadas del mes, descargar PDF y enviar al correo">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
        Reporte Mensual PDF
      </button>
      <button type="button" class="btn btn-secondary" id="btnRecurringMonth" onclick="openRecurringModal()">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
        Recurrentes
      </button>
    `;
  }

  updateLiveDateDisplay();
  updateDateHelperTexts();
  loadCompanyConfig();
  loadData();
  // Al entrar al sistema (Asistente o Gerente), SIEMPRE notificar deudas atrasadas, que vencen hoy y pendientes
  state.lastNotifiedKey = '';
  checkAndTriggerDueTodayNotification(true);
  handleMercadoPagoReturnParams();
}

async function handleLoginSubmit(e) {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const password = document.getElementById('loginPassword').value;
  const errorAlert = document.getElementById('loginErrorAlert');
  if (errorAlert) errorAlert.style.display = 'none';

  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.success && json.user) {
      state.currentUser = json.user;
      sessionStorage.setItem('paycontrol_user', JSON.stringify(json.user));
      showToast(`Bienvenido al sistema, ${json.user.name}`, 'success');
      showApp();
    } else {
      if (errorAlert) {
        errorAlert.textContent = json.message || 'Credenciales incorrectas. Verifique su correo o contraseña.';
        errorAlert.style.display = 'block';
      }
    }
  } catch {
    if (errorAlert) {
      errorAlert.textContent = 'No se pudo conectar con el servidor de autenticación.';
      errorAlert.style.display = 'block';
    }
  }
}

function handleLogout() {
  sessionStorage.removeItem('paycontrol_user');
  state.currentUser = null;
  state.lastNotifiedKey = '';
  document.getElementById('loginForm').reset();
  showLogin();
  showToast('Sesión cerrada correctamente.', 'info');
}

// ==========================================================================
// VIEW MODE SWITCHER (Post-its vs Tabla)
// ==========================================================================
function setViewMode(mode) {
  state.viewMode = mode;
  const btnPostits = document.getElementById('btnViewPostits');
  const btnTable = document.getElementById('btnViewTable');
  const postitGrid = document.getElementById('postitGrid');
  const tableWrapper = document.getElementById('tableWrapper');

  if (mode === 'postits') {
    btnPostits.classList.add('active');
    btnTable.classList.remove('active');
    postitGrid.style.display = 'grid';
    tableWrapper.style.display = 'none';
  } else {
    btnTable.classList.add('active');
    btnPostits.classList.remove('active');
    postitGrid.style.display = 'none';
    tableWrapper.style.display = 'block';
  }
}

// ==========================================================================
// DOM LISTENERS & DROPZONES
// ==========================================================================
function setupEventListeners() {
  setupDropzone('dropzoneReceipt', 'fileReceipt', handleFileReceiptSelect);
  setupDropzone('dropzonePaymentProof', 'filePaymentProof', handleFilePaymentProofSelect);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open'));
    }
  });

  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        overlay.classList.remove('open');
      }
    });
  });

  // Close gear menu when clicking outside
  document.addEventListener('click', (e) => {
    const gearBtn = document.getElementById('btnPostitGear');
    const dropdown = document.getElementById('postitGearDropdown');
    if (dropdown && dropdown.style.display !== 'none') {
      if (!dropdown.contains(e.target) && (!gearBtn || !gearBtn.contains(e.target))) {
        dropdown.style.display = 'none';
      }
    }
  });

  // Draft persistence for new debt modal (D03)
  const formNewDebt = document.getElementById('formNewDebt');
  if (formNewDebt) {
    ['input', 'change'].forEach(evt => {
      formNewDebt.addEventListener(evt, () => {
        saveNewDebtDraft();
      });
    });
  }
}

function setupDropzone(dropzoneId, inputId, onSelectFn) {
  const dropzone = document.getElementById(dropzoneId);
  const input = document.getElementById(inputId);
  if (!dropzone || !input) return;

  ['dragenter', 'dragover'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    }, false);
  });

  ['dragleave', 'drop'].forEach(eventName => {
    dropzone.addEventListener(eventName, (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
    }, false);
  });

  dropzone.addEventListener('drop', (e) => {
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      input.files = e.dataTransfer.files;
      onSelectFn(input);
    }
  });
}

// ==========================================================================
// DATA FETCHING & API INTERACTION
// ==========================================================================
async function loadData() {
  try {
    const [debtsRes, statsRes] = await Promise.all([
      fetch(`/api/debts?view=active&month=${encodeURIComponent(state.currentMonth)}`),
      fetch(`/api/stats?month=${encodeURIComponent(state.currentMonth)}`)
    ]);

    if (debtsRes.ok) {
      const json = await debtsRes.json();
      const raw = Array.isArray(json.data) ? json.data : [];
      // Por defecto SOLO mostrar deudas NO pagadas del mes actual + meses anteriores no pagadas
      state.debts = raw.filter(d => d.status !== 'Pagado');
      try { localStorage.removeItem('paycontrol_debts'); } catch (e) {}
    } else {
      state.debts = [];
      showToast('No se pudieron cargar las obligaciones del servidor.', 'error');
    }

    if (statsRes.ok) {
      const statsJson = await statsRes.json();
      state.monthStats = statsJson.summary || null;
    } else {
      state.monthStats = null;
    }
  } catch (e) {
    state.debts = [];
    state.monthStats = null;
    showToast('Error de conexión con el servidor al cargar datos.', 'error');
  }

  syncMonthSelect();
  updateMonthDisplay();
  applyFiltersAndRender();
  updateSummaryKPIs();

  if (state.currentUser?.role === 'gerente') {
    loadYearlyAnalytics();
    if (state.drillMonth) {
      openAnalyticsDrillDown(state.drillMonth);
    }
  }
}

function buildMonthPickerOptions() {
  const sel = document.getElementById('monthPickerSelect');
  if (!sel) return;

  const todayMonth = getTodayStr().slice(0, 7);
  const [baseY, baseM] = todayMonth.split('-').map(Number);

  sel.innerHTML = '';
  for (let offset = -11; offset <= 6; offset++) {
    let y = baseY;
    let m = baseM + offset;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    const val = `${y}-${String(m).padStart(2, '0')}`;
    if (val < '2020-01' || val > '2035-12') continue;

    const opt = document.createElement('option');
    opt.value = val;
    let suffix = '';
    if (val === todayMonth) suffix = ' (Actual)';
    else if (val < todayMonth) suffix = ' (Pasado)';
    else if (offset === 1) suffix = ' (Siguiente)';
    opt.textContent = `${MONTH_NAMES[m - 1]} ${y}${suffix}`;
    if (val === state.currentMonth) opt.selected = true;
    sel.appendChild(opt);
  }
  syncMonthSelect();
}

// ==========================================================================
// MONTH NAVIGATION
// ==========================================================================
function navigateMonth(offset) {
  const parts = state.currentMonth.split('-');
  let year = parseInt(parts[0], 10);
  let month = parseInt(parts[1], 10) + offset;

  if (month < 1) {
    month = 12;
    year--;
  } else if (month > 12) {
    month = 1;
    year++;
  }

  const nextMonthStr = `${year}-${String(month).padStart(2, '0')}`;
  if (nextMonthStr < '2020-01') {
    showToast('Límite inferior del calendario alcanzado (Enero 2020).', 'info');
    return;
  }
  if (nextMonthStr > '2035-12') {
    showToast('Límite superior del calendario alcanzado (Diciembre 2035).', 'info');
    return;
  }

  state.currentMonth = nextMonthStr;
  syncMonthSelect();
  loadData();
}

function onMonthPickerChange(val) {
  state.currentMonth = val;
  loadData();
}

function syncMonthSelect() {
  const sel = document.getElementById('monthPickerSelect');
  if (sel) {
    let exists = false;
    for (let i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value === state.currentMonth) {
        sel.selectedIndex = i;
        exists = true;
        break;
      }
    }
    if (!exists) {
      const parts = state.currentMonth.split('-');
      const y = parts[0];
      const m = parseInt(parts[1], 10);
      const opt = document.createElement('option');
      opt.value = state.currentMonth;
      opt.textContent = `${MONTH_NAMES[m - 1]} ${y}`;
      sel.appendChild(opt);
      sel.value = state.currentMonth;
    }
  }
}

function updateMonthDisplay() {
  const parts = state.currentMonth.split('-');
  const y = parts[0];
  const m = parseInt(parts[1], 10);
  const monthName = MONTH_NAMES[m - 1] || '';

  const displayEl = document.getElementById('currentMonthDisplay');
  const subEl = document.getElementById('currentMonthSub');

  if (displayEl) displayEl.textContent = `${monthName} ${y}`;
  if (subEl) {
    const currentActiveMonth = getTodayStr().slice(0, 7);
    if (state.currentMonth === currentActiveMonth) {
      subEl.textContent = 'Periodo Actual';
    } else if (state.currentMonth < currentActiveMonth) {
      subEl.textContent = 'Periodo Pasado (Historial)';
    } else {
      subEl.textContent = '';
    }
  }
}

// ==========================================================================
// DYNAMIC DATE & INPUT CONSTRAINTS (AMPLIO RANGO 2020-2035 SIN RESTRICCIONES PARA PRUEBAS)
// ==========================================================================
const MAX_CREATION_DATE = '2035-12-31';

function getTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getTodayFormattedDMY() {
  const d = new Date();
  const day = String(d.getDate()).padStart(2, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const y = d.getFullYear();
  return `${day}/${m}/${y}`;
}

function getNowIsoLocal() {
  const now = new Date();
  const localIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  return localIso;
}

function updateDateHelperTexts() {
  const payHelper = document.getElementById('payDateHelperText');
  if (payHelper) {
    payHelper.textContent = 'Fecha y hora del pago (admite cualquier fecha válida entre 2020 y 2035 para pruebas).';
  }
  const dueHelper = document.getElementById('dueDateHelperText');
  if (dueHelper) {
    dueHelper.textContent = 'Fecha que figura en el recibo (si ya venció, aparecerá arrastrada con los días de atraso).';
  }
}

function validateAmountInput(input) {
  if (!input || input.value === '') {
    input.classList.remove('input-error');
    return;
  }
  const val = parseFloat(input.value);
  if (isNaN(val) || val < 0.10 || val > 1000000.00) {
    input.classList.add('input-error');
  } else {
    input.classList.remove('input-error');
  }
}

function checkAmountOnBlur(input) {
  if (!input || input.value === '') {
    input.classList.remove('input-error');
    return;
  }
  const val = parseFloat(input.value);
  if (isNaN(val) || val < 0.10) {
    input.classList.add('input-error');
    showToast('El importe mínimo permitido es S/ 0.10. Por favor corrige el valor.', 'error');
  } else if (val > 1000000.00) {
    input.classList.add('input-error');
    showToast('El importe no puede superar S/ 1,000,000.00. Se conservó lo que escribiste para que lo corrijas.', 'error');
  } else {
    input.classList.remove('input-error');
  }
}

function validateYearDigits(input, isDateTime = false) {
  if (!input || !input.value) return;
  const val = input.value;
  const parts = val.split('-');
  if (parts.length > 0 && parts[0].length > 4) {
    const year4 = parts[0].slice(0, 4);
    parts[0] = year4;
    input.value = parts.join('-');
  }
}

function enforceDateBounds(input, isDateTime = false) {
  if (!input || !input.value) {
    input.classList.remove('input-error');
    return;
  }
  const val = input.value;
  const dateOnly = isDateTime ? val.split('T')[0] : val;
  const parts = dateOnly.split('-');
  if (parts.length < 3) return;

  const year = parseInt(parts[0], 10);
  if (isNaN(year) || parts[0].length !== 4 || year < 2020 || year > 2035) {
    input.classList.add('input-error');
    showToast('Año no válido. Use un año de 4 dígitos entre 2020 y 2035.', 'error');
    return;
  }
  input.classList.remove('input-error');
}

function isValidAppDate(dateStr, isDateTime = false) {
  if (!dateStr || typeof dateStr !== 'string') return false;
  const dateOnly = isDateTime ? dateStr.split('T')[0] : dateStr;
  const match = dateOnly.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const [_, y, m, d] = match;
  const year = parseInt(y, 10);
  const month = parseInt(m, 10);
  const day = parseInt(d, 10);
  if (y.length !== 4 || year < 2020 || year > 2035) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  // Verificar fecha calendario real (rechaza 2026-02-30, 2026-04-31, etc.)
  const realDate = new Date(year, month - 1, day);
  if (
    realDate.getFullYear() !== year ||
    realDate.getMonth() !== month - 1 ||
    realDate.getDate() !== day
  ) {
    return false;
  }
  return true;
}

// ==========================================================================
// COLOR CODING CALCULATION (CRITICAL SPECIFICATION)
// Rojo: Vence al día siguiente o ya se encuentra vencido (diff <= 1)
// Naranja: Vence en una semana (1 < diff <= 7)
// Blanco: Faltan 15 días o más para el vencimiento (diff >= 15)
// Verde: Pagado con comprobante
// ==========================================================================
function calculateDueAlert(dueDateStr, isPaid) {
  if (isPaid) {
    return {
      cssClass: 'row-status-paid',
      postitClass: 'status-paid',
      badgeClass: 'status-pill-paid',
      label: 'PAGADO ✓',
      diffDays: null,
      urgency: 'paid'
    };
  }

  const [y, m, d] = dueDateStr.split('-').map(Number);
  const due = new Date(y, m - 1, d);
  due.setHours(0, 0, 0, 0);

  const today = state.todayDate;
  today.setHours(0, 0, 0, 0);

  const diffTime = due.getTime() - today.getTime();
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

  // 1. ROJO: Vence al día siguiente o ya se encuentra vencido
  if (diffDays <= 1) {
    let text = 'Vence mañana';
    let isExpired = false;
    let daysOverdue = 0;
    if (diffDays === 0) {
      text = '¡Vence HOY!';
    } else if (diffDays < 0) {
      isExpired = true;
      daysOverdue = Math.abs(diffDays);
      text = daysOverdue === 1 ? '¡VENCIDO (Ayer - 1 día)!' : `¡VENCIDO (Hace ${daysOverdue} días)!`;
    }

    return {
      cssClass: isExpired ? 'row-status-red row-status-expired' : 'row-status-red',
      postitClass: isExpired ? 'status-red status-expired' : 'status-red',
      badgeClass: isExpired ? 'status-pill-red status-pill-expired' : 'status-pill-red',
      label: text,
      diffDays: diffDays,
      daysOverdue: daysOverdue,
      urgency: 'red',
      isExpired: isExpired
    };
  }

  // 2. NARANJA: Próximos a vencer (2 a 14 días)
  if (diffDays > 1 && diffDays <= 14) {
    return {
      cssClass: 'row-status-orange',
      postitClass: 'status-orange',
      badgeClass: 'status-pill-orange',
      label: `Vence en ${diffDays} días`,
      diffDays: diffDays,
      urgency: 'orange'
    };
  }

  // 3. BLANCO / NEUTRO: Faltan 15 días o más (con tiempo suficiente)
  return {
    cssClass: 'row-status-white',
    postitClass: 'status-white',
    badgeClass: 'status-pill-white',
    label: `Faltan ${diffDays} días`,
    diffDays: diffDays,
    urgency: 'white'
  };
}

// ==========================================================================
// JERARQUÍA DE ORDENAMIENTO ESTRICTA:
// 1. Los vencidos (máxima urgencia - el que tiene más días atrasados va primero)
// 2. Los a punto de vencer (Hoy o Mañana)
// 3. Los próximos (2 a 14 días)
// 4. Los que todavía tienen tiempo (15+ días)
// 5. Administradas por el gerente no vencidas (quedan abajo de las pendientes)
// 6. Las que ya se quedaron pagadas (quedan hasta el fondo absoluto)
// ==========================================================================
function getDebtSortPriority(d) {
  // Rechazadas al fondo absoluto, pagadas justo encima
  if (d.status === 'Rechazado') return 7;
  if (d.status === 'Pagado') return d.payment?.reviewStatus === 'pending_review' ? 2 : 6;
  if (d.approvalStatus === 'pending_review') return 1;

  const alert = calculateDueAlert(d.dueDate, false);
  const diffDays = alert.diffDays;

  // MÁXIMA PRIORIDAD ABSOLUTA: Cuentas vencidas (diffDays < 0).
  // Aunque hayan sido asumidas por gerencia, una cuenta vencida es crítica y debe figurar arriba de todo.
  if (diffDays < 0) return 1;

  // Si no está vencida pero fue asumida por gerencia, queda al final de las pendientes ordinarias
  if (d.managerAssumed) return 5;

  if (diffDays <= 1) return 2; // Vence hoy o mañana
  if (diffDays <= 14) return 3; // Próximos
  return 4; // Con tiempo suficiente (15+ días)
}

// ==========================================================================
// FILTERING & RENDERING (ORDEN ESTRATÉGICO: ACTIVOS PRIMERO, PAGADOS/GERENCIA AL FONDO)
// ==========================================================================
function onFilterChange() {
  applyFiltersAndRender();
}

function formatShortMonthLabel(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '';
  const [y, m] = ym.split('-');
  const idx = parseInt(m, 10) - 1;
  return `${MONTH_NAMES[idx] || m} ${y}`;
}

function applyFiltersAndRender() {
  const search = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  const filter = document.getElementById('statusFilter')?.value || 'all';
  const todayStr = getTodayStr();

  // En el tablero principal NUNCA se muestran deudas ya pagadas (solo mes actual no pagadas + meses anteriores no pagadas)
  const activeDebts = state.debts.filter(d => d.status !== 'Pagado');

  // STRICT ORDERING:
  // 1. En revisión / Vencidos -> 2. A punto de vencer -> 3. Próximos -> 4. Con tiempo -> 5. Administradas por gerente -> 7. Rechazadas
  const sorted = [...activeDebts].sort((a, b) => {
    const pA = getDebtSortPriority(a);
    const pB = getDebtSortPriority(b);
    if (pA !== pB) return pA - pB;

    const timeA = new Date(a.dueDate).getTime();
    const timeB = new Date(b.dueDate).getTime();
    if (timeA !== timeB) return timeA - timeB;

    return a.id.localeCompare(b.id);
  });

  state.filteredDebts = sorted.filter(d => {
    const text = `${d.provider} ${d.concept} ${d.category} ${d.id} ${d.receiptCode || ''} ${d.locationName || ''} ${d.originMonth || ''}`.toLowerCase();
    if (search && !text.includes(search)) return false;

    if (filter === 'today') {
      if (d.dueDate !== todayStr || d.status !== 'Pendiente') return false;
    }
    if (filter === 'carried') {
      if (!d.isCarriedOver) return false;
    }
    if (filter === 'review') {
      const needsRev = d.approvalStatus === 'pending_review';
      if (!needsRev) return false;
    }
    if (filter === 'expired') {
      const alert = calculateDueAlert(d.dueDate, d.status === 'Rechazado');
      if (!alert.isExpired || d.status !== 'Pendiente') return false;
    }
    if (filter === 'pending' && d.status !== 'Pendiente') return false;
    if (filter === 'manager' && !d.managerAssumed) return false;
    if (filter === 'urgent') {
      const alert = calculateDueAlert(d.dueDate, d.status === 'Rechazado');
      if (alert.urgency !== 'red' || d.status !== 'Pendiente') return false;
    }

    return true;
  });

  renderPostits();
  renderDebtsTable();
  updateSummaryKPIs();
}

function clearAllFilters() {
  const s = document.getElementById('searchInput');
  if (s) s.value = '';
  const st = document.getElementById('statusFilter');
  if (st) st.value = 'all';
  applyFiltersAndRender();
  showToast('Filtros de búsqueda restablecidos.', 'info');
}

// ==========================================================================
// RENDER 1: POST-IT GRID VIEW (VISTA PRINCIPAL DE NOTAS ADHESIVAS)
// ==========================================================================
function renderPostits() {
  const grid = document.getElementById('postitGrid');
  const emptyState = document.getElementById('emptyState');
  if (!grid) return;

  grid.innerHTML = '';

  if (state.filteredDebts.length === 0) {
    if (emptyState) {
      emptyState.style.display = 'block';
      const titleEl = document.getElementById('emptyStateTitle');
      const subEl = document.getElementById('emptyStateSubtitle');
      const actionEl = document.getElementById('emptyStateAction');

      if (state.debts.length > 0) {
        if (titleEl) titleEl.textContent = 'No se encontraron resultados para los filtros seleccionados';
        if (subEl) subEl.textContent = 'Existen obligaciones pendientes en este periodo, pero ninguna coincide con tu búsqueda o filtros actuales.';
        if (actionEl) actionEl.style.display = 'block';
      } else {
        if (titleEl) titleEl.textContent = 'No hay deudas pendientes activas para este periodo';
        if (subEl) subEl.textContent = 'Las deudas ya pagadas se consultan exclusivamente en el botón "Reporte Mensual PDF" (y puedes enviar el PDF por correo).';
        if (actionEl) actionEl.style.display = 'none';
      }
    }
    return;
  }
  if (emptyState) emptyState.style.display = 'none';

  const isGerente = state.currentUser?.role === 'gerente';
  const todayStr = getTodayStr();

  state.filteredDebts.forEach(d => {
    const isPaid = d.status === 'Pagado';
    const isRejected = d.status === 'Rechazado' || d.approvalStatus === 'rejected';
    const isPendingReview = !isPaid && !isRejected && d.approvalStatus === 'pending_review';
    const isPaymentPendingReview = isPaid && d.payment?.reviewStatus === 'pending_review';
    const isDueToday = !isPaid && !isRejected && d.dueDate === todayStr;
    const isSupplier = (d.category || '').toLowerCase().includes('proveedor');
    const alert = isRejected
      ? { cssClass: 'row-status-red', postitClass: 'status-red', badgeClass: 'status-pill-red', label: 'RECHAZADO ✕', diffDays: null, urgency: 'rejected', isExpired: false }
      : calculateDueAlert(d.dueDate, isPaid);
    const priorityClass = d.priority === 'Alta' ? 'priority-alta' : (d.priority === 'Media' ? 'priority-media' : 'priority-baja');

    const card = document.createElement('div');
    card.className = `postit-card ${alert.postitClass}`;
    card.id = `postit-${d.id}`;
    card.style.cursor = 'pointer';
    card.title = 'Clic para ver expediente contable (Boleta y Comprobante)';
    card.onclick = (e) => {
      // Don't trigger dual viewer if clicking direct action buttons
      if (e.target.closest('button') || e.target.closest('a')) return;
      openDualDocumentViewer(d.id);
    };

    // Receipts tag (Boleta por pagar)
    const receiptCount = d.receipts ? d.receipts.length : 0;
    let receiptBtn = '';
    if (receiptCount > 0) {
      receiptBtn = `
        <button type="button" class="doc-btn has-doc" onclick="openDualDocumentViewer('${d.id}')" title="Ver boleta o recibo de cobro original">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          Boleta (${receiptCount})
        </button>
      `;
    }

    // Payment proof button (Comprobante de desembolso)
    let proofBtn = '';
    if (isPaid && d.payment?.proofFile) {
      proofBtn = `
        <button type="button" class="doc-btn has-proof" onclick="openDualDocumentViewer('${d.id}')" title="Ver comprobante de pago emitido">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
          Comprobante
        </button>
      `;
    }

    // Role-dependent Actions
    let actionBtnHtml = '';
    if (isRejected) {
      actionBtnHtml = `
        <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 6px; flex-wrap: wrap;">
          ${receiptBtn}
          <span class="badge-pill red" style="font-size: 0.74rem;">Rechazado por Gerencia</span>
        </div>
      `;
    } else if (isPaid) {
      if (isPaymentPendingReview && isGerente) {
        actionBtnHtml = `
          <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 6px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              ${proofBtn}
              <button type="button" class="btn btn-success btn-sm" onclick="handleReviewDecision('${d.id}', 'approve', 'payment')">✓ Validar Pago</button>
              <button type="button" class="btn btn-danger btn-sm" onclick="openRejectReviewModal('${d.id}', 'payment')">✕ Rechazar</button>
            </div>
          </div>
        `;
      } else {
        actionBtnHtml = `
          <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 6px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              ${receiptBtn}
              ${proofBtn}
            </div>
            <button type="button" class="btn btn-secondary btn-sm" onclick="openDualDocumentViewer('${d.id}')" title="Ver boleta de cobro y comprobante de pago simultáneamente">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              Ver Cobro y Pago
            </button>
            <div class="stamp-paid-badge">${isPaymentPendingReview ? 'EN REVISIÓN ⏳' : 'PAGADO ✓'}</div>
          </div>
        `;
      }
    } else if (isPendingReview) {
      if (isGerente) {
        actionBtnHtml = `
          <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 6px; flex-wrap: wrap;">
            ${receiptBtn}
            <div style="display: flex; align-items: center; gap: 6px;">
              <button type="button" class="btn btn-success btn-sm" onclick="handleReviewDecision('${d.id}', 'approve', 'debt')" title="Aprobar recibo para habilitar el pago">✓ Aprobar</button>
              <button type="button" class="btn btn-danger btn-sm" onclick="openRejectReviewModal('${d.id}', 'debt')" title="Rechazar recibo definitivamente">✕ Rechazar</button>
            </div>
          </div>
        `;
      } else {
        actionBtnHtml = `
          <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 6px; flex-wrap: wrap;">
            ${receiptBtn}
            <span class="badge-pill amber" style="font-size: 0.74rem;">⏳ En revisión por Gerencia</span>
          </div>
        `;
      }
    } else {
      if (!isGerente) {
        if (d.managerAssumed) {
          actionBtnHtml = `
            <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 6px; flex-wrap: wrap;">
              <div style="display: flex; align-items: center; gap: 6px;">
                ${receiptBtn}
                <button type="button" class="btn btn-secondary btn-sm" style="border-color: #6366f1; color: #6366f1; background: rgba(99, 102, 241, 0.1);" onclick="viewManagerAssumedInfo('${d.id}')" title="El gerente general se encargará directamente de este pago">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  Gestionado por el gerente
                </button>
              </div>
            </div>
          `;
        } else {
          actionBtnHtml = `
            <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 6px; flex-wrap: wrap;">
              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                ${receiptBtn}
                ${isSupplier ? `
                  <button type="button" class="btn btn-primary btn-sm" onclick="openPayModal('${d.id}', 'Directo')" title="Pagar proveedor directamente con Billetera Digital o Tarjeta">
                    💳 Pago Directo
                  </button>
                ` : ''}
                <button type="button" class="btn btn-success btn-sm" onclick="openPayModal('${d.id}')" title="Marcar como pagado adjuntando voucher o usando pago directo">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
                  Pagar
                </button>
              </div>
            </div>
          `;
        }
      } else {
        if (!d.managerAssumed) {
          actionBtnHtml = `
            <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 6px; flex-wrap: wrap;">
              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                ${receiptBtn}
                ${isSupplier ? `
                  <button type="button" class="btn btn-success btn-sm" onclick="openPayModal('${d.id}', 'Directo')" title="Pagar proveedor directo desde el sistema con billetera digital o tarjeta">
                    💳 Pago Directo
                  </button>
                ` : ''}
                <button type="button" class="btn btn-secondary btn-sm" style="border-color: #6366f1; color: #6366f1;" onclick="openManagerAssumeModal('${d.id}')" title="Excepción: El gerente asume realizar este pago">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  Asumir Pago
                </button>
              </div>
            </div>
          `;
        } else {
          actionBtnHtml = `
            <div style="display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 6px; flex-wrap: wrap;">
              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                ${receiptBtn}
                <button type="button" class="btn btn-secondary btn-sm" style="border-color: #6366f1; color: #6366f1; background: rgba(99, 102, 241, 0.1);" onclick="viewManagerAssumedInfo('${d.id}')" title="Ver detalles de la gestión de gerencia">
                  Gestionando
                </button>
              </div>
            </div>
          `;
        }
      }
    }

    // Cash indicator
    let cashInfoHtml = '';
    if (isPaid && d.payment?.method === 'Efectivo') {
      cashInfoHtml = `
        <span class="cash-badge" title="N° Recibo: ${d.payment.cashControl?.cashVoucherNumber}">
          Efectivo (${d.payment.cashControl?.cashVoucherNumber})
        </span>
      `;
    }

    // Special status banners on card (Review / Rejected / Manager Assumed)
    let managerBannerHtml = '';
    if (isPendingReview) {
      managerBannerHtml = `
        <div style="margin-bottom: 10px; padding: 7px 10px; border-radius: 6px; background: rgba(245, 158, 11, 0.16); border: 1px solid rgba(245, 158, 11, 0.45); color: #f59e0b; font-size: 0.74rem; font-weight: 700; line-height: 1.35;">
          ⏳ Pendiente de aprobación de Gerencia (titular poco legible en el recibo).
        </div>
      `;
    } else if (isRejected) {
      managerBannerHtml = `
        <div style="margin-bottom: 10px; padding: 7px 10px; border-radius: 6px; background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.45); color: #ef4444; font-size: 0.74rem; font-weight: 700; line-height: 1.35;">
          ✕ Rechazado por Gerencia: ${escapeHtml(d.approvalNote || 'Sin motivo')}
        </div>
      `;
    } else if (isPaymentPendingReview) {
      managerBannerHtml = `
        <div style="margin-bottom: 10px; padding: 7px 10px; border-radius: 6px; background: rgba(245, 158, 11, 0.16); border: 1px solid rgba(245, 158, 11, 0.45); color: #f59e0b; font-size: 0.74rem; font-weight: 700; line-height: 1.35;">
          ⏳ Comprobante de pago poco legible: espera validación de Gerencia.
        </div>
      `;
    } else if (!isPaid && d.lastRejectedPaymentNote) {
      managerBannerHtml = `
        <div style="margin-bottom: 10px; padding: 7px 10px; border-radius: 6px; background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.35); color: #ef4444; font-size: 0.73rem; font-weight: 600; line-height: 1.35;">
          ⚠️ ${escapeHtml(d.lastRejectedPaymentNote)}
        </div>
      `;
    } else if (d.managerAssumed && !isPaid) {
      managerBannerHtml = `
        <div class="manager-assumed-badge" style="margin-bottom: 10px; width: 100%; justify-content: center;">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          Asumido directamente por Gerencia General
        </div>
      `;
    }

    card.innerHTML = `
      <div class="postit-tape"></div>

      <div>
        <div class="postit-header">
          <span class="postit-urgency-tag">${alert.label}</span>
          <span class="priority-pill ${priorityClass}">Prioridad ${escapeHtml(d.priority)}</span>
        </div>

        <div class="postit-body">
          <h3 class="postit-provider">${escapeHtml(d.provider)}</h3>
          <p class="postit-concept">${escapeHtml(d.concept)}</p>

          <div class="postit-tags-row">
            <span class="category-tag">${escapeHtml(d.category || 'General')}</span>
            ${d.isCarriedOver ? `<span class="carried-over-badge" title="Deuda impaga arrastrada de un mes anterior">📅 Arrastrada de ${escapeHtml(formatShortMonthLabel(d.originMonth))}</span>` : ''}
            ${isDueToday ? `<span class="due-today-pulse-badge" title="Vence hoy — genera notificación en el dispositivo">🔔 VENCE HOY</span>` : ''}
            ${d.locationName ? `<span class="category-tag" style="color: #8b5cf6; border-color: rgba(139, 92, 246, 0.45);">📍 ${escapeHtml(d.locationName)}</span>` : ''}
            ${d.receiptCode ? `<span class="category-tag" style="color: #3b82f6; border-color: rgba(59, 130, 246, 0.45); font-weight: 700;">Recibo: ${escapeHtml(d.receiptCode)}</span>` : ''}
            ${alert.isExpired ? `<span class="category-tag" style="background: rgba(239, 68, 68, 0.22); color: #ef4444; border-color: #ef4444; font-weight: 800;">⚠️ ATRASADO: ${alert.daysOverdue} ${alert.daysOverdue === 1 ? 'DÍA' : 'DÍAS'}</span>` : ''}
            ${d.isRecurring ? `<span class="category-tag" style="color: #0891b2; border-color: rgba(6, 182, 212, 0.4);">&#8635; Recurrente (${escapeHtml(d.recurringCategory || 'Fijo')})</span>` : ''}
            ${cashInfoHtml}
          </div>

          ${managerBannerHtml}

          <div class="postit-amount-box">
            <span class="postit-amount-label">Monto a Liquidar</span>
            <span class="postit-amount-value">${d.currency || 'S/'} ${formatMoney(d.amount)}</span>
          </div>

          <div class="postit-date-row" style="${alert.isExpired ? 'color: #ef4444; font-weight: 700;' : ''}">
            <span>${alert.isExpired ? 'Venció el:' : 'Fecha de Vencimiento:'}</span>
            <span class="postit-date-val" style="${alert.isExpired ? 'color: #ef4444; font-weight: 800;' : ''}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              ${formatDate(d.dueDate)} ${alert.isExpired ? `(hace ${alert.daysOverdue} ${alert.daysOverdue === 1 ? 'día' : 'días'})` : ''}
            </span>
          </div>
        </div>
      </div>

      <div class="postit-footer">
        ${actionBtnHtml}
      </div>
    `;

    grid.appendChild(card);
  });
}

// ==========================================================================
// RENDER 2: TABLE VIEW (VISTA SECUNDARIA ALTERNATIVA)
// ==========================================================================
function renderDebtsTable() {
  const tbody = document.getElementById('debtsTableBody');
  if (!tbody) return;

  tbody.innerHTML = '';
  const isGerente = state.currentUser?.role === 'gerente';
  const todayStr = getTodayStr();

  state.filteredDebts.forEach(d => {
    const isPaid = d.status === 'Pagado';
    const isRejected = d.status === 'Rechazado' || d.approvalStatus === 'rejected';
    const isPendingReview = !isPaid && !isRejected && d.approvalStatus === 'pending_review';
    const isPaymentPendingReview = isPaid && d.payment?.reviewStatus === 'pending_review';
    const isDueToday = !isPaid && !isRejected && d.dueDate === todayStr;
    const isSupplier = (d.category || '').toLowerCase().includes('proveedor');
    const alert = isRejected
      ? { cssClass: 'row-status-red', badgeClass: 'status-pill-red', label: 'RECHAZADO ✕', isExpired: false }
      : calculateDueAlert(d.dueDate, isPaid);
    const priorityClass = d.priority === 'Alta' ? 'priority-alta' : (d.priority === 'Media' ? 'priority-media' : 'priority-baja');

    const tr = document.createElement('tr');
    tr.className = alert.cssClass;

    const receiptCount = d.receipts ? d.receipts.length : 0;
    const receiptsHtml = receiptCount > 0 ? `
      <button type="button" class="doc-btn has-doc" onclick="viewReceipts('${d.id}')">
        ${receiptCount} Recibo${receiptCount > 1 ? 's' : ''}
      </button>
    ` : `<span style="font-size: 0.74rem; color: var(--text-dim);">-</span>`;

    let paymentColHtml = '';
    if (isPaid && d.payment) {
      const isCash = d.payment.method === 'Efectivo';
      paymentColHtml = `
        <div style="display: flex; flex-direction: column; align-items: center; gap: 4px;">
          <button type="button" class="doc-btn has-proof" onclick="viewPaymentProof('${d.id}')">
            Comprobante
          </button>
          ${isCash ? `
            <span class="cash-badge">${d.payment.cashControl?.cashVoucherNumber || 'Recibo'}</span>
          ` : `
            <span style="font-size: 0.72rem; color: var(--text-muted);">Transf. ${d.payment.transactionRef ? d.payment.transactionRef.substring(0, 10) : ''}</span>
          `}
        </div>
      `;
    } else if (isRejected) {
      paymentColHtml = `<span class="badge-pill red">Rechazado</span>`;
    } else if (isPendingReview) {
      paymentColHtml = `<span class="badge-pill amber">⏳ En Revisión</span>`;
    } else if (alert.isExpired) {
      paymentColHtml = `<span style="font-size: 0.74rem; font-weight: 800; color: #ef4444; background: rgba(239, 68, 68, 0.12); padding: 4px 8px; border-radius: 4px; border: 1px solid rgba(239, 68, 68, 0.35);">⚠️ Vencido</span>`;
    } else {
      paymentColHtml = `<span style="font-size: 0.74rem; color: var(--text-dim);">Pendiente</span>`;
    }

    let actionColHtml = '';
    if (isRejected) {
      actionColHtml = `<span class="badge-pill red">Rechazado</span>`;
    } else if (isPaid) {
      if (isPaymentPendingReview && isGerente) {
        actionColHtml = `
          <div style="display:flex; gap:4px; justify-content:center;">
            <button type="button" class="btn btn-success btn-sm" onclick="handleReviewDecision('${d.id}', 'approve', 'payment')">✓</button>
            <button type="button" class="btn btn-danger btn-sm" onclick="openRejectReviewModal('${d.id}', 'payment')">✕</button>
          </div>
        `;
      } else {
        actionColHtml = `<span class="badge-pill ${isPaymentPendingReview ? 'amber' : 'green'}">${isPaymentPendingReview ? 'En Revisión' : 'Pagado'}</span>`;
      }
    } else if (isPendingReview) {
      if (isGerente) {
        actionColHtml = `
          <div style="display:flex; gap:4px; justify-content:center;">
            <button type="button" class="btn btn-success btn-sm" onclick="handleReviewDecision('${d.id}', 'approve', 'debt')">Aprobar</button>
            <button type="button" class="btn btn-danger btn-sm" onclick="openRejectReviewModal('${d.id}', 'debt')">✕</button>
          </div>
        `;
      } else {
        actionColHtml = `<span class="badge-pill amber">Revisión Gerencia</span>`;
      }
    } else if (!isGerente) {
      if (d.managerAssumed) {
        actionColHtml = `
          <button type="button" class="btn btn-secondary btn-sm" style="border-color: #6366f1; color: #6366f1; background: rgba(99, 102, 241, 0.1);" onclick="viewManagerAssumedInfo('${d.id}')" title="El gerente general se encargará de este pago">
            Gestionado por el gerente
          </button>
        `;
      } else {
        actionColHtml = `
          <div style="display:flex; gap:4px; justify-content:center; flex-wrap:wrap;">
            ${isSupplier ? `<button type="button" class="btn btn-primary btn-sm" onclick="openPayModal('${d.id}', 'Directo')">💳 Directo</button>` : ''}
            <button type="button" class="btn btn-success btn-sm" onclick="openPayModal('${d.id}')">Pagar</button>
          </div>
        `;
      }
    } else {
      if (!d.managerAssumed) {
        actionColHtml = `
          <div style="display:flex; gap:4px; justify-content:center; flex-wrap:wrap;">
            ${isSupplier ? `<button type="button" class="btn btn-success btn-sm" onclick="openPayModal('${d.id}', 'Directo')">💳 Directo</button>` : ''}
            <button type="button" class="btn btn-secondary btn-sm" style="border-color: #6366f1; color: #6366f1;" onclick="openManagerAssumeModal('${d.id}')">Asumir</button>
          </div>
        `;
      } else {
        actionColHtml = `
          <button type="button" class="btn btn-secondary btn-sm" style="border-color: #6366f1; color: #6366f1; background: rgba(99, 102, 241, 0.1);" onclick="viewManagerAssumedInfo('${d.id}')">Gestionando</button>
        `;
      }
    }

    const statusBadge = isRejected
      ? '<span class="badge-pill red">RECHAZADO</span>'
      : (isPaid
          ? (isPaymentPendingReview ? '<span class="badge-pill amber">EN REVISIÓN</span>' : '<span class="badge-pill green">PAGADO</span>')
          : (isPendingReview ? '<span class="badge-pill amber">EN REVISIÓN</span>' : '<span class="badge-pill amber">PENDIENTE</span>'));

    tr.innerHTML = `
      <td>
        <div class="date-cell">
          <span class="date-value">${formatDate(d.dueDate)}</span>
          <span class="${alert.badgeClass}">${alert.label}</span>
        </div>
      </td>
      <td>
        <div class="provider-cell">
          <span class="provider-name">${escapeHtml(d.provider)}</span>
          <div style="display: flex; gap: 4px; flex-wrap: wrap; align-items: center;">
            <span class="category-tag">${escapeHtml(d.category || 'General')}</span>
            ${d.isCarriedOver ? `<span class="carried-over-badge">📅 ${escapeHtml(formatShortMonthLabel(d.originMonth))}</span>` : ''}
            ${isDueToday ? `<span class="due-today-pulse-badge">🔔 HOY</span>` : ''}
            ${d.locationName ? `<span class="category-tag" style="color: #8b5cf6; border-color: rgba(139, 92, 246, 0.4);">📍 ${escapeHtml(d.locationName)}</span>` : ''}
            ${d.receiptCode ? `<span class="category-tag" style="color: #3b82f6; border-color: rgba(59, 130, 246, 0.4);">${escapeHtml(d.receiptCode)}</span>` : ''}
          </div>
        </div>
      </td>
      <td>
        <div style="font-weight: 600; color: var(--text-heading);">${escapeHtml(d.concept)}</div>
      </td>
      <td>
        <span class="priority-pill ${priorityClass}">${escapeHtml(d.priority)}</span>
      </td>
      <td style="text-align: right;">
        <span class="amount-cell ${isPaid ? 'paid' : ''}">${d.currency || 'S/'} ${formatMoney(d.amount)}</span>
      </td>
      <td style="text-align: center;">
        ${receiptsHtml}
      </td>
      <td style="text-align: center;">
        ${statusBadge}
      </td>
      <td style="text-align: center;">
        ${paymentColHtml}
      </td>
      <td style="text-align: center;">
        ${actionColHtml}
      </td>
    `;
    tbody.appendChild(tr);
  });
}

// ==========================================================================
// SUMMARY METRICS CALCULATION
// ==========================================================================
function updateSummaryKPIs() {
  const totalPaid = Number(state.monthStats?.totalPaid) || 0;
  const paidCount = Number(state.monthStats?.paidCount) || 0;
  const monthTotalCount = Number(state.monthStats?.totalCount) || 0;

  let totalPending = 0;
  let urgentCount = 0;
  let expiredCount = 0;
  let soonCount = 0;
  let pendingCount = 0;
  let carriedCount = 0;

  state.debts.forEach(d => {
    if (d.status === 'Rechazado' || d.status === 'Pagado') return;
    pendingCount++;
    if (d.isCarriedOver) carriedCount++;
    const amt = Number(d.amount) || 0;
    totalPending += amt;
    const alert = calculateDueAlert(d.dueDate, false);
    if (alert.urgency === 'red') {
      urgentCount++;
      if (alert.isExpired) expiredCount++;
    } else if (alert.urgency === 'orange') {
      soonCount++;
    }
  });

  const totalMonth = totalPaid + (Number(state.monthStats?.totalPending) || 0);
  const percentPaid = totalMonth > 0 ? Math.round((totalPaid / totalMonth) * 100) : 0;

  const kpiTotalPaid = document.getElementById('kpiTotalPaid');
  const kpiPaidPercent = document.getElementById('kpiPaidPercent');
  const kpiPaidCount = document.getElementById('kpiPaidCount');
  const kpiTotalPending = document.getElementById('kpiTotalPending');
  const kpiPendingCount = document.getElementById('kpiPendingCount');
  const kpiUrgentCount = document.getElementById('kpiUrgentCount');
  const kpiSoonCount = document.getElementById('kpiSoonCount');

  if (kpiTotalPaid) kpiTotalPaid.textContent = `S/ ${formatMoney(totalPaid)}`;
  if (kpiPaidPercent) kpiPaidPercent.textContent = `${percentPaid}% del mes (Ver Reporte PDF)`;
  if (kpiPaidCount) kpiPaidCount.textContent = `${paidCount} de ${monthTotalCount} en el mes`;
  if (kpiTotalPending) kpiTotalPending.textContent = `S/ ${formatMoney(totalPending)}`;
  if (kpiPendingCount) {
    kpiPendingCount.textContent = carriedCount > 0
      ? `${pendingCount} activas (${carriedCount} arrastradas)`
      : `${pendingCount} pendientes`;
  }
  if (kpiUrgentCount) kpiUrgentCount.textContent = urgentCount;

  const kpiUrgentBadge = document.querySelector('.summary-card.urgent .badge-pill');
  if (kpiUrgentBadge) {
    kpiUrgentBadge.textContent = expiredCount > 0 ? `${expiredCount} ya vencido${expiredCount !== 1 ? 's' : ''}` : 'Vence hoy o mañana';
  }

  if (kpiSoonCount) kpiSoonCount.textContent = `+${soonCount} próximos`;
}

// ==========================================================================
// ==========================================================================
// MODALS LOGIC (NEW DEBT, PAY DEBT, MANAGER ASSUME, DOC VIEWER, RECURRING)
// ==========================================================================
function saveNewDebtDraft() {
  try {
    const provider = document.getElementById('inpProvider')?.value || '';
    const receiptCode = document.getElementById('inpReceiptCode')?.value || '';
    const concept = document.getElementById('inpConcept')?.value || '';
    const amount = document.getElementById('inpAmount')?.value || '';
    const dueDate = document.getElementById('inpDueDate')?.value || '';
    const priority = document.getElementById('inpPriority')?.value || 'Media';
    const category = document.getElementById('inpCategory')?.value || 'Servicios Básicos';
    const isRecurring = document.getElementById('inpIsRecurring')?.checked || false;
    const recurringCategory = document.getElementById('inpRecurringCategory')?.value || '';

    // Only save if at least one field has content
    if (provider || receiptCode || concept || amount || (dueDate && dueDate !== getTodayStr())) {
      const draft = { provider, receiptCode, concept, amount, dueDate, priority, category, isRecurring, recurringCategory };
      sessionStorage.setItem('paycontrol_new_debt_draft', JSON.stringify(draft));
    }
  } catch (e) {
    // Ignore storage issues
  }
}

function getDefaultDueDateForCurrentMonth() {
  const todayStr = getTodayStr();
  const todayMonth = todayStr.slice(0, 7);
  if (state.currentMonth === todayMonth) return todayStr;
  return `${state.currentMonth}-15`;
}

function restoreNewDebtDraft() {
  try {
    const saved = sessionStorage.getItem('paycontrol_new_debt_draft');
    if (!saved) {
      const inpDueDate = document.getElementById('inpDueDate');
      if (inpDueDate && !inpDueDate.value) {
        inpDueDate.value = getDefaultDueDateForCurrentMonth();
      }
      const banner = document.getElementById('draftRestoredAlert');
      if (banner) banner.style.display = 'none';
      return;
    }

    const draft = JSON.parse(saved);
    if (draft.provider) document.getElementById('inpProvider').value = draft.provider;
    if (draft.receiptCode) {
      document.getElementById('inpReceiptCode').value = draft.receiptCode;
      validateReceiptCodeRealtime(draft.receiptCode);
    }
    if (draft.concept) document.getElementById('inpConcept').value = draft.concept;
    if (draft.amount) document.getElementById('inpAmount').value = draft.amount;
    if (draft.dueDate) document.getElementById('inpDueDate').value = draft.dueDate;
    if (draft.priority) document.getElementById('inpPriority').value = draft.priority;
    if (draft.category) document.getElementById('inpCategory').value = draft.category;
    if (draft.isRecurring) {
      document.getElementById('inpIsRecurring').checked = true;
      toggleRecurringOptions(true);
      if (draft.recurringCategory) document.getElementById('inpRecurringCategory').value = draft.recurringCategory;
    }

    const banner = document.getElementById('draftRestoredAlert');
    if (banner) banner.style.display = 'flex';
  } catch (e) {
    console.error('Error restoring draft', e);
  }
}

function discardNewDebtDraft() {
  try {
    sessionStorage.removeItem('paycontrol_new_debt_draft');
  } catch (e) {}
  document.getElementById('formNewDebt').reset();
  const banner = document.getElementById('draftRestoredAlert');
  if (banner) banner.style.display = 'none';
  const fbCode = document.getElementById('feedbackReceiptCode');
  if (fbCode) { fbCode.style.display = 'none'; fbCode.innerHTML = ''; }
  state.receiptCodeValid = false;
  const inpDueDate = document.getElementById('inpDueDate');
  if (inpDueDate) {
    inpDueDate.value = getDefaultDueDateForCurrentMonth();
  }
  document.querySelectorAll('#formNewDebt .input-error').forEach(el => el.classList.remove('input-error'));
  updateNewDebtSubmitState();
  showToast('Borrador descartado.', 'info');
}

function openNewDebtModal() {
  if (state.currentUser?.role !== 'asistente') {
    showToast('Solo el asistente contable puede crear tareas de pago.', 'error');
    return;
  }

  updateDateHelperTexts();

  const inpDueDate = document.getElementById('inpDueDate');
  if (inpDueDate) {
    inpDueDate.min = '2020-01-01';
    inpDueDate.max = MAX_CREATION_DATE;
  }

  state.selectedReceiptFile = null;
  state.skipReceiptMode = false;
  state.receiptCodeValid = false;
  document.getElementById('receiptPreviewContainer').innerHTML = '';
  document.getElementById('fileReceipt').value = '';
  const auditBox = document.getElementById('receiptAuditBox');
  if (auditBox) { auditBox.style.display = 'none'; auditBox.innerHTML = ''; }
  const fbCode = document.getElementById('feedbackReceiptCode');
  if (fbCode) { fbCode.style.display = 'none'; fbCode.innerHTML = ''; }
  const dropzoneReceipt = document.getElementById('dropzoneReceipt');
  if (dropzoneReceipt) {
    dropzoneReceipt.style.display = '';
    dropzoneReceipt.classList.add('required-missing');
  }
  const skipRecBanner = document.getElementById('skipReceiptBanner');
  if (skipRecBanner) skipRecBanner.style.display = 'none';
  const btnSkipRec = document.getElementById('btnToggleSkipReceipt');
  if (btnSkipRec) btnSkipRec.style.display = 'inline-flex';
  const reqRecStar = document.getElementById('reqReceiptStar');
  if (reqRecStar) reqRecStar.style.display = '';
  const errReceipt = document.getElementById('errReceiptRequired');
  if (errReceipt) errReceipt.style.display = 'none';

  document.getElementById('formNewDebt').reset();
  document.getElementById('groupRecurringCategory').style.display = 'none';
  onNewDebtCategoryChange(document.getElementById('inpCategory')?.value || '');
  document.querySelectorAll('#formNewDebt .input-error').forEach(el => el.classList.remove('input-error'));

  // Restore draft if user was previously editing (D03)
  populateLocationSelects();
  restoreNewDebtDraft();
  onNewDebtCategoryChange(document.getElementById('inpCategory')?.value || '');
  updateNewDebtSubmitState();

  openModal('modalNewDebt');
}

function onNewDebtCategoryChange(cat) {
  const grp = document.getElementById('providerBankGroup');
  if (grp) grp.style.display = (cat === 'Proveedores') ? 'block' : 'none';
}

function onEditDebtCategoryChange(cat) {
  const grp = document.getElementById('editProviderBankGroup');
  if (grp) grp.style.display = (cat === 'Proveedores') ? 'block' : 'none';
}

function toggleRecurringOptions(isRecurring) {
  const grp = document.getElementById('groupRecurringCategory');
  if (grp) grp.style.display = isRecurring ? 'block' : 'none';
}

// ==========================================================================
// SEGURIDAD CRIPTOGRÁFICA Y AUDITORÍA DE DOCUMENTOS (CLIENTE)
// ==========================================================================
async function computeFileSha256(file) {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  } catch (err) {
    console.warn('Crypto subtle error:', err);
    return null;
  }
}

const MAX_CLIENT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_CLIENT_FILE_EXTS = ['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp'];
const ALLOWED_CLIENT_FILE_MIMES = ['application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp'];

function validateClientFile(file) {
  if (!file) return { valid: false, message: 'No se seleccionó ningún archivo.' };
  if (file.size === 0) return { valid: false, message: 'El archivo seleccionado está vacío.' };
  if (file.size > MAX_CLIENT_FILE_BYTES) {
    return { valid: false, message: 'El archivo supera el límite máximo de 10 MB.' };
  }
  const lowerName = (file.name || '').toLowerCase();
  const hasValidExt = ALLOWED_CLIENT_FILE_EXTS.some(ext => lowerName.endsWith(ext));
  const hasValidMime = !file.type || ALLOWED_CLIENT_FILE_MIMES.includes(file.type.toLowerCase());
  if (!hasValidExt || !hasValidMime) {
    return { valid: false, message: 'Formato no permitido. Solo se aceptan archivos PDF o imágenes (PNG, JPG, WEBP, GIF).' };
  }
  return { valid: true };
}

function validateCodeFormatClient(rawCode, minLen, maxLen, label) {
  const clean = (rawCode || '').trim();
  if (!clean) return { valid: false, message: `${label} es obligatorio.` };
  if (clean.length < minLen || clean.length > maxLen) {
    return { valid: false, message: `${label} debe tener entre ${minLen} y ${maxLen} caracteres.` };
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9\-\/._\s]*$/.test(clean) || !/[A-Za-z0-9]/.test(clean)) {
    return { valid: false, message: `${label} solo puede usar letras, números y separadores (-, /, ., _).` };
  }
  return { valid: true, value: clean };
}

async function checkReferenceWithServer(reference, excludeDebtId = null) {
  try {
    const res = await fetch('/api/check-reference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference, excludeDebtId })
    });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    console.warn('Reference check API call failed:', err);
  }
  return null;
}

function toggleSkipReceiptMode(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !state.skipReceiptMode;
  state.skipReceiptMode = next;
  const dropzone = document.getElementById('dropzoneReceipt');
  const banner = document.getElementById('skipReceiptBanner');
  const btn = document.getElementById('btnToggleSkipReceipt');
  const star = document.getElementById('reqReceiptStar');
  const errEl = document.getElementById('errReceiptRequired');

  if (next) {
    state.selectedReceiptFile = null;
    const fInput = document.getElementById('fileReceipt');
    if (fInput) fInput.value = '';
    const prev = document.getElementById('receiptPreviewContainer');
    if (prev) prev.innerHTML = '';
    const auditBox = document.getElementById('receiptAuditBox');
    if (auditBox) { auditBox.style.display = 'none'; auditBox.innerHTML = ''; }
    if (dropzone) dropzone.style.display = 'none';
    if (banner) banner.style.display = 'flex';
    if (btn) btn.style.display = 'none';
    if (star) star.style.display = 'none';
    if (errEl) errEl.style.display = 'none';

    // Si aún no escribió código de recibo, autogenerar uno único para agilizar
    const codeInp = document.getElementById('inpReceiptCode');
    if (codeInp && !codeInp.value.trim()) {
      const quickCode = `RAP-${Date.now().toString().slice(-6)}`;
      codeInp.value = quickCode;
      codeInp.classList.remove('input-error');
      validateReceiptCodeRealtime(quickCode);
    }
    showToast('Modo Rápido activo: puedes guardar la deuda sin subir boleta.', 'info');
  } else {
    if (dropzone) {
      dropzone.style.display = '';
      if (!state.selectedReceiptFile) dropzone.classList.add('required-missing');
    }
    if (banner) banner.style.display = 'none';
    if (btn) btn.style.display = 'inline-flex';
    if (star) star.style.display = '';
  }
  updateNewDebtSubmitState();
}

function toggleSkipProofMode(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !state.skipProofMode;
  state.skipProofMode = next;
  const dropzone = document.getElementById('dropzonePaymentProof');
  const banner = document.getElementById('skipProofBanner');
  const btn = document.getElementById('btnToggleSkipProof');
  const star = document.getElementById('reqProofStar');

  if (next) {
    state.selectedPaymentProofFile = null;
    const fInput = document.getElementById('filePaymentProof');
    if (fInput) fInput.value = '';
    const prev = document.getElementById('paymentProofPreviewContainer');
    if (prev) prev.innerHTML = '';
    const auditBox = document.getElementById('proofAuditBox');
    if (auditBox) { auditBox.style.display = 'none'; auditBox.innerHTML = ''; }
    if (dropzone) dropzone.style.display = 'none';
    if (banner) banner.style.display = 'flex';
    if (btn) btn.style.display = 'none';
    if (star) star.style.display = 'none';

    // Autocompletar N° de operación / recibo si está vacío para poder pagar en 1 clic
    if (state.activePaymentMethod === 'Efectivo') {
      const cashInp = document.getElementById('inpCashVoucher');
      if (cashInp && !cashInp.value.trim()) {
        cashInp.value = `RAP-EF-${Date.now().toString().slice(-6)}`;
        cashInp.classList.remove('input-error');
      }
    } else if (state.activePaymentMethod === 'Transferencia') {
      const refInp = document.getElementById('inpTransferRef');
      if (refInp && !refInp.value.trim()) {
        refInp.value = `RAP-OP-${Date.now().toString().slice(-6)}`;
        refInp.classList.remove('input-error');
      }
    }
    state.paymentRefValid = true;
    showToast('Pago Rápido activo: puedes confirmar el pago sin subir comprobante.', 'info');
  } else {
    if (dropzone) {
      dropzone.style.display = '';
      if (!state.selectedPaymentProofFile) dropzone.classList.add('required-missing');
    }
    if (banner) banner.style.display = 'none';
    if (btn) btn.style.display = 'inline-flex';
    if (star) star.style.display = '';
  }
  updatePaySubmitButtonState();
}

function updateNewDebtSubmitState() {
  const submitBtn = document.getElementById('btnSubmitNewDebt');
  if (!submitBtn) return;
  const fileBlocked = !state.skipReceiptMode && !!state.selectedReceiptFile?.isBlocked;
  const codeInput = document.getElementById('inpReceiptCode');
  const hasCodeError = !!(codeInput && codeInput.classList.contains('input-error'));
  submitBtn.disabled = fileBlocked || hasCodeError;
}

function updatePaySubmitButtonState() {
  const submitBtn = document.getElementById('btnSubmitPayment');
  if (!submitBtn) return;
  if (state.activePaymentMethod === 'Directo') {
    const activeMethods = (state.config?.paymentMethods || []).filter(p => p.active !== false);
    const selectedPm = activeMethods.find(p => p.id === state.selectedDirectMethodId) || activeMethods[0];
    const payAmt = parseFloat(document.getElementById('inpPayAmount')?.value || '0') || 0;
    const mpReady = !!state.config?.mpSettings?.configured;
    const hasEnoughBalance = mpReady || (selectedPm && (typeof selectedPm.balance !== 'number' || selectedPm.balance >= payAmt));
    submitBtn.disabled = !(mpReady || (selectedPm && hasEnoughBalance));
    if (mpReady) {
      submitBtn.style.background = '#009ee3';
      submitBtn.style.borderColor = '#009ee3';
      submitBtn.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
        💙 Pagar Directo vía Mercado Pago
      `;
    } else {
      submitBtn.style.background = '';
      submitBtn.style.borderColor = '';
      submitBtn.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
        Pagar Directo y Emitir Voucher PDF
      `;
    }
    return;
  }
  submitBtn.style.background = '';
  submitBtn.style.borderColor = '';
  const hasValidProof = !!state.skipProofMode || !!(state.selectedPaymentProofFile && !state.selectedPaymentProofFile.isBlocked);
  submitBtn.disabled = !(hasValidProof && (state.paymentRefValid || state.skipProofMode));
  submitBtn.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
    ${state.skipProofMode ? '⚡ Confirmar Pago Rápido' : 'Confirmar y Marcar como Pagado'}
  `;
}

let receiptCodeCheckTimer = null;
let receiptCodeCheckSeq = 0;

function validateReceiptCodeRealtime(val) {
  const feedbackEl = document.getElementById('feedbackReceiptCode');
  const inputEl = document.getElementById('inpReceiptCode');
  if (!feedbackEl || !inputEl) return;

  const clean = (val || '').trim();
  if (receiptCodeCheckTimer) clearTimeout(receiptCodeCheckTimer);

  if (!clean) {
    state.receiptCodeValid = false;
    inputEl.classList.add('input-error');
    feedbackEl.className = 'ref-validation-feedback error';
    feedbackEl.style.display = 'block';
    feedbackEl.innerHTML = '⚠️ <strong>Campo obligatorio:</strong> Ingresa el código del recibo o factura para poder guardar.';
    updateNewDebtSubmitState();
    return;
  }

  const fmt = validateCodeFormatClient(clean, 3, 40, 'El código de recibo');
  if (!fmt.valid) {
    state.receiptCodeValid = false;
    inputEl.classList.add('input-error');
    feedbackEl.className = 'ref-validation-feedback error';
    feedbackEl.style.display = 'block';
    feedbackEl.innerHTML = `⚠️ <strong>Formato inválido:</strong> ${escapeHtml(fmt.message)}`;
    updateNewDebtSubmitState();
    return;
  }

  const seq = ++receiptCodeCheckSeq;
  receiptCodeCheckTimer = setTimeout(async () => {
    const result = await checkReferenceWithServer(clean, null);
    if (seq !== receiptCodeCheckSeq) return;
    if (result && result.isDuplicate && result.duplicateInfo) {
      const dup = result.duplicateInfo;
      state.receiptCodeValid = false;
      inputEl.classList.add('input-error');
      feedbackEl.className = 'ref-validation-feedback error';
      feedbackEl.style.display = 'block';
      feedbackEl.innerHTML = `
        ⛔ <strong>Código de recibo duplicado:</strong> Ya fue registrado (${escapeHtml(dup.source || 'registro existente')}) en <strong>${escapeHtml(dup.debtId)}</strong> (${escapeHtml(dup.provider)}). No se puede reutilizar el mismo código.
      `;
    } else {
      state.receiptCodeValid = true;
      inputEl.classList.remove('input-error');
      feedbackEl.className = 'ref-validation-feedback valid';
      feedbackEl.style.display = 'block';
      feedbackEl.innerHTML = '✓ <strong>Código de recibo único:</strong> Disponible en todos los periodos.';
    }
    updateNewDebtSubmitState();
  }, 200);
}

let editReceiptCodeTimer = null;
let editReceiptCodeSeq = 0;

function validateEditReceiptCodeRealtime(val) {
  const feedbackEl = document.getElementById('feedbackEditReceiptCode');
  const inputEl = document.getElementById('inpEditReceiptCode');
  const debtId = document.getElementById('editDebtId')?.value || null;
  const saveBtn = document.getElementById('btnSaveEditDebt');
  if (!feedbackEl || !inputEl) return;

  const clean = (val || '').trim();
  if (editReceiptCodeTimer) clearTimeout(editReceiptCodeTimer);

  const fmt = validateCodeFormatClient(clean, 3, 40, 'El código de recibo');
  if (!fmt.valid) {
    state.editReceiptCodeValid = false;
    inputEl.classList.add('input-error');
    feedbackEl.className = 'ref-validation-feedback error';
    feedbackEl.style.display = 'block';
    feedbackEl.innerHTML = `⚠️ ${escapeHtml(fmt.message)}`;
    if (saveBtn) saveBtn.disabled = true;
    return;
  }

  const seq = ++editReceiptCodeSeq;
  editReceiptCodeTimer = setTimeout(async () => {
    const result = await checkReferenceWithServer(clean, debtId);
    if (seq !== editReceiptCodeSeq) return;
    if (result && result.isDuplicate && result.duplicateInfo) {
      const dup = result.duplicateInfo;
      state.editReceiptCodeValid = false;
      inputEl.classList.add('input-error');
      feedbackEl.className = 'ref-validation-feedback error';
      feedbackEl.style.display = 'block';
      feedbackEl.innerHTML = `⛔ <strong>Código duplicado:</strong> Ya existe en ${escapeHtml(dup.debtId)} (${escapeHtml(dup.provider)}).`;
      if (saveBtn) saveBtn.disabled = true;
    } else {
      state.editReceiptCodeValid = true;
      inputEl.classList.remove('input-error');
      feedbackEl.className = 'ref-validation-feedback valid';
      feedbackEl.style.display = 'block';
      feedbackEl.innerHTML = '✓ <strong>Código disponible.</strong>';
      if (saveBtn) saveBtn.disabled = false;
    }
  }, 200);
}

let payRefCheckTimer = null;
let payRefCheckSeq = 0;

function validateReferenceRealtime(val, method) {
  const isCash = method === 'Efectivo';
  const feedbackEl = document.getElementById(isCash ? 'feedbackCashVoucher' : 'feedbackTransferRef');
  const inputEl = document.getElementById(isCash ? 'inpCashVoucher' : 'inpTransferRef');
  const currentDebtId = document.getElementById('payDebtId')?.value || null;

  if (!feedbackEl || !inputEl) return;
  if (payRefCheckTimer) clearTimeout(payRefCheckTimer);

  const clean = (val || '').trim();
  const maxLen = isCash ? 30 : 50;
  const label = isCash ? 'El código de recibo en efectivo' : 'El código de operación bancaria';

  if (!clean) {
    state.paymentRefValid = false;
    inputEl.classList.add('input-error');
    feedbackEl.className = 'ref-validation-feedback error';
    feedbackEl.style.display = 'block';
    feedbackEl.innerHTML = `⚠️ <strong>Obligatorio:</strong> Debes ingresar ${label.toLowerCase()} para poder guardar el pago.`;
    updatePaySubmitButtonState();
    return;
  }

  const fmt = validateCodeFormatClient(clean, 3, maxLen, label);
  if (!fmt.valid) {
    state.paymentRefValid = false;
    inputEl.classList.add('input-error');
    feedbackEl.className = 'ref-validation-feedback error';
    feedbackEl.style.display = 'block';
    feedbackEl.innerHTML = `⚠️ <strong>Formato inválido:</strong> ${escapeHtml(fmt.message)}`;
    updatePaySubmitButtonState();
    return;
  }

  state.paymentRefValid = false;
  updatePaySubmitButtonState();

  const seq = ++payRefCheckSeq;
  payRefCheckTimer = setTimeout(async () => {
    const result = await checkReferenceWithServer(clean, currentDebtId);
    if (seq !== payRefCheckSeq) return;

    if (result && result.isDuplicate && result.duplicateInfo) {
      const dup = result.duplicateInfo;
      state.paymentRefValid = false;
      inputEl.classList.add('input-error');
      feedbackEl.className = 'ref-validation-feedback error';
      feedbackEl.style.display = 'block';
      feedbackEl.innerHTML = `
        ⛔ <strong>Código Duplicado:</strong> Ya fue registrado (${escapeHtml(dup.source || 'pago previo')}) en la deuda <strong>${escapeHtml(dup.debtId)}</strong> (${escapeHtml(dup.provider)} por ${dup.currency} ${formatMoney(dup.amount)}). No se permiten códigos repetidos.
      `;
    } else {
      state.paymentRefValid = true;
      inputEl.classList.remove('input-error');
      feedbackEl.className = 'ref-validation-feedback valid';
      feedbackEl.style.display = 'block';
      feedbackEl.innerHTML = `
        ✓ <strong>Código único verificado:</strong> Disponible en todos los meses del sistema.
      `;
    }
    updatePaySubmitButtonState();
  }, 200);
}

// ==========================================================================
// INTELIGENCIA DOCUMENTARIA CLIENTE: HUELLA VISUAL (COMPLETA + RECORTADA),
// ESCANEO QR (jsQR), EXTRACCIÓN PDF (PDF.js) Y OCR ESPAÑOL (Tesseract.js)
// ==========================================================================
function canvasTo32x32Signature(sourceCanvas, sx = 0, sy = 0, sw = sourceCanvas.width, sh = sourceCanvas.height) {
  const W = 32;
  const H = 32;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, W, H);

  const rgba = ctx.getImageData(0, 0, W, H).data;
  const gray = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    gray[p] = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
  }
  let bin = '';
  for (let i = 0; i < gray.length; i++) bin += String.fromCharCode(gray[i]);
  return {
    signature: btoa(bin),
    aspectRatio: sh > 0 ? Number((sw / sh).toFixed(4)) : null
  };
}

// Auto-recorta bordes uniformes (blancos, negros o grises sólidos de capturas de pantalla)
function computeTrimmedBounds(sourceCanvas) {
  const maxDim = 256;
  const scale = Math.min(1, maxDim / Math.max(sourceCanvas.width, sourceCanvas.height, 1));
  const tw = Math.max(16, Math.round(sourceCanvas.width * scale));
  const th = Math.max(16, Math.round(sourceCanvas.height * scale));
  const tmp = document.createElement('canvas');
  tmp.width = tw;
  tmp.height = th;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, tw, th);
  ctx.drawImage(sourceCanvas, 0, 0, tw, th);
  const data = ctx.getImageData(0, 0, tw, th).data;

  // Color de esquina superior izquierda como referencia de borde
  const bgR = data[0], bgG = data[1], bgB = data[2];
  const isBg = (x, y) => {
    const idx = (y * tw + x) * 4;
    return Math.abs(data[idx] - bgR) <= 18 && Math.abs(data[idx + 1] - bgG) <= 18 && Math.abs(data[idx + 2] - bgB) <= 18;
  };

  let top = 0, bottom = th - 1, left = 0, right = tw - 1;
  const rowIsBg = (y) => {
    let diff = 0;
    for (let x = 0; x < tw; x++) if (!isBg(x, y)) diff++;
    return diff / tw < 0.02;
  };
  const colIsBg = (x) => {
    let diff = 0;
    for (let y = top; y <= bottom; y++) if (!isBg(x, y)) diff++;
    return diff / Math.max(1, bottom - top + 1) < 0.02;
  };

  while (top < bottom - 8 && rowIsBg(top)) top++;
  while (bottom > top + 8 && rowIsBg(bottom)) bottom--;
  while (left < right - 8 && colIsBg(left)) left++;
  while (right > left + 8 && colIsBg(right)) right--;

  const cw = right - left + 1;
  const ch = bottom - top + 1;
  // Solo devolver recorte si recortó al menos 4% de algún borde y queda > 30% del área
  if (cw / tw > 0.96 && ch / th > 0.96) return null;
  if ((cw * ch) / (tw * th) < 0.25) return null;

  return {
    sx: Math.round(left / scale),
    sy: Math.round(top / scale),
    sw: Math.max(8, Math.round(cw / scale)),
    sh: Math.max(8, Math.round(ch / scale))
  };
}

function extractCanvasIntelligence(sourceCanvas) {
  const full = canvasTo32x32Signature(sourceCanvas);
  const trimmedBounds = computeTrimmedBounds(sourceCanvas);
  const trimmed = trimmedBounds
    ? canvasTo32x32Signature(sourceCanvas, trimmedBounds.sx, trimmedBounds.sy, trimmedBounds.sw, trimmedBounds.sh)
    : null;

  let qrData = null;
  try {
    if (typeof window.jsQR === 'function') {
      const qMax = 900;
      const qScale = Math.min(1, qMax / Math.max(sourceCanvas.width, sourceCanvas.height, 1));
      const qw = Math.max(1, Math.round(sourceCanvas.width * qScale));
      const qh = Math.max(1, Math.round(sourceCanvas.height * qScale));
      const qCanvas = document.createElement('canvas');
      qCanvas.width = qw;
      qCanvas.height = qh;
      const qCtx = qCanvas.getContext('2d', { willReadFrequently: true });
      qCtx.fillStyle = '#FFFFFF';
      qCtx.fillRect(0, 0, qw, qh);
      qCtx.drawImage(sourceCanvas, 0, 0, qw, qh);
      const imgData = qCtx.getImageData(0, 0, qw, qh);
      const code = window.jsQR(imgData.data, qw, qh);
      if (code && code.data) qrData = code.data;
    }
  } catch (err) {
    console.warn('QR scan warning:', err);
  }

  return {
    visualSignature: full.signature,
    aspectRatio: full.aspectRatio,
    trimmedVisualSignature: trimmed?.signature || null,
    trimmedAspectRatio: trimmed?.aspectRatio || null,
    qrData
  };
}

async function runClientOcr(source, onStatus) {
  if (typeof window.Tesseract === 'undefined') return '';
  try {
    if (onStatus) onStatus('Leyendo texto del comprobante con OCR (español)...');
    const ocrPromise = window.Tesseract.recognize(source, 'spa', {
      logger: (m) => {
        if (onStatus && m && m.status === 'recognizing text' && typeof m.progress === 'number') {
          onStatus(`Leyendo texto del comprobante con OCR (${Math.round(m.progress * 100)}%)...`);
        }
      }
    }).then(res => (res?.data?.text || '').replace(/\s+/g, ' ').trim());

    const timeoutPromise = new Promise(resolve => setTimeout(() => resolve(''), 18000));
    return await Promise.race([ocrPromise, timeoutPromise]);
  } catch (err) {
    console.warn('OCR fallback warning:', err);
    return '';
  }
}

async function analyzeUploadedDocument(file, onStatus) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  const isImg = (file.type && file.type.startsWith('image/')) || /\.(png|jpe?g|gif|webp)$/i.test(file.name || '');

  if (isImg) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = async () => {
        try {
          const canvas = document.createElement('canvas');
          const maxDim = 1400;
          const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          const intel = extractCanvasIntelligence(canvas);
          URL.revokeObjectURL(url);

          const ocrText = await runClientOcr(canvas, onStatus);
          resolve({
            ...intel,
            extractedText: ocrText
          });
        } catch (err) {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  }

  if (isPdf && typeof window.pdfjsLib !== 'undefined') {
    try {
      if (onStatus) onStatus('Analizando texto y renderizado del PDF...');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

      const arrayBuffer = await file.arrayBuffer();
      const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;

      let fullText = '';
      const maxPages = Math.min(pdf.numPages, 3);
      for (let p = 1; p <= maxPages; p++) {
        const page = await pdf.getPage(p);
        const textContent = await page.getTextContent();
        const pageStr = textContent.items.map(it => it.str).join(' ');
        fullText += ' ' + pageStr;
      }
      fullText = fullText.replace(/\s+/g, ' ').trim();

      // Renderizar página 1 para huella visual (cruce PDF <-> Captura PNG/JPG) y escaneo QR
      const page1 = await pdf.getPage(1);
      const viewport = page1.getViewport({ scale: 1.5 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page1.render({ canvasContext: ctx, viewport }).promise;

      const intel = extractCanvasIntelligence(canvas);

      // Si es PDF escaneado sin capa de texto, aplicar OCR a la página 1
      if (fullText.length < 20) {
        const ocrText = await runClientOcr(canvas, onStatus);
        if (ocrText) fullText = ocrText;
      }

      return {
        ...intel,
        extractedText: fullText
      };
    } catch (err) {
      console.warn('PDF.js analysis fallback:', err);
      return null;
    }
  }

  return null;
}

async function inspectDocumentWithServer(file, fileDataUrl, expectedProvider, expectedAmount, excludeDebtId, intelData = null) {
  try {
    const res = await fetch('/api/inspect-document', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: file.name,
        fileType: file.type,
        fileData: fileDataUrl,
        visualSignature: intelData?.visualSignature || null,
        aspectRatio: intelData?.aspectRatio || null,
        trimmedVisualSignature: intelData?.trimmedVisualSignature || null,
        trimmedAspectRatio: intelData?.trimmedAspectRatio || null,
        extractedText: intelData?.extractedText || '',
        qrData: intelData?.qrData || null,
        expectedProvider,
        expectedAmount,
        excludeDebtId
      })
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json) return json;
    if (json && json.invalidFile) return json;
  } catch (err) {
    console.warn('Inspect API call failed:', err);
  }
  return null;
}

function renderAuditInspectionResult(auditBox, insp, fileHash, targetFileObj, isPaymentContext = false) {
  if (!auditBox) return;
  const ownerName = insp?.companyInfo?.name || state.config?.ownerName || 'Titular Autorizado';
  const ownerDoc = insp?.companyInfo?.ruc || state.config?.ownerDocument || '';
  const ownerLabel = ownerDoc ? `${ownerName} (${ownerDoc})` : ownerName;

  if (insp && insp.invalidFile) {
    targetFileObj.isBlocked = true;
    auditBox.innerHTML = `
      <div class="duplicate-alert-card">
        <div class="alert-header">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          <strong>ARCHIVO INVÁLIDO (BLOQUEADO)</strong>
        </div>
        <p>${escapeHtml(insp.message || 'El archivo no tiene un formato PDF o imagen válido.')}</p>
      </div>
    `;
    showToast(insp.message || 'Archivo inválido.', 'error');
  } else if (insp && insp.isDuplicate) {
    targetFileObj.isBlocked = true;
    const kind = insp.duplicateKind || 'sha256';
    let dupTitle = 'ARCHIVO DUPLICADO DETECTADO (BLOQUEADO)';
    let dupNote = 'El sistema analiza el contenido binario real del archivo (Hash SHA-256). Aunque cambies el nombre, el sistema bloquea su reutilización.';
    if (kind === 'qr') {
      dupTitle = 'CÓDIGO QR DUPLICADO DETECTADO (BLOQUEADO)';
      dupNote = 'El código QR impreso en este recibo ya fue utilizado anteriormente. Ni fotos con celular ni capturas recortadas pueden reutilizar el mismo QR.';
    } else if (kind === 'visual') {
      dupTitle = `COMPROBANTE VISUALMENTE DUPLICADO (SIMILITUD ${insp.duplicateInfo.similarity || 99}%)`;
      dupNote = 'El sistema compara la huella visual completa y sin bordes (PNG/JPG/WEBP/capturas/PDF). Aunque se cambie de formato o se capture pantalla, el sistema bloquea su reutilización.';
    } else if (kind === 'text-fuzzy') {
      dupTitle = `DOCUMENTO CASI IDÉNTICO DETECTADO (SIMILITUD TEXTUAL ${insp.duplicateInfo.similarity || 90}%)`;
      dupNote = 'El texto leído (PDF/OCR) coincide casi en su totalidad con un documento ya registrado. Esto impide subir PDFs similares modificados o capturas recortadas del mismo recibo.';
    } else if (kind === 'extracted-data') {
      dupTitle = 'BOLETA YA REGISTRADA CON ESOS MISMOS DATOS (BLOQUEADO)';
      dupNote = 'Esta boleta/factura ya fue subida anteriormente con los mismos datos (código de comprobante, proveedor, monto y/o fecha). Aunque subas una foto nueva o un PDF reexportado, no se puede volver a registrar.';
    } else if (kind === 'pdf-text') {
      dupTitle = 'CONTENIDO TEXTUAL DUPLICADO (BLOQUEADO)';
      dupNote = 'El texto de este documento es idéntico al de un comprobante ya registrado, aunque haya sido vuelto a exportar o guardar.';
    }
    auditBox.innerHTML = `
      <div class="duplicate-alert-card">
        <div class="alert-header">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          <strong>${dupTitle}</strong>
        </div>
        <p>Este comprobante ya fue registrado previamente en el sistema (${escapeHtml(insp.duplicateInfo.type || 'registro previo')}).</p>
        <ul>
          <li><strong>Deuda de origen:</strong> ${escapeHtml(insp.duplicateInfo.debtId)} - ${escapeHtml(insp.duplicateInfo.provider)}</li>
          <li><strong>Archivo original:</strong> ${escapeHtml(insp.duplicateInfo.fileName || '-')}</li>
          <li><strong>Fecha registrada:</strong> ${insp.duplicateInfo.date}</li>
          <li><strong>Huella Digital SHA-256:</strong> <code>${escapeHtml(insp.fileHash.substring(0, 16))}...</code></li>
        </ul>
        <p class="alert-note">${dupNote}</p>
      </div>
    `;
    showToast('Documento duplicado bloqueado por seguridad.', 'error');
  } else if (insp && insp.isAlienDocument) {
    targetFileObj.isBlocked = true;
    const detectedWho = (insp.alienIdentifiers && insp.alienIdentifiers.length > 0)
      ? insp.alienIdentifiers.join(', ')
      : 'Otra persona / entidad no autorizada';
    auditBox.innerHTML = `
      <div class="alien-doc-alert-card">
        <div class="alert-header">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          <strong>COMPROBANTE AJENO: PERTENECE A OTRA PERSONA (BLOQUEADO)</strong>
        </div>
        <p>Se leyó el documento y <strong>no pertenece al titular autorizado: ${escapeHtml(ownerLabel)}</strong>.</p>
        <div class="alien-details">
          <strong>Titular o datos detectados:</strong> ${escapeHtml(detectedWho)}<br>
          <strong>Titular autorizado:</strong> ${escapeHtml(ownerLabel)}
        </div>
        <p class="alert-note">Por política de control contable, el sistema bloquea recibos emitidos a nombre de terceros.</p>
        ${insp.snippet ? `<div class="doc-snippet-box"><strong>Texto leído del documento:</strong><br>${escapeHtml(insp.snippet)}</div>` : ''}
      </div>
    `;
    showToast(`Comprobante ajeno bloqueado: no pertenece a ${ownerName}.`, 'error');
  } else if (insp && insp.needsManagerReview) {
    // OPCIÓN B: Imagen borrosa / sin texto legible -> se permite subir, pero queda en manos del Gerente
    targetFileObj.isBlocked = false;
    auditBox.innerHTML = `
      <div style="background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.45); border-radius: 8px; padding: 12px 14px; font-size: 0.82rem; color: var(--text-heading);">
        <div style="display: flex; align-items: center; gap: 8px; color: #f59e0b; font-weight: 800; margin-bottom: 6px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
          <span>TITULAR POCO LEGIBLE — PASARÁ A REVISIÓN DE GERENCIA</span>
        </div>
        <p style="line-height: 1.45; margin-bottom: 6px;">
          El lector OCR/PDF no pudo extraer texto suficiente para confirmar automáticamente al titular (<strong>${escapeHtml(ownerName)}</strong>).
        </p>
        <p style="font-size: 0.78rem; color: var(--text-muted); line-height: 1.4;">
          ${isPaymentContext
            ? 'Puedes registrar el pago, pero quedará marcado como <strong>Pendiente de Validación</strong> para que el Gerente decida si aprueba o rechaza el comprobante.'
            : 'Puedes guardar la tarea, pero quedará bloqueada en estado <strong>En Revisión por Gerencia</strong> hasta que el Gerente decida si pasa o se rechaza.'}
        </p>
      </div>
    `;
    showToast('Documento poco legible: al guardarlo quedará pendiente de aprobación del Gerente.', 'info');
  } else {
    targetFileObj.isBlocked = false;
    auditBox.innerHTML = `
      <div class="verified-doc-card">
        <div class="verified-header">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
          <strong>COMPROBANTE AUDITADO Y VERIFICADO</strong>
        </div>
        <div class="verified-chips">
          <span class="badge-chip green">✓ Comprobante Legible</span>
          <span class="badge-chip blue">🔒 SHA-256: ${(insp?.fileHash || fileHash || '').substring(0, 10)}... (Único)</span>
          ${targetFileObj.qrData ? `<span class="badge-chip purple">✓ QR Único</span>` : ''}
          ${insp?.matchedLocationName ? `<span class="badge-chip purple">📍 Suministro: ${escapeHtml(insp.matchedLocationName)}</span>` : ''}
        </div>
      </div>
    `;
  }
}

function buildQuickFilePreviewHtml({ fileName, fileSize, fileType, dataUrl, fileHash, previewId, removeFnName, accentGreen = false }) {
  const isPdf = (fileType || '').toLowerCase().includes('pdf') || String(fileName || '').toLowerCase().endsWith('.pdf');
  const pillStyle = accentGreen
    ? 'border-color: rgba(16, 185, 129, 0.5); background: rgba(16, 185, 129, 0.08);'
    : 'border-color: rgba(59, 130, 246, 0.45); background: var(--bg-card);';
  const nameStyle = accentGreen ? 'color: #10b981;' : '';
  const iconSvg = accentGreen
    ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: #10b981;"><polyline points="20 6 9 17 4 12"/></svg>'
    : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color: #3b82f6;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';

  const mediaHtml = isPdf
    ? `<iframe id="${previewId}_media" src="${dataUrl}#toolbar=0&navpanes=0" title="Vista previa PDF" style="width: 100%; height: 250px; border: 1px solid var(--border-subtle); border-radius: 6px; background: #ffffff; display: block;"></iframe>`
    : `<img id="${previewId}_media" src="${dataUrl}" alt="Vista previa del recibo" onclick="toggleQuickPreviewZoom('${previewId}')" title="Haz clic para ampliar o reducir" style="max-width: 100%; max-height: 250px; object-fit: contain; display: block; margin: 0 auto; border-radius: 6px; border: 1px solid var(--border-subtle); background: #ffffff; cursor: zoom-in;">`;

  return `
    <div class="file-preview-pill" style="${pillStyle} margin-top: 10px;">
      <div class="file-info" style="min-width: 0;">
        ${iconSvg}
        <span class="file-name" style="${nameStyle}">${escapeHtml(fileName)}</span>
        <span style="font-size: 0.74rem; color: var(--text-muted);">(${escapeHtml(fileSize)})</span>
        ${fileHash ? `<span class="badge-chip blue" style="margin-left: 6px; font-size: 0.7rem;">SHA-256: ${escapeHtml(fileHash.substring(0, 8))}...</span>` : ''}
      </div>
      <div style="display: flex; gap: 6px; align-items: center; flex-shrink: 0;">
        <button type="button" class="btn btn-secondary btn-sm" id="${previewId}_zoomBtn" onclick="toggleQuickPreviewZoom('${previewId}')" style="font-size: 0.72rem; padding: 4px 8px;" title="Ampliar o reducir vista previa">🔍 Ampliar</button>
        <button type="button" class="btn btn-secondary btn-sm" id="${previewId}_toggleBtn" onclick="toggleQuickPreviewVisibility('${previewId}')" style="font-size: 0.72rem; padding: 4px 8px;">👁️ Ocultar</button>
        <button type="button" class="btn btn-secondary btn-sm" onclick="${removeFnName}()" style="font-size: 0.72rem; padding: 4px 8px;">Cambiar</button>
      </div>
    </div>
    <div id="${previewId}_box" style="margin-top: 8px; padding: 8px; border-radius: 8px; background: var(--bg-card); border: 1px solid var(--border-medium);">
      <div style="font-size: 0.7rem; color: var(--text-muted); margin-bottom: 6px; display: flex; justify-content: space-between; align-items: center;">
        <span>👁️ <strong>Visualizador rápido:</strong> revisa el documento antes de guardarlo</span>
        <span>${isPdf ? 'PDF' : 'Imagen'}</span>
      </div>
      ${mediaHtml}
    </div>
  `;
}

function toggleQuickPreviewVisibility(previewId) {
  const box = document.getElementById(`${previewId}_box`);
  const btn = document.getElementById(`${previewId}_toggleBtn`);
  if (!box) return;
  const hidden = box.style.display === 'none';
  box.style.display = hidden ? 'block' : 'none';
  if (btn) btn.textContent = hidden ? '👁️ Ocultar' : '👁️ Ver';
}

function toggleQuickPreviewZoom(previewId) {
  const box = document.getElementById(`${previewId}_box`);
  const media = document.getElementById(`${previewId}_media`);
  const btn = document.getElementById(`${previewId}_zoomBtn`);
  if (!media) return;
  if (box && box.style.display === 'none') {
    box.style.display = 'block';
    const tBtn = document.getElementById(`${previewId}_toggleBtn`);
    if (tBtn) tBtn.textContent = '👁️ Ocultar';
  }
  const expanded = media.dataset.expanded === '1';
  if (media.tagName === 'IFRAME') {
    media.style.height = expanded ? '250px' : '500px';
  } else {
    media.style.maxHeight = expanded ? '250px' : '560px';
    media.style.cursor = expanded ? 'zoom-in' : 'zoom-out';
  }
  media.dataset.expanded = expanded ? '0' : '1';
  if (btn) btn.textContent = expanded ? '🔍 Ampliar' : '🔍 Reducir';
}

async function handleFileReceiptSelect(input) {
  if (!input.files || !input.files[0]) return;
  const file = input.files[0];

  const clientCheck = validateClientFile(file);
  if (!clientCheck.valid) {
    showToast(clientCheck.message, 'error');
    removeSelectedReceipt();
    return;
  }

  const reader = new FileReader();
  reader.onload = async (e) => {
    const dataUrl = e.target.result;
    const sizeLabel = `${Math.max(1, Math.round(file.size / 1024))} KB`;
    const auditBox = document.getElementById('receiptAuditBox');
    const setStatus = (msg) => {
      if (auditBox) {
        auditBox.style.display = 'block';
        auditBox.innerHTML = `
          <div style="padding: 10px; font-size: 0.8rem; color: var(--text-muted); display: flex; align-items: center; gap: 8px;">
            <span class="spinner-sm" style="display: inline-block; width: 14px; height: 14px; border: 2px solid var(--accent-primary); border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite;"></span>
            ${escapeHtml(msg)}
          </div>
        `;
      }
    };

    const dropzoneReceipt = document.getElementById('dropzoneReceipt');
    if (dropzoneReceipt) dropzoneReceipt.classList.remove('required-missing');
    const errReceipt = document.getElementById('errReceiptRequired');
    if (errReceipt) errReceipt.style.display = 'none';

    // Mostrar el Visualizador Rápido AL INSTANTE antes de terminar OCR y auditoría
    const container = document.getElementById('receiptPreviewContainer');
    container.innerHTML = buildQuickFilePreviewHtml({
      fileName: file.name,
      fileSize: sizeLabel,
      fileType: file.type,
      dataUrl,
      fileHash: null,
      previewId: 'newDebtQuickPreview',
      removeFnName: 'removeSelectedReceipt',
      accentGreen: false
    });

    setStatus('Calculando SHA-256, huella visual, código QR y leyendo texto (PDF/OCR)...');

    const [fileHash, intelData] = await Promise.all([
      computeFileSha256(file),
      analyzeUploadedDocument(file, setStatus)
    ]);

    state.selectedReceiptFile = {
      name: file.name,
      type: file.type,
      size: sizeLabel,
      dataUrl: dataUrl,
      fileHash: fileHash,
      visualSignature: intelData?.visualSignature || null,
      aspectRatio: intelData?.aspectRatio || null,
      trimmedVisualSignature: intelData?.trimmedVisualSignature || null,
      trimmedAspectRatio: intelData?.trimmedAspectRatio || null,
      extractedText: intelData?.extractedText || '',
      qrData: intelData?.qrData || null,
      isBlocked: false
    };

    container.innerHTML = buildQuickFilePreviewHtml({
      fileName: file.name,
      fileSize: sizeLabel,
      fileType: file.type,
      dataUrl,
      fileHash,
      previewId: 'newDebtQuickPreview',
      removeFnName: 'removeSelectedReceipt',
      accentGreen: false
    });

    setStatus('Auditando titularidad, 7 capas anti-duplicado y leyendo datos de la boleta...');
    const providerInput = document.getElementById('inpProvider')?.value || '';
    const amountInput = parseFloat(document.getElementById('inpAmount')?.value) || 0;
    const insp = await inspectDocumentWithServer(file, dataUrl, providerInput, amountInput, null, intelData);

    renderAuditInspectionResult(auditBox, insp, fileHash, state.selectedReceiptFile, false);
    if (insp && !insp.invalidFile && !insp.isDuplicate && !insp.isAlienDocument && insp.extractedFields && insp.extractedFields.fieldsFound > 0) {
      reconcileNewDebtFormWithDocument(insp.extractedFields, auditBox);
    }
    updateNewDebtSubmitState();
  };
  reader.readAsDataURL(file);
}

function flashAutoUpdatedInput(el, isMismatch) {
  if (!el) return;
  const color = isMismatch ? 'rgba(245, 158, 11, 0.45)' : 'rgba(59, 130, 246, 0.35)';
  const border = isMismatch ? '#f59e0b' : '#3b82f6';
  el.style.transition = 'box-shadow 0.25s ease, border-color 0.25s ease';
  el.style.borderColor = border;
  el.style.boxShadow = `0 0 0 3px ${color}`;
  setTimeout(() => {
    el.style.borderColor = '';
    el.style.boxShadow = '';
  }, 4000);
}

function normalizeCompanyCompare(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(s\.?a\.?c\.?|s\.?a\.?a\.?|s\.?a\.?|s\.?r\.?l\.?|e\.?i\.?r\.?l\.?)\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function reconcileNewDebtFormWithDocument(fields, auditBox) {
  if (!fields || typeof fields !== 'object') return;

  const mismatches = [];
  const autoFilled = [];

  // 1. Código de Recibo / Factura
  if (fields.receiptCode) {
    const inpCode = document.getElementById('inpReceiptCode');
    if (inpCode) {
      const prev = inpCode.value.trim();
      const next = String(fields.receiptCode).trim();
      if (!prev) {
        inpCode.value = next;
        autoFilled.push(`Código de Recibo: <strong>${escapeHtml(next)}</strong>`);
        flashAutoUpdatedInput(inpCode, false);
        validateReceiptCodeRealtime(next);
      } else if (prev.toUpperCase() !== next.toUpperCase()) {
        inpCode.value = next;
        mismatches.push(`<strong>Código de Recibo:</strong> <s>${escapeHtml(prev)}</s> &rarr; <strong>${escapeHtml(next)}</strong>`);
        flashAutoUpdatedInput(inpCode, true);
        validateReceiptCodeRealtime(next);
      }
    }
  }

  // 2. Proveedor / Emisor
  if (fields.provider) {
    const inpProv = document.getElementById('inpProvider');
    if (inpProv) {
      const prev = inpProv.value.trim();
      const next = String(fields.provider).trim();
      if (!prev) {
        inpProv.value = next;
        autoFilled.push(`Proveedor: <strong>${escapeHtml(next)}</strong>`);
        flashAutoUpdatedInput(inpProv, false);
      } else {
        const nPrev = normalizeCompanyCompare(prev);
        const nNext = normalizeCompanyCompare(next);
        const isEquivalent = nPrev === nNext || (nPrev.length >= 4 && nNext.includes(nPrev)) || (nNext.length >= 4 && nPrev.includes(nNext));
        if (!isEquivalent) {
          inpProv.value = next;
          mismatches.push(`<strong>Proveedor:</strong> <s>${escapeHtml(prev)}</s> &rarr; <strong>${escapeHtml(next)}</strong>`);
          flashAutoUpdatedInput(inpProv, true);
        }
      }
    }
  }

  // 3. Monto Total
  if (typeof fields.amount === 'number' && isFinite(fields.amount) && fields.amount >= 0.10) {
    const inpAmt = document.getElementById('inpAmount');
    if (inpAmt) {
      const prevRaw = inpAmt.value.trim();
      const prevNum = parseFloat(prevRaw);
      const nextStr = fields.amount.toFixed(2);
      if (!prevRaw || isNaN(prevNum)) {
        inpAmt.value = nextStr;
        autoFilled.push(`Importe Total: <strong>S/ ${escapeHtml(nextStr)}</strong>`);
        flashAutoUpdatedInput(inpAmt, false);
      } else if (Math.abs(prevNum - fields.amount) >= 0.01) {
        inpAmt.value = nextStr;
        mismatches.push(`<strong>Importe:</strong> <s>S/ ${escapeHtml(prevNum.toFixed(2))}</s> &rarr; <strong>S/ ${escapeHtml(nextStr)}</strong>`);
        flashAutoUpdatedInput(inpAmt, true);
      }
    }
  }

  // 4. Fecha de Vencimiento
  if (fields.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(fields.dueDate)) {
    const inpDue = document.getElementById('inpDueDate');
    if (inpDue) {
      const prev = inpDue.value.trim();
      const next = fields.dueDate;
      if (!prev) {
        inpDue.value = next;
        autoFilled.push(`Fecha de Vencimiento: <strong>${escapeHtml(next)}</strong>`);
        flashAutoUpdatedInput(inpDue, false);
      } else if (prev !== next) {
        inpDue.value = next;
        mismatches.push(`<strong>Fecha de Vencimiento:</strong> <s>${escapeHtml(prev)}</s> &rarr; <strong>${escapeHtml(next)}</strong>`);
        flashAutoUpdatedInput(inpDue, true);
      }
    }
  }

  // 5. Categoría y Cuenta/CCI del Proveedor (si vienen en la factura)
  if (fields.category) {
    const inpCat = document.getElementById('inpCategory');
    if (inpCat && Array.from(inpCat.options).some(o => o.value === fields.category)) {
      if (inpCat.value !== fields.category && fields.providerAccount) {
        inpCat.value = fields.category;
        onNewDebtCategoryChange(fields.category);
      }
    }
  }

  if (fields.providerAccount) {
    const inpCat = document.getElementById('inpCategory');
    if (inpCat && inpCat.value !== 'Proveedores') {
      inpCat.value = 'Proveedores';
      onNewDebtCategoryChange('Proveedores');
    }
    const inpBank = document.getElementById('inpProviderBank');
    const inpAcc = document.getElementById('inpProviderAccount');
    if (inpBank && fields.providerBank && !inpBank.value) {
      inpBank.value = fields.providerBank;
      flashAutoUpdatedInput(inpBank, false);
    }
    if (inpAcc) {
      const prevAcc = inpAcc.value.trim();
      const nextAcc = String(fields.providerAccount).trim();
      if (!prevAcc) {
        inpAcc.value = nextAcc;
        autoFilled.push(`Cuenta/CCI Proveedor: <strong>${escapeHtml(nextAcc)}</strong>`);
        flashAutoUpdatedInput(inpAcc, false);
      } else if (prevAcc.replace(/\D/g, '') !== nextAcc.replace(/\D/g, '')) {
        inpAcc.value = nextAcc;
        mismatches.push(`<strong>Cuenta/CCI Proveedor:</strong> <s>${escapeHtml(prevAcc)}</s> &rarr; <strong>${escapeHtml(nextAcc)}</strong>`);
        flashAutoUpdatedInput(inpAcc, true);
      }
      validateProviderAccountRealtime('inpProviderAccount', 'inpProviderBank', 'fbNewProviderAccount');
    }
  }

  if (auditBox && (mismatches.length > 0 || autoFilled.length > 0)) {
    const infoCard = document.createElement('div');
    if (mismatches.length > 0) {
      infoCard.style.cssText = 'margin-top: 10px; background: rgba(245, 158, 11, 0.12); border: 1.5px solid rgba(245, 158, 11, 0.55); border-radius: 8px; padding: 11px 13px; font-size: 0.8rem; color: var(--text-heading);';
      infoCard.innerHTML = `
        <div style="display: flex; align-items: center; gap: 6px; color: #b45309; font-weight: 800; margin-bottom: 6px;">
          <span>⚠️</span>
          <span>Esta boleta no coincide con los datos ingresados — Se colocaron los datos reales de la boleta:</span>
        </div>
        <ul style="margin: 0 0 4px 18px; padding: 0; line-height: 1.55;">
          ${mismatches.map(item => `<li>${item}</li>`).join('')}
        </ul>
        ${autoFilled.length > 0 ? `<div style="margin-top: 6px; font-size: 0.74rem; color: var(--text-muted);">También se completó: ${autoFilled.join(' &bull; ')}</div>` : ''}
      `;
      showToast('Esta boleta no coincide con los datos ingresados: se colocaron automáticamente los datos reales de la boleta.', 'info');
    } else {
      infoCard.style.cssText = 'margin-top: 10px; background: rgba(59, 130, 246, 0.08); border: 1px solid rgba(59, 130, 246, 0.35); border-radius: 8px; padding: 10px 13px; font-size: 0.78rem; color: var(--text-heading);';
      infoCard.innerHTML = `
        <div style="font-weight: 700; color: #2563eb; margin-bottom: 4px;">✨ Datos leídos automáticamente de la boleta/factura:</div>
        <div style="line-height: 1.5;">${autoFilled.join(' &bull; ')}</div>
      `;
      showToast('Datos leídos de la boleta y completados automáticamente.', 'success');
    }
    auditBox.appendChild(infoCard);
  }
}

function removeSelectedReceipt() {
  state.selectedReceiptFile = null;
  document.getElementById('fileReceipt').value = '';
  document.getElementById('receiptPreviewContainer').innerHTML = '';
  const auditBox = document.getElementById('receiptAuditBox');
  if (auditBox) {
    auditBox.style.display = 'none';
    auditBox.innerHTML = '';
  }
  const dropzoneReceipt = document.getElementById('dropzoneReceipt');
  if (dropzoneReceipt) dropzoneReceipt.classList.add('required-missing');
  updateNewDebtSubmitState();
}

async function handleCreateDebt(e) {
  e.preventDefault();

  if (state.selectedReceiptFile?.isBlocked) {
    showToast('El comprobante adjunto fue rechazado (inválido, duplicado o ajeno). Adjunte una boleta válida.', 'error');
    return;
  }

  const provider = document.getElementById('inpProvider').value.trim();
  const receiptCode = document.getElementById('inpReceiptCode').value.trim();
  const concept = document.getElementById('inpConcept').value.trim();
  const amount = parseFloat(document.getElementById('inpAmount').value);
  const dueDate = document.getElementById('inpDueDate').value;
  const priority = document.getElementById('inpPriority').value;
  const category = document.getElementById('inpCategory').value;
  const isRecurring = document.getElementById('inpIsRecurring').checked;
  const recurringCategory = document.getElementById('inpRecurringCategory').value.trim() || category;

  if (!provider || !receiptCode || isNaN(amount) || !dueDate) {
    showToast('Por favor completa todos los campos obligatorios, incluido el código de recibo.', 'error');
    return;
  }

  if (provider.length < 3 || provider.length > 100) {
    document.getElementById('inpProvider').classList.add('input-error');
    document.getElementById('inpProvider').focus();
    showToast('El nombre del proveedor debe tener entre 3 y 100 caracteres.', 'error');
    return;
  }
  document.getElementById('inpProvider').classList.remove('input-error');

  if (!/[a-zA-Z0-9áéíóúÁÉÍÓÚñÑ]/.test(provider)) {
    document.getElementById('inpProvider').classList.add('input-error');
    document.getElementById('inpProvider').focus();
    showToast('El nombre del proveedor debe contener letras o números válidos.', 'error');
    return;
  }

  const codeFmt = validateCodeFormatClient(receiptCode, 3, 40, 'El código de recibo / factura');
  if (!codeFmt.valid) {
    document.getElementById('inpReceiptCode').classList.add('input-error');
    document.getElementById('inpReceiptCode').focus();
    showToast(codeFmt.message, 'error');
    return;
  }

  // Verificar unicidad global del código de recibo en servidor
  const dupCodeCheck = await checkReferenceWithServer(receiptCode, null);
  if (dupCodeCheck && dupCodeCheck.isDuplicate) {
    document.getElementById('inpReceiptCode').classList.add('input-error');
    document.getElementById('inpReceiptCode').focus();
    showToast(`Código de recibo duplicado: '${receiptCode}' ya fue registrado en ${dupCodeCheck.duplicateInfo?.debtId || 'otra deuda'}.`, 'error');
    validateReceiptCodeRealtime(receiptCode);
    return;
  }
  document.getElementById('inpReceiptCode').classList.remove('input-error');

  if (amount < 0.10 || amount > 1000000.00) {
    document.getElementById('inpAmount').classList.add('input-error');
    document.getElementById('inpAmount').focus();
    showToast('El importe debe ser un monto válido entre S/ 0.10 y S/ 1,000,000.00.', 'error');
    return;
  }
  document.getElementById('inpAmount').classList.remove('input-error');

  if (!isValidAppDate(dueDate, false)) {
    document.getElementById('inpDueDate').classList.add('input-error');
    document.getElementById('inpDueDate').focus();
    showToast('Fecha de vencimiento no válida. Debe ser una fecha calendario real entre 2020 y 2035.', 'error');
    return;
  }
  document.getElementById('inpDueDate').classList.remove('input-error');

  // Strict Requirement: Factura o recibo obligatorio salvo que el usuario active "Omitir boleta (Rápido)"
  const skipReceipt = !!state.skipReceiptMode && !state.selectedReceiptFile;
  if (!skipReceipt && (!state.selectedReceiptFile || (!state.selectedReceiptFile.dataUrl && !state.selectedReceiptFile.url))) {
    const dropzoneReceipt = document.getElementById('dropzoneReceipt');
    const errReceipt = document.getElementById('errReceiptRequired');
    if (dropzoneReceipt) {
      dropzoneReceipt.classList.add('required-missing');
      dropzoneReceipt.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (errReceipt) errReceipt.style.display = 'block';
    showToast('Adjunta la boleta/recibo o haz clic en "⚡ Omitir boleta (Rápido)" para registrar directamente.', 'error');
    return;
  }

  const receipts = [];
  if (!skipReceipt && state.selectedReceiptFile) {
    receipts.push({
      id: 'rec-' + Date.now(),
      name: state.selectedReceiptFile.name,
      type: state.selectedReceiptFile.type,
      size: state.selectedReceiptFile.size,
      url: state.selectedReceiptFile.dataUrl,
      dataUrl: state.selectedReceiptFile.dataUrl,
      fileHash: state.selectedReceiptFile.fileHash,
      visualSignature: state.selectedReceiptFile.visualSignature || null,
      aspectRatio: state.selectedReceiptFile.aspectRatio || null,
      trimmedVisualSignature: state.selectedReceiptFile.trimmedVisualSignature || null,
      trimmedAspectRatio: state.selectedReceiptFile.trimmedAspectRatio || null,
      extractedText: state.selectedReceiptFile.extractedText || '',
      qrData: state.selectedReceiptFile.qrData || null,
      uploadDate: getTodayStr()
    });
  }

  const locationId = document.getElementById('inpLocation')?.value || state.config?.locations?.[0]?.id || 'loc-1';
  const providerBank = (document.getElementById('inpProviderBank')?.value || '').trim();
  const providerAccount = (document.getElementById('inpProviderAccount')?.value || '').trim();

  const payload = {
    provider,
    providerBank,
    providerAccount,
    receiptCode,
    concept: concept || 'Pago de cuentas por pagar',
    amount,
    currency: 'PEN',
    dueDate,
    priority,
    category,
    locationId,
    isRecurring,
    recurringCategory: isRecurring ? recurringCategory : null,
    skipReceipt,
    receipts
  };

  try {
    const res = await fetch('/api/debts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      const okJson = await res.json().catch(() => ({}));
      try {
        sessionStorage.removeItem('paycontrol_new_debt_draft');
      } catch (e) {}
      const banner = document.getElementById('draftRestoredAlert');
      if (banner) banner.style.display = 'none';

      const dueMonth = dueDate.substring(0, 7);
      if (dueMonth && state.currentMonth !== dueMonth) {
        state.currentMonth = dueMonth;
        syncMonthSelect();
        updateMonthDisplay();
      }

      showToast(
        okJson.message || 'Tarea de pago creada exitosamente.',
        okJson.needsManagerReview ? 'info' : 'success'
      );
      closeModal('modalNewDebt');
      await loadData();
      if (dueDate <= getTodayStr()) {
        checkAndTriggerDueTodayNotification(true);
      }
    } else {
      const errData = await res.json().catch(() => ({}));
      showToast(errData.message || 'Error al crear la tarea de pago.', 'error');
      const auditBox = document.getElementById('receiptAuditBox');
      if (auditBox) {
        auditBox.style.display = 'block';
        auditBox.innerHTML = `
          <div class="duplicate-alert-card">
            <div class="alert-header">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
              <strong>SOLICITUD RECHAZADA</strong>
            </div>
            <p>${escapeHtml(errData.message || 'Error en servidor')}</p>
          </div>
        `;
      }
    }
  } catch (netErr) {
    showToast('Error de red al conectar con el servidor.', 'error');
  }
}

// ==========================================================================
// MODAL 2: PAY DEBT (VOUCHER OBLIGATORIO O PAGO DIRECTO CON BILLETERA / TARJETA)
// ==========================================================================
function openPayModal(debtId, preferredMethod = null) {
  const debt = state.debts.find(d => d.id === debtId);
  if (!debt) return;

  const isSupplier = (debt.category || '').toLowerCase().includes('proveedor');
  if (state.currentUser?.role !== 'asistente' && !(state.currentUser?.role === 'gerente' && isSupplier)) {
    showToast('Solo el asistente puede registrar pagos con voucher. El Administrador puede ejecutar Pago Directo a proveedores.', 'error');
    return;
  }

  document.getElementById('payDebtId').value = debt.id;
  document.getElementById('payDebtProvider').textContent = debt.provider;
  document.getElementById('payDebtConcept').textContent = debt.concept;
  const rcEl = document.getElementById('payDebtReceiptCode');
  if (rcEl) {
    rcEl.textContent = debt.receiptCode ? `Código de Recibo / Factura: ${debt.receiptCode}` : '';
  }

  const badgeEl = document.getElementById('directProviderBadge');
  if (badgeEl) {
    badgeEl.textContent = isSupplier ? '★ Recomendado para Proveedores' : 'Pago Instantáneo';
  }

  const inpPayAmount = document.getElementById('inpPayAmount');
  const payRecurringHint = document.getElementById('payRecurringHint');

  if (inpPayAmount) {
    inpPayAmount.value = Number(debt.amount).toFixed(2);
    inpPayAmount.classList.remove('input-error');
    if (debt.isRecurring) {
      inpPayAmount.removeAttribute('readonly');
      inpPayAmount.style.borderColor = '#0891b2';
      inpPayAmount.style.background = 'var(--bg-input)';
      if (payRecurringHint) payRecurringHint.style.display = 'block';
    } else {
      inpPayAmount.setAttribute('readonly', 'true');
      inpPayAmount.style.borderColor = 'var(--border-medium)';
      inpPayAmount.style.background = 'transparent';
      if (payRecurringHint) payRecurringHint.style.display = 'none';
    }
  }

  updateDateHelperTexts();

  const nowIso = getNowIsoLocal();
  const inpPayDate = document.getElementById('inpPayDate');
  if (inpPayDate) {
    inpPayDate.removeAttribute('min');
    inpPayDate.removeAttribute('max');
    inpPayDate.value = nowIso;
  }

  const inpDirectPayDate = document.getElementById('inpDirectPayDate');
  if (inpDirectPayDate) {
    inpDirectPayDate.value = nowIso;
  }

  const inpDirectBank = document.getElementById('inpDirectProviderBank');
  if (inpDirectBank) inpDirectBank.value = debt.providerBank || '';

  const inpDirectAcc = document.getElementById('inpDirectProviderAccount');
  if (inpDirectAcc) {
    inpDirectAcc.value = debt.providerAccount || '';
    inpDirectAcc.classList.remove('input-error');
  }
  validateProviderAccountRealtime('inpDirectProviderAccount', 'inpDirectProviderBank', 'fbDirectProviderAccount');

  const inpTransferRef = document.getElementById('inpTransferRef');
  if (inpTransferRef) {
    inpTransferRef.value = '';
    inpTransferRef.classList.remove('input-error');
  }

  const inpCashVoucher = document.getElementById('inpCashVoucher');
  if (inpCashVoucher) {
    inpCashVoucher.value = '';
    inpCashVoucher.classList.remove('input-error');
  }

  const inpPaymentNotes = document.getElementById('inpPaymentNotes');
  if (inpPaymentNotes) inpPaymentNotes.value = '';

  const fbT = document.getElementById('feedbackTransferRef');
  if (fbT) { fbT.style.display = 'none'; fbT.innerHTML = ''; }
  const fbC = document.getElementById('feedbackCashVoucher');
  if (fbC) { fbC.style.display = 'none'; fbC.innerHTML = ''; }
  const auditB = document.getElementById('proofAuditBox');
  if (auditB) { auditB.style.display = 'none'; auditB.innerHTML = ''; }

  state.selectedPaymentProofFile = null;
  state.skipProofMode = false;
  state.paymentRefValid = false;
  state.selectedDirectMethodId = '';
  document.getElementById('filePaymentProof').value = '';
  document.getElementById('paymentProofPreviewContainer').innerHTML = '';
  document.getElementById('btnSubmitPayment').disabled = true;
  const dzProof = document.getElementById('dropzonePaymentProof');
  if (dzProof) {
    dzProof.style.display = '';
    dzProof.classList.add('required-missing');
  }
  const skipPBanner = document.getElementById('skipProofBanner');
  if (skipPBanner) skipPBanner.style.display = 'none';
  const btnSkipP = document.getElementById('btnToggleSkipProof');
  if (btnSkipP) btnSkipP.style.display = 'inline-flex';
  const reqPStar = document.getElementById('reqProofStar');
  if (reqPStar) reqPStar.style.display = '';

  renderDirectPaymentMethods(Number(debt.amount) || 0);
  updateDirectSecurityCodeUI();
  updateMpPayModalUI();

  // Pago Directo (Mercado Pago / Tarjeta) SOLO permitido para deudas de la categoría Proveedores.
  // Para servicios (agua, luz, internet) u otros gastos solo se permite registrar el pago con voucher.
  const btnDirectMethod = document.getElementById('btnMethodDirect');
  const methodGrid = document.getElementById('paymentMethodButtonsGrid');
  if (btnDirectMethod) {
    btnDirectMethod.style.display = isSupplier ? 'inline-flex' : 'none';
  }
  if (methodGrid) {
    methodGrid.style.gridTemplateColumns = isSupplier ? 'repeat(3, 1fr)' : 'repeat(2, 1fr)';
  }

  let initialMethod = preferredMethod || (isSupplier ? 'Directo' : 'Transferencia');
  if (!isSupplier && initialMethod === 'Directo') {
    initialMethod = 'Transferencia';
  }
  selectPaymentMethod(initialMethod);
  openModal('modalPayDebt');
}

function renderDirectPaymentMethods(requiredAmount = 0) {
  const container = document.getElementById('directPaymentMethodsList');
  if (!container) return;

  const activeMethods = (state.config?.paymentMethods || []).filter(pm => pm.active !== false);
  const mpReady = !!state.config?.mpSettings?.configured;
  if (activeMethods.length === 0 && !mpReady) {
    state.selectedDirectMethodId = '';
    const hiddenEl = document.getElementById('selectedDirectMethodId');
    if (hiddenEl) hiddenEl.value = '';
    container.innerHTML = `
      <div style="padding: 12px; border-radius: 8px; background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.4); font-size: 0.8rem; color: var(--text-heading);">
        ⚠️ No hay tarjeta corporativa configurada. El <strong>Administrador</strong> debe registrar una en <em>Config. Admin / Medios</em>.
      </div>
    `;
    return;
  }

  if (activeMethods.length > 0 && (!state.selectedDirectMethodId || !activeMethods.some(p => p.id === state.selectedDirectMethodId))) {
    const affordable = activeMethods.find(p => mpReady || typeof p.balance !== 'number' || p.balance >= requiredAmount);
    state.selectedDirectMethodId = affordable ? affordable.id : activeMethods[0].id;
  }
  const hiddenEl = document.getElementById('selectedDirectMethodId');
  if (hiddenEl) hiddenEl.value = state.selectedDirectMethodId || '';

  container.innerHTML = `
    <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-radius: 8px; background: var(--bg-card); border: 1px solid var(--border-medium);">
      <div style="display: flex; align-items: center; gap: 10px;">
        <span style="font-size: 1.15rem;">${mpReady ? '💙' : '🔒'}</span>
        <div>
          <div style="font-size: 0.82rem; font-weight: 700; color: var(--text-heading);">
            Tarjeta Corporativa Preconfigurada por Gerencia
          </div>
          <div style="font-size: 0.72rem; color: var(--text-muted);">
            ${mpReady
              ? 'Conectado con Mercado Pago Checkout API &bull; Datos protegidos, solo presiona Pagar'
              : 'Medio de pago autorizado en bóveda &bull; Datos protegidos, solo presiona Pagar'}
          </div>
        </div>
      </div>
      <span class="badge-pill green" style="font-size: 0.68rem;">Listo ✓</span>
    </div>
  `;
}

function selectDirectPaymentMethod(pmId) {
  state.selectedDirectMethodId = pmId;
  const hiddenEl = document.getElementById('selectedDirectMethodId');
  if (hiddenEl) hiddenEl.value = pmId;
  const payAmt = parseFloat(document.getElementById('inpPayAmount')?.value || '0') || 0;
  renderDirectPaymentMethods(payAmt);
  updateDirectSecurityCodeUI();
  updatePaySubmitButtonState();
}

function updateDirectSecurityCodeUI() {
  const hint = document.getElementById('directSecurityCodeHint');
  const mpReady = !!state.config?.mpSettings?.configured;
  const mpEnv = state.config?.mpSettings?.env || 'sandbox';
  if (hint) {
    hint.textContent = mpReady
      ? `🔒 Pago directo en 1 clic vía Mercado Pago (${mpEnv === 'production' ? 'Producción' : 'Sandbox'}). La tarjeta ya está preconfigurada por Gerencia y el Voucher PDF oficial se emite al instante sin salir de la web.`
      : '🔒 Pago directo en 1 clic con la tarjeta corporativa configurada por Gerencia. El Voucher PDF oficial se emite automáticamente.';
  }
}

function selectPaymentMethod(method) {
  const currentDebtId = document.getElementById('payDebtId')?.value || '';
  const currentDebt = state.debts.find(d => d.id === currentDebtId);
  const isSupplier = !currentDebt || (currentDebt.category || '').toLowerCase().includes('proveedor');
  if (method === 'Directo' && !isSupplier) {
    showToast('El pago directo vía Mercado Pago solo está habilitado para Proveedores. Para luz, agua, internet u otros servicios registra el pago adjuntando su voucher.', 'info');
    method = 'Transferencia';
  }

  state.activePaymentMethod = method;
  document.getElementById('inpPaymentMethod').value = method;

  const btnTransfer = document.getElementById('btnMethodTransfer');
  const btnCash = document.getElementById('btnMethodCash');
  const btnDirect = document.getElementById('btnMethodDirect');
  const transferGroup = document.getElementById('transferControlsGroup');
  const cashGroup = document.getElementById('cashControlsGroup');
  const directGroup = document.getElementById('directPaymentControlsGroup');
  const voucherSection = document.getElementById('voucherProofSection');

  [btnTransfer, btnCash, btnDirect].forEach(b => {
    if (!b) return;
    b.style.borderColor = 'var(--border-medium)';
    b.style.background = 'transparent';
  });

  if (method === 'Directo') {
    if (btnDirect) {
      btnDirect.style.borderColor = '#10b981';
      btnDirect.style.background = 'rgba(16, 185, 129, 0.16)';
    }
    if (transferGroup) transferGroup.style.display = 'none';
    if (cashGroup) cashGroup.style.display = 'none';
    if (directGroup) directGroup.style.display = 'block';
    if (voucherSection) voucherSection.style.display = 'none';

    const payAmt = parseFloat(document.getElementById('inpPayAmount')?.value || '0') || 0;
    renderDirectPaymentMethods(payAmt);
    updateDirectSecurityCodeUI();
    updatePaySubmitButtonState();
  } else if (method === 'Transferencia') {
    if (btnTransfer) {
      btnTransfer.style.borderColor = 'var(--accent-primary)';
      btnTransfer.style.background = 'rgba(59, 130, 246, 0.15)';
    }
    if (transferGroup) transferGroup.style.display = 'block';
    if (cashGroup) cashGroup.style.display = 'none';
    if (directGroup) directGroup.style.display = 'none';
    if (voucherSection) voucherSection.style.display = 'block';

    const curRef = document.getElementById('inpTransferRef')?.value || '';
    if (curRef.trim()) {
      validateReferenceRealtime(curRef, 'Transferencia');
    } else {
      state.paymentRefValid = false;
      updatePaySubmitButtonState();
    }
  } else {
    if (btnCash) {
      btnCash.style.borderColor = '#0891b2';
      btnCash.style.background = 'rgba(6, 182, 212, 0.15)';
    }
    if (transferGroup) transferGroup.style.display = 'none';
    if (cashGroup) cashGroup.style.display = 'block';
    if (directGroup) directGroup.style.display = 'none';
    if (voucherSection) voucherSection.style.display = 'block';

    const curVoucher = document.getElementById('inpCashVoucher')?.value || '';
    if (curVoucher.trim()) {
      validateReferenceRealtime(curVoucher, 'Efectivo');
    } else {
      state.paymentRefValid = false;
      updatePaySubmitButtonState();
    }
  }
}

async function handleFilePaymentProofSelect(input) {
  if (!input.files || !input.files[0]) return;
  const file = input.files[0];

  const clientCheck = validateClientFile(file);
  if (!clientCheck.valid) {
    showToast(clientCheck.message, 'error');
    removeSelectedProof();
    return;
  }

  const reader = new FileReader();
  reader.onload = async (e) => {
    const dataUrl = e.target.result;
    const auditBox = document.getElementById('proofAuditBox');
    const debtId = document.getElementById('payDebtId')?.value;
    const debt = state.debts.find(d => d.id === debtId);

    const setStatus = (msg) => {
      if (auditBox) {
        auditBox.style.display = 'block';
        auditBox.innerHTML = `
          <div style="padding: 10px; font-size: 0.8rem; color: var(--text-muted); display: flex; align-items: center; gap: 8px;">
            <span class="spinner-sm" style="display: inline-block; width: 14px; height: 14px; border: 2px solid var(--accent-primary); border-top-color: transparent; border-radius: 50%; animation: spin 0.8s linear infinite;"></span>
            ${escapeHtml(msg)}
          </div>
        `;
      }
    };

    document.getElementById('dropzonePaymentProof').classList.remove('required-missing');
    setStatus('Calculando SHA-256, huella visual, código QR y leyendo texto (PDF/OCR)...');

    const [fileHash, intelData] = await Promise.all([
      computeFileSha256(file),
      analyzeUploadedDocument(file, setStatus)
    ]);

    state.selectedPaymentProofFile = {
      name: file.name,
      type: file.type,
      size: `${Math.max(1, Math.round(file.size / 1024))} KB`,
      dataUrl: dataUrl,
      url: dataUrl,
      fileHash: fileHash,
      visualSignature: intelData?.visualSignature || null,
      aspectRatio: intelData?.aspectRatio || null,
      trimmedVisualSignature: intelData?.trimmedVisualSignature || null,
      trimmedAspectRatio: intelData?.trimmedAspectRatio || null,
      extractedText: intelData?.extractedText || '',
      qrData: intelData?.qrData || null,
      isBlocked: false
    };

    const container = document.getElementById('paymentProofPreviewContainer');
    container.innerHTML = buildQuickFilePreviewHtml({
      fileName: file.name,
      fileSize: state.selectedPaymentProofFile.size,
      fileType: file.type,
      dataUrl,
      fileHash,
      previewId: 'payProofQuickPreview',
      removeFnName: 'removeSelectedProof',
      accentGreen: true
    });

    setStatus('Auditando titularidad y 7 capas anti-duplicado en servidor...');
    const insp = await inspectDocumentWithServer(file, dataUrl, debt?.provider, debt?.amount, debtId, intelData);

    renderAuditInspectionResult(auditBox, insp, fileHash, state.selectedPaymentProofFile, true);
    updatePaySubmitButtonState();
  };
  reader.readAsDataURL(file);
}

function removeSelectedProof() {
  state.selectedPaymentProofFile = null;
  document.getElementById('filePaymentProof').value = '';
  document.getElementById('paymentProofPreviewContainer').innerHTML = '';
  const auditBox = document.getElementById('proofAuditBox');
  if (auditBox) {
    auditBox.style.display = 'none';
    auditBox.innerHTML = '';
  }
  document.getElementById('dropzonePaymentProof').classList.add('required-missing');
  updatePaySubmitButtonState();
}

async function handleExecutePayment(e) {
  e.preventDefault();

  const debtId = document.getElementById('payDebtId').value;
  const method = state.activePaymentMethod;
  const notes = document.getElementById('inpPaymentNotes').value.trim();

  if (notes.length > 250) {
    showToast('Las observaciones no pueden exceder 250 caracteres.', 'error');
    return;
  }

  const inpPayAmount = document.getElementById('inpPayAmount');
  let updatedAmount = undefined;
  if (inpPayAmount) {
    const pVal = parseFloat(inpPayAmount.value);
    if (isNaN(pVal) || pVal < 0.10 || pVal > 1000000) {
      inpPayAmount.classList.add('input-error');
      showToast('El importe debe estar entre S/ 0.10 y S/ 1,000,000.00.', 'error');
      return;
    }
    updatedAmount = Math.round(pVal * 100) / 100;
  }

  // FLUJO 1: PAGO DIRECTO EN 1 CLIC (Tarjeta previamente configurada por Administrador — directo vía Mercado Pago sin salir de la web)
  if (method === 'Directo') {
    const useMercadoPago = !!state.config?.mpSettings?.configured;
    const paymentMethodId = state.selectedDirectMethodId || document.getElementById('selectedDirectMethodId')?.value || '';
    if (!useMercadoPago && !paymentMethodId) {
      showToast('No hay una tarjeta corporativa configurada por el Administrador.', 'error');
      return;
    }
    const directPayDate = document.getElementById('inpDirectPayDate')?.value || getNowIsoLocal();
    if (!isValidAppDate(directPayDate, true)) {
      showToast('Fecha de pago inválida. Use una fecha calendario real entre 2020 y 2035.', 'error');
      return;
    }
    const providerBank = (document.getElementById('inpDirectProviderBank')?.value || '').trim();
    const providerAccount = (document.getElementById('inpDirectProviderAccount')?.value || '').trim();
    if (providerAccount && !validateProviderAccountRealtime('inpDirectProviderAccount', 'inpDirectProviderBank', 'fbDirectProviderAccount')) {
      showToast('Corrige el número de cuenta / CCI del proveedor antes de continuar.', 'error');
      return;
    }

    const submitBtn = document.getElementById('btnSubmitPayment');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = useMercadoPago
        ? 'Procesando pago en Mercado Pago...'
        : 'Procesando pago directo...';
    }

    try {
      const endpoint = useMercadoPago
        ? `/api/debts/${encodeURIComponent(debtId)}/pay-mercadopago-direct`
        : `/api/debts/${encodeURIComponent(debtId)}/pay-direct`;
      const reqMethod = useMercadoPago ? 'POST' : 'PUT';
      const reqBody = useMercadoPago
        ? {
            adminCardId: paymentMethodId || undefined,
            providerBank,
            providerAccount,
            paidDate: directPayDate,
            paidBy: `${state.currentUser.name} (${state.currentUser.title})`,
            updatedAmount,
            notes
          }
        : {
            paymentMethodId,
            providerBank,
            providerAccount,
            paidDate: directPayDate,
            paidBy: `${state.currentUser.name} (${state.currentUser.title})`,
            updatedAmount,
            notes
          };

      const res = await fetch(endpoint, {
        method: reqMethod,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody)
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        if (json.data && json.data.id) {
          state.reportDebtsMap[json.data.id] = json.data;
        }
        showToast(json.message || 'Pago directo autorizado y comprobante PDF emitido.', 'success');
        closeModal('modalPayDebt');
        await loadCompanyConfig();
        await loadData();
        // Abrir inmediatamente el comprobante oficial PDF generado sin salir de la web
        if (json.data && json.data.id) {
          openDualDocumentViewer(json.data.id);
        }
      } else {
        showToast(json.message || 'No se pudo ejecutar el pago directo.', 'error');
      }
    } catch {
      showToast('Error de red al ejecutar el pago directo.', 'error');
    } finally {
      updatePaySubmitButtonState();
    }
    return;
  }

  // FLUJO 2: PAGO CON VOUCHER ADJUNTO O MODO PAGO RÁPIDO (Transferencia o Efectivo)
  const skipProof = !!state.skipProofMode && !state.selectedPaymentProofFile;
  if (!skipProof && !state.selectedPaymentProofFile) {
    showToast('Adjunta el comprobante o haz clic en "⚡ Omitir comprobante (Pago Rápido)".', 'error');
    return;
  }

  if (!skipProof && state.selectedPaymentProofFile.isBlocked) {
    showToast('El comprobante adjunto fue rechazado (inválido, duplicado o ajeno). Por favor adjunte un comprobante legítimo y único.', 'error');
    return;
  }

  const payDate = document.getElementById('inpPayDate').value;

  if (!payDate || !isValidAppDate(payDate, true)) {
    showToast('Fecha de pago inválida. Use una fecha calendario real entre 2020 y 2035.', 'error');
    return;
  }

  let cashControl = null;
  let transactionRef = '';

  if (method === 'Efectivo') {
    let voucher = (document.getElementById('inpCashVoucher')?.value || '').trim();
    if (!voucher && skipProof) {
      voucher = `RAP-EF-${Date.now().toString().slice(-6)}`;
    }
    const custodian = (document.getElementById('inpCashCustodian')?.value || '').trim() || 'Caja Chica Administración';
    const receiverRole = document.getElementById('inpCashReceiverRole')?.value || 'Cobrador / Proveedor';
    const receiverDetail = (document.getElementById('inpCashReceiver')?.value || '').trim();

    const vCheck = validateCodeFormatClient(voucher, 3, 30, 'El código / N° de recibo en efectivo');
    if (!vCheck.valid) {
      document.getElementById('inpCashVoucher')?.classList.add('input-error');
      document.getElementById('inpCashVoucher')?.focus();
      showToast(vCheck.message, 'error');
      return;
    }

    if (custodian.length < 3 || custodian.length > 60) {
      showToast('El custodio de caja debe tener entre 3 y 60 caracteres.', 'error');
      return;
    }

    if (receiverDetail && receiverDetail.length > 100) {
      showToast('El nombre de quien recibe no puede exceder 100 caracteres.', 'error');
      return;
    }

    const receivedBy = receiverDetail ? `${receiverRole} - ${receiverDetail}` : receiverRole;

    cashControl = {
      cashVoucherNumber: voucher,
      cashCustodian: custodian,
      receivedBy: receivedBy,
      receiverRole: receiverRole,
      cashNotes: skipProof ? 'Pago rápido en efectivo (sin comprobante).' : 'Pago liquidado en efectivo con registro de recibo.'
    };
    transactionRef = voucher;
  } else {
    let rawRef = (document.getElementById('inpTransferRef')?.value || '').trim();
    if (!rawRef && skipProof) {
      rawRef = `RAP-OP-${Date.now().toString().slice(-6)}`;
    }
    const rCheck = validateCodeFormatClient(rawRef, 3, 50, 'El código / N° de operación bancaria');
    if (!rCheck.valid) {
      document.getElementById('inpTransferRef')?.classList.add('input-error');
      document.getElementById('inpTransferRef')?.focus();
      showToast(rCheck.message, 'error');
      return;
    }
    transactionRef = rawRef;
  }

  // Verificar unicidad global en servidor antes de enviar
  const dupCheck = await checkReferenceWithServer(transactionRef, debtId);
  if (dupCheck && dupCheck.isDuplicate) {
    showToast(`Código duplicado: '${transactionRef}' ya fue registrado en la deuda '${dupCheck.duplicateInfo?.debtId}' (${dupCheck.duplicateInfo?.provider}).`, 'error');
    validateReferenceRealtime(transactionRef, method);
    return;
  }

  const payload = {
    method,
    paidDate: payDate,
    paidBy: `${state.currentUser.name} (${state.currentUser.title})`,
    transactionRef,
    updatedAmount,
    skipProof,
    proofFile: skipProof ? null : {
      name: state.selectedPaymentProofFile.name,
      type: state.selectedPaymentProofFile.type,
      url: state.selectedPaymentProofFile.url || state.selectedPaymentProofFile.dataUrl,
      dataUrl: state.selectedPaymentProofFile.dataUrl,
      fileHash: state.selectedPaymentProofFile.fileHash,
      visualSignature: state.selectedPaymentProofFile.visualSignature || null,
      aspectRatio: state.selectedPaymentProofFile.aspectRatio || null,
      trimmedVisualSignature: state.selectedPaymentProofFile.trimmedVisualSignature || null,
      trimmedAspectRatio: state.selectedPaymentProofFile.trimmedAspectRatio || null,
      extractedText: state.selectedPaymentProofFile.extractedText || '',
      qrData: state.selectedPaymentProofFile.qrData || null
    },
    cashControl,
    cashVoucherNumber: cashControl?.cashVoucherNumber,
    cashCustodian: cashControl?.cashCustodian,
    receivedBy: cashControl?.receivedBy,
    notes
  };

  try {
    const res = await fetch(`/api/debts/${encodeURIComponent(debtId)}/pay`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      showToast(skipProof ? 'Pago rápido registrado exitosamente (sin comprobante).' : 'Pago registrado y comprobante verificado exitosamente.', 'success');
      closeModal('modalPayDebt');
      loadData();
    } else {
      const errJson = await res.json().catch(() => ({}));
      const errorMsg = errJson.message || 'Error en el servidor al registrar el pago.';
      showToast(errorMsg, 'error');

      const auditBox = document.getElementById('proofAuditBox');
      if (auditBox) {
        auditBox.style.display = 'block';
        auditBox.innerHTML = `
          <div class="duplicate-alert-card">
            <div class="alert-header">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
              <strong>OPERACIÓN RECHAZADA POR SEGURIDAD</strong>
            </div>
            <p>${escapeHtml(errorMsg)}</p>
          </div>
        `;
      }
    }
  } catch (netErr) {
    showToast('Error de red al conectar con el servidor. No se pudo registrar el pago.', 'error');
  }
}

// ==========================================================================
// MODAL 3: EXCEPCIÓN GERENTE (ASUMIR PAGO DIRECTAMENTE)
// ==========================================================================
function openManagerAssumeModal(debtId) {
  if (state.currentUser?.role !== 'gerente') {
    showToast('Solo el Gerente General puede asumir pagos directos.', 'error');
    return;
  }

  const debt = state.debts.find(d => d.id === debtId);
  if (!debt) return;

  document.getElementById('assumeDebtId').value = debt.id;
  document.getElementById('assumeProvider').textContent = debt.provider;
  document.getElementById('assumeAmount').textContent = `${debt.currency || 'S/'} ${formatMoney(debt.amount)}`;
  document.getElementById('inpManagerReason').value = 'Coordinación directa de Gerencia General por motivos de confidencialidad y negociación estratégica.';

  openModal('modalManagerAssume');
}

async function handleConfirmManagerAssume(e) {
  e.preventDefault();

  const debtId = document.getElementById('assumeDebtId').value;
  const reason = (document.getElementById('inpManagerReason')?.value || '').trim();

  if (!reason || reason.length < 5 || reason.length > 300) {
    showToast('Indica la justificación o motivo de la excepción (entre 5 y 300 caracteres).', 'error');
    return;
  }

  try {
    const res = await fetch(`/api/debts/${encodeURIComponent(debtId)}/assume-manager`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason })
    });

    if (res.ok) {
      showToast('Has asumido la gestión de este pago como Gerente.', 'success');
      closeModal('modalManagerAssume');
      loadData();
    } else {
      const errJson = await res.json().catch(() => ({}));
      showToast(errJson.message || 'No se pudo asumir la gestión del pago.', 'error');
    }
  } catch {
    showToast('Error de red al conectar con el servidor.', 'error');
  }
}

function viewManagerAssumedInfo(debtId) {
  const debt = state.debts.find(d => d.id === debtId);
  if (!debt) return;

  document.getElementById('noticeProvider').textContent = debt.provider;
  document.getElementById('noticeAmount').textContent = `${debt.currency || 'S/'} ${formatMoney(debt.amount)}`;
  document.getElementById('noticeReason').textContent = `"${debt.managerAssumptionReason || 'Coordinación directa de Gerencia General por motivos de confidencialidad y negociación estratégica.'}"`;

  openModal('modalManagerAssumedNotice');
}

// ==========================================================================
// MODAL 4: VISOR DE DOCUMENTOS Y AUDITORÍA CONTABLE (BOLETA VS COMPROBANTE)
// ==========================================================================
function openDualDocumentViewer(debtId) {
  const debt = state.debts.find(d => d.id === debtId) || state.reportDebtsMap[debtId];
  if (!debt) return;

  currentViewerDebtId = debtId;
  const gearMenu = document.getElementById('postitGearDropdown');
  if (gearMenu) gearMenu.style.display = 'none';

  const isPaid = debt.status === 'Pagado';
  const hasReceipt = debt.receipts && debt.receipts.length > 0;
  const receipt = hasReceipt ? debt.receipts[0] : null;
  const hasProof = isPaid && debt.payment && debt.payment.proofFile;
  const proof = hasProof ? debt.payment.proofFile : null;
  const isGerente = state.currentUser?.role === 'gerente';
  const isCash = isPaid && debt.payment?.method === 'Efectivo';

  // Modal Title
  const titleEl = document.getElementById('viewerTitle');
  if (titleEl) {
    titleEl.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
      Auditoría Documentaria: Boleta por Pagar vs Comprobante de Pago
    `;
  }

  // Left Column (Cobro / Boleta) HTML
  let leftColHtml = '';
  if (hasReceipt && receipt) {
    const isPdf = (receipt.type && receipt.type.includes('pdf')) || (receipt.url && receipt.url.endsWith('.pdf'));
    leftColHtml = `
      <div class="dual-viewer-col">
        <div class="dual-viewer-col-header">
          <span class="dual-viewer-col-title" style="color: #3b82f6;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            1. Boleta / Factura por Pagar (Cobro Original)
          </span>
          <a href="${receipt.url}" target="_blank" download="${escapeHtml(receipt.name)}" class="btn btn-secondary btn-sm" style="padding: 3px 10px; font-size: 0.74rem;">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            Descargar
          </a>
        </div>
        <div class="dual-viewer-frame-box">
          ${isPdf ? `
            <iframe src="${receipt.url}" title="${escapeHtml(receipt.name)}"></iframe>
          ` : `
            <img src="${receipt.url}" alt="${escapeHtml(receipt.name)}">
          `}
        </div>
        <div class="dual-viewer-audit-meta">
          ${debt.receiptCode ? `<strong>Código de Recibo / Factura:</strong> <code>${escapeHtml(debt.receiptCode)}</code> <span class="badge-chip green" style="padding: 1px 5px; font-size: 0.68rem;">✓ Único</span><br>` : ''}
          ${debt.locationName ? `<strong>Local / Sede:</strong> ${escapeHtml(debt.locationName)}<br>` : ''}
          <strong>Archivo:</strong> ${escapeHtml(receipt.name)} <span style="color: var(--text-muted);">(${receipt.size || 'Archivo original'})</span><br>
          <strong>Fecha Recepción:</strong> ${receipt.uploadDate || debt.createdAt || '-'}<br>
          <strong>Importe a Cobrar:</strong> <span style="font-weight: 700; color: var(--accent-primary);">${debt.currency || 'S/'} ${formatMoney(debt.amount)}</span><br>
          <strong>Titular Receptor:</strong> ${receipt.ownershipStatus === 'unverified'
            ? `<span class="badge-pill amber" style="padding: 2px 6px; font-size: 0.72rem;">⏳ Poco legible (Revisión de Gerencia)</span>`
            : `<span class="badge-chip green" style="padding: 2px 6px; font-size: 0.72rem;">✓ ${escapeHtml(receipt.recipientCompany || state.config.ownerName)}${receipt.recipientRuc ? ' (' + escapeHtml(receipt.recipientRuc) + ')' : ''}</span>`}<br>
          ${receipt.fileHash ? `<strong>Huella Digital SHA-256:</strong> <code style="font-size: 0.72rem; color: #93c5fd;">${escapeHtml(receipt.fileHash)}</code>` : ''}
        </div>
      </div>
    `;
  } else {
    leftColHtml = `
      <div class="dual-viewer-col">
        <div class="dual-viewer-col-header">
          <span class="dual-viewer-col-title" style="color: var(--text-heading);">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            1. Boleta / Factura por Pagar (Cobro Original)
          </span>
          <span class="badge-pill" style="background: rgba(148, 163, 184, 0.15); color: var(--text-muted); font-size: 0.72rem;">Sin archivo digital</span>
        </div>
        <div class="dual-viewer-empty-box">
          <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color: var(--text-dim); margin-bottom: 12px;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          <strong style="color: var(--text-heading); font-size: 0.96rem;">Sin Documento Digital Adjunto</strong>
          <p style="font-size: 0.82rem; color: var(--text-muted); margin-top: 8px; max-width: 320px; line-height: 1.4;">
            Esta obligación se registró con digitación directa sin adjuntar archivo físico/PDF.<br>
            Importe fijado: <strong style="color: var(--accent-primary);">${debt.currency || 'S/'} ${formatMoney(debt.amount)}</strong>.
          </p>
        </div>
        <div class="dual-viewer-audit-meta">
          <strong>Registro contable:</strong> Creado por Asistente Contable<br>
          <strong>Fecha Registro:</strong> ${debt.createdAt || '-'}<br>
          <strong>Importe a Cobrar:</strong> <span style="font-weight: 700; color: var(--accent-primary);">${debt.currency || 'S/'} ${formatMoney(debt.amount)}</span>
        </div>
      </div>
    `;
  }

  // Right Column (Pago / Comprobante) HTML
  let rightColHtml = '';
  if (isPaid && proof) {
    const isPdf = (proof.type && proof.type.includes('pdf')) || (proof.url && proof.url.endsWith('.pdf'));
    const p = debt.payment;
    rightColHtml = `
      <div class="dual-viewer-col">
        <div class="dual-viewer-col-header">
          <span class="dual-viewer-col-title" style="color: #10b981;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
            2. Comprobante de Pago Liquidado (Desembolso)
          </span>
          <a href="${proof.url || proof.dataUrl}" target="_blank" download="${escapeHtml(proof.name)}" class="btn btn-secondary btn-sm" style="padding: 3px 10px; font-size: 0.74rem;">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            Descargar
          </a>
        </div>
        <div class="dual-viewer-frame-box">
          ${isPdf ? `
            <iframe src="${proof.url || proof.dataUrl}" title="${escapeHtml(proof.name)}"></iframe>
          ` : `
            <img src="${proof.url || proof.dataUrl}" alt="${escapeHtml(proof.name)}">
          `}
        </div>
        <div class="dual-viewer-audit-meta" style="background: rgba(16, 185, 129, 0.08); border-color: rgba(16, 185, 129, 0.3);">
          <strong style="color: #10b981;">Pago Liquidado y Conciliado:</strong><br>
          <strong>Fecha y Hora:</strong> ${formatDateTime(p.paidDate)}<br>
          <strong>Pagado por:</strong> ${escapeHtml(p.paidBy)} &bull; <strong>Método:</strong> ${escapeHtml(p.method)}${p.directPayment ? ' <span class="badge-chip green" style="padding: 1px 5px; font-size: 0.68rem;">💳 Pago Directo Sistema</span>' : ''}<br>
          ${p.directMethodLabel ? `<strong>Medio Utilizado:</strong> ${escapeHtml(p.directMethodLabel)}${p.providerAccount ? ` &rarr; Destino: ${escapeHtml(p.providerAccount)}` : ''}<br>` : ''}
          ${isCash ? `
            <strong>Control de Efectivo:</strong> N° Recibo: <code>${escapeHtml(p.cashControl?.cashVoucherNumber || '-')}</code> &bull; Custodio: ${escapeHtml(p.cashControl?.cashCustodian || '-')}
          ` : `
            <strong>N° Transacción / Ref:</strong> <code>${escapeHtml(p.transactionRef || 'Sin referencia')}</code> <span class="badge-chip green" style="padding: 1px 5px; font-size: 0.68rem;">✓ Único</span>
          `}<br>
          <strong>Titular Auditado:</strong> ${proof.ownershipStatus === 'unverified'
            ? `<span class="badge-pill amber" style="padding: 2px 6px; font-size: 0.72rem;">⏳ Poco legible (${p.reviewStatus === 'approved' ? 'Aprobado por Gerencia' : 'Pendiente de Validación'})</span>`
            : `<span class="badge-chip green" style="padding: 2px 6px; font-size: 0.72rem;">✓ ${escapeHtml(proof.recipientCompany || state.config.ownerName)}</span>`}<br>
          ${proof.fileHash ? `<strong>Huella Digital SHA-256:</strong> <code style="font-size: 0.72rem; color: #34d399;">${escapeHtml(proof.fileHash)}</code>` : ''}
        </div>
      </div>
    `;
  } else if (isPaid && !proof) {
    rightColHtml = `
      <div class="dual-viewer-col">
        <div class="dual-viewer-col-header">
          <span class="dual-viewer-col-title" style="color: #10b981;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
            2. Comprobante de Pago Liquidado (Desembolso)
          </span>
          <span class="badge-pill green">Pagado</span>
        </div>
        <div class="dual-viewer-empty-box">
          <strong style="color: #10b981;">Liquidación Realizada</strong>
          <p style="font-size: 0.82rem; color: var(--text-muted); margin-top: 6px;">
            El pago fue marcado como cancelado el ${formatDateTime(debt.payment?.paidDate)}.
          </p>
        </div>
      </div>
    `;
  } else {
    // Unpaid
    rightColHtml = `
      <div class="dual-viewer-col">
        <div class="dual-viewer-col-header">
          <span class="dual-viewer-col-title" style="color: #f59e0b;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            2. Espacio de Liquidación (Pendiente de Pago)
          </span>
          <span class="badge-pill yellow">Pendiente</span>
        </div>
        <div class="dual-viewer-empty-box" style="border-color: rgba(245, 158, 11, 0.4); background: rgba(245, 158, 11, 0.04);">
          <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="1.5" style="margin-bottom: 12px;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          <strong style="color: #f59e0b; font-size: 0.98rem;">Obligación Pendiente de Desembolso</strong>
          <p style="font-size: 0.82rem; color: var(--text-muted); margin-top: 8px; max-width: 320px; line-height: 1.4;">
            Fecha límite de vencimiento: <strong>${formatDate(debt.dueDate)}</strong>.<br>
            El comprobante bancario o recibo de caja chica se adjuntará y quedará visible aquí al registrar el pago.
          </p>
          ${!isGerente && !debt.managerAssumed && debt.approvalStatus !== 'pending_review' && debt.status !== 'Rechazado' ? `
            <button type="button" class="btn btn-success btn-sm" style="margin-top: 16px;" onclick="closeModal('modalDocViewer'); openPayModal('${debt.id}');">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
              Proceder a Pagar Ahora
            </button>
          ` : ''}
          ${isGerente && debt.approvalStatus === 'pending_review' ? `
            <div style="display:flex; gap:8px; margin-top: 16px; justify-content:center;">
              <button type="button" class="btn btn-success btn-sm" onclick="handleReviewDecision('${debt.id}', 'approve', 'debt')">✓ Aprobar Recibo</button>
              <button type="button" class="btn btn-danger btn-sm" onclick="openRejectReviewModal('${debt.id}', 'debt')">✕ Rechazar Recibo</button>
            </div>
          ` : ''}
        </div>
        <div class="dual-viewer-audit-meta">
          <strong>Estado:</strong> ${debt.managerAssumed ? 'Asumido por Gerencia General' : 'Pendiente de pago por Asistente Contable'}<br>
          <strong>Prioridad:</strong> ${escapeHtml(debt.priority)} &bull; <strong>Categoría:</strong> ${escapeHtml(debt.category || 'General')}
        </div>
      </div>
    `;
  }

  // Inject content into modal
  const contentArea = document.getElementById('viewerContentArea');
  if (contentArea) {
    contentArea.innerHTML = `
      <div class="dual-viewer-header-summary">
        <div>
          <span style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase; font-weight: 700; letter-spacing: 0.04em;">Expediente de Pago:</span>
          <h3 style="color: var(--text-heading); font-size: 1.15rem; margin-top: 2px;">${escapeHtml(debt.provider)}</h3>
          <p style="font-size: 0.84rem; color: var(--text-muted);">${escapeHtml(debt.concept)}</p>
        </div>
        <div style="display: flex; align-items: center; gap: 14px; flex-wrap: wrap;">
          <div style="text-align: right;">
            <span style="font-size: 0.72rem; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">Monto Liquidado:</span>
            <div style="font-size: 1.35rem; font-weight: 900; color: ${isPaid ? '#10b981' : 'var(--text-heading)'};">
              ${debt.currency || 'S/'} ${formatMoney(debt.amount)}
            </div>
          </div>
          <div>
            ${isPaid ? '<span class="badge-pill green" style="font-size: 0.82rem; padding: 6px 12px;">PAGADO ✓</span>' : '<span class="badge-pill yellow" style="font-size: 0.82rem; padding: 6px 12px;">PENDIENTE</span>'}
          </div>
        </div>
      </div>

      <div class="dual-viewer-grid">
        ${leftColHtml}
        ${rightColHtml}
      </div>
    `;
  }

  openModal('modalDocViewer');
}

function viewReceipts(debtId) {
  openDualDocumentViewer(debtId);
}

function viewPaymentProof(debtId) {
  openDualDocumentViewer(debtId);
}

function displayDocumentViewer({ title, fileName, fileUrl, fileType, meta, extraDetails }) {
  const titleEl = document.getElementById('viewerTitle');
  if (titleEl) {
    titleEl.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
      ${escapeHtml(title)}
    `;
  }

  const contentArea = document.getElementById('viewerContentArea');
  if (contentArea) {
    const isPdf = (fileType && fileType.includes('pdf')) || (fileUrl && fileUrl.endsWith('.pdf'));
    contentArea.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
        <div>
          <span style="font-weight: 700; color: var(--text-heading); font-size: 0.95rem;">${escapeHtml(fileName || 'documento.pdf')}</span>
          <span style="font-size: 0.78rem; color: var(--text-muted); margin-left: 8px;">${meta || ''}</span>
        </div>
        <a href="${fileUrl}" target="_blank" download="${escapeHtml(fileName || 'documento')}" class="btn btn-secondary btn-sm">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          Descargar
        </a>
      </div>
      <div class="document-frame-container">
        ${isPdf ? `<iframe src="${fileUrl}" title="${escapeHtml(fileName || 'documento')}"></iframe>` : `<img src="${fileUrl}" alt="${escapeHtml(fileName || 'documento')}">`}
      </div>
      <div style="margin-top: 14px; font-size: 0.82rem; color: var(--text-muted);">${extraDetails || ''}</div>
    `;
  }

  openModal('modalDocViewer');
}

// ==========================================================================
// OPCIONES DEL POST-IT: EDITAR Y BORRAR CON CONFIRMACIÓN
// ==========================================================================
let currentViewerDebtId = null;

function togglePostitGearMenu(e) {
  if (e) {
    e.stopPropagation();
    e.preventDefault();
  }
  const dropdown = document.getElementById('postitGearDropdown');
  if (dropdown) {
    dropdown.style.display = dropdown.style.display === 'none' ? 'block' : 'none';
  }
}

function openEditPostitModal(debtId) {
  const id = debtId || currentViewerDebtId;
  const debt = state.debts.find(d => d.id === id);
  if (!debt) return;

  const dropdown = document.getElementById('postitGearDropdown');
  if (dropdown) dropdown.style.display = 'none';

  if (debt.status === 'Pagado') {
    showToast('No se puede editar una obligación que ya fue pagada y conciliada.', 'error');
    return;
  }

  document.getElementById('editDebtId').value = debt.id;
  document.getElementById('inpEditProvider').value = debt.provider || '';
  const inpEditCode = document.getElementById('inpEditReceiptCode');
  if (inpEditCode) {
    inpEditCode.value = debt.receiptCode || '';
    inpEditCode.classList.remove('input-error');
  }
  const fbEditCode = document.getElementById('feedbackEditReceiptCode');
  if (fbEditCode) { fbEditCode.style.display = 'none'; fbEditCode.innerHTML = ''; }
  const saveBtn = document.getElementById('btnSaveEditDebt');
  if (saveBtn) saveBtn.disabled = false;
  state.editReceiptCodeValid = true;

  populateLocationSelects();
  document.getElementById('inpEditConcept').value = debt.concept || '';
  document.getElementById('inpEditAmount').value = Number(debt.amount).toFixed(2);
  document.getElementById('inpEditDueDate').value = debt.dueDate || '';
  document.getElementById('inpEditCategory').value = debt.category || 'Servicios Básicos';
  document.getElementById('inpEditPriority').value = debt.priority || 'Media';
  const editBankEl = document.getElementById('inpEditProviderBank');
  if (editBankEl) editBankEl.value = debt.providerBank || '';
  const editAccEl = document.getElementById('inpEditProviderAccount');
  if (editAccEl) editAccEl.value = debt.providerAccount || '';
  onEditDebtCategoryChange(debt.category || '');
  const editLocEl = document.getElementById('inpEditLocation');
  if (editLocEl && debt.locationId) editLocEl.value = debt.locationId;

  openModal('modalEditDebt');
}

async function handleSaveEditDebt(e) {
  e.preventDefault();
  const debtId = document.getElementById('editDebtId').value;
  const provider = document.getElementById('inpEditProvider').value.trim();
  const receiptCode = (document.getElementById('inpEditReceiptCode')?.value || '').trim();
  const concept = document.getElementById('inpEditConcept').value.trim();
  const amount = parseFloat(document.getElementById('inpEditAmount').value);
  const dueDate = document.getElementById('inpEditDueDate').value;
  const category = document.getElementById('inpEditCategory').value;
  const priority = document.getElementById('inpEditPriority').value;

  if (!provider || !receiptCode || isNaN(amount) || amount < 0.10 || amount > 1000000 || !dueDate) {
    showToast('Por favor completa todos los campos obligatorios con valores válidos.', 'error');
    return;
  }

  const codeCheck = validateCodeFormatClient(receiptCode, 3, 40, 'El código de recibo / factura');
  if (!codeCheck.valid) {
    document.getElementById('inpEditReceiptCode')?.classList.add('input-error');
    showToast(codeCheck.message, 'error');
    return;
  }

  if (!isValidAppDate(dueDate, false)) {
    document.getElementById('inpEditDueDate')?.classList.add('input-error');
    showToast('Fecha de vencimiento inválida. Debe ser una fecha calendario real entre 2020 y 2035.', 'error');
    return;
  }

  const locationId = document.getElementById('inpEditLocation')?.value || undefined;
  const providerBank = (document.getElementById('inpEditProviderBank')?.value || '').trim();
  const providerAccount = (document.getElementById('inpEditProviderAccount')?.value || '').trim();

  const payload = {
    provider,
    providerBank,
    providerAccount,
    receiptCode,
    concept: concept || 'Pago de cuentas por pagar',
    amount: Math.round(amount * 100) / 100,
    dueDate,
    category,
    priority,
    locationId
  };

  try {
    const res = await fetch(`/api/debts/${encodeURIComponent(debtId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      closeModal('modalEditDebt');
      closeModal('modalDocViewer');
      showToast('Cambios guardados exitosamente en el Post-it.', 'success');
      await loadData();
    } else {
      const errJson = await res.json().catch(() => ({}));
      showToast(errJson.message || 'No se pudieron guardar los cambios.', 'error');
    }
  } catch {
    showToast('Error de red al conectar con el servidor.', 'error');
  }
}

function openDeletePostitModal(debtId) {
  const id = debtId || currentViewerDebtId;
  const debt = state.debts.find(d => d.id === id);
  if (!debt) return;

  const dropdown = document.getElementById('postitGearDropdown');
  if (dropdown) dropdown.style.display = 'none';

  document.getElementById('deleteDebtId').value = debt.id;
  document.getElementById('deleteDebtProvider').textContent = debt.provider;
  document.getElementById('deleteDebtConcept').textContent = debt.concept;
  document.getElementById('deleteDebtDate').textContent = `Vencimiento: ${formatDate(debt.dueDate)}`;
  document.getElementById('deleteDebtAmount').textContent = `${debt.currency || 'S/'} ${formatMoney(debt.amount)}`;

  openModal('modalConfirmDeleteDebt');
}

async function handleConfirmDeletePostit() {
  const debtId = document.getElementById('deleteDebtId').value;
  if (!debtId) return;

  try {
    const res = await fetch(`/api/debts/${encodeURIComponent(debtId)}`, {
      method: 'DELETE'
    });

    if (res.ok) {
      closeModal('modalConfirmDeleteDebt');
      closeModal('modalDocViewer');
      showToast('Post-it eliminado correctamente.', 'success');
      await loadData();
    } else {
      const errJson = await res.json().catch(() => ({}));
      showToast(errJson.message || 'No se pudo eliminar el Post-it.', 'error');
    }
  } catch {
    showToast('Error de red al conectar con el servidor.', 'error');
  }
}

// ==========================================================================
// MODAL 5: RECURRENTES DEL PRÓXIMO MES
// ==========================================================================
function openRecurringModal() {
  const parts = state.currentMonth.split('-');
  let nextYear = parseInt(parts[0], 10);
  let nextMonth = parseInt(parts[1], 10) + 1;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear++;
  }
  const targetMonthStr = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
  const targetMonthName = MONTH_NAMES[nextMonth - 1];

  const targetDesc = document.getElementById('recurringTargetDesc');
  const btnGenerate = document.getElementById('btnGenerateRecurring');

  if (targetDesc) {
    targetDesc.textContent = `Se programarán las obligaciones recurrentes fijas para ${targetMonthName} ${nextYear}.`;
  }
  if (btnGenerate) {
    btnGenerate.textContent = `Programar para ${targetMonthName} ${nextYear}`;
    btnGenerate.onclick = () => handleGenerateNextMonthRecurring(targetMonthStr);
  }

  const recurringItems = state.debts.filter(d => d.isRecurring);
  const container = document.getElementById('recurringListContainer');
  container.innerHTML = '';

  if (recurringItems.length === 0) {
    container.innerHTML = `
      <p style="color: var(--text-muted); font-size: 0.85rem; text-align: center; padding: 20px;">
        No hay servicios recurrentes marcados en el mes actual.
      </p>
    `;
  } else {
    const map = new Map();
    recurringItems.forEach(item => {
      const key = item.provider + '|' + (item.recurringCategory || item.concept);
      if (!map.has(key)) map.set(key, item);
    });

    map.forEach((item, key) => {
      const card = document.createElement('div');
      card.style.background = 'var(--bg-card-subtle)';
      card.style.padding = '12px 16px';
      card.style.borderRadius = '8px';
      card.style.border = '1px solid var(--border-medium)';
      card.style.display = 'flex';
      card.style.justifyContent = 'space-between';
      card.style.alignItems = 'center';
      card.style.gap = '14px';
      card.style.flexWrap = 'wrap';

      card.innerHTML = `
        <div style="flex: 1; min-width: 180px;">
          <strong style="color: var(--text-heading); font-size: 0.95rem;">${escapeHtml(item.provider)}</strong>
          <div style="font-size: 0.78rem; color: var(--text-muted);">${escapeHtml(item.recurringCategory || item.concept)} &bull; Vence día ${item.dueDate.substring(8, 10)} de cada mes</div>
          <span style="font-size: 0.72rem; color: #0891b2; font-weight: 700;">&#8635; Recurrente Variable (Luz, Agua, Internet, etc.)</span>
        </div>
        <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
          <label style="font-size: 0.72rem; color: var(--text-muted); font-weight: 700;">Importe a programar:</label>
          <div style="display: flex; align-items: center; gap: 4px;">
            <span style="font-size: 0.95rem; font-weight: 800; color: #10b981;">S/</span>
            <input type="number" step="0.01" min="0.01" max="1000000"
              class="form-input recurring-amount-input"
              data-key="${escapeHtml(key)}"
              value="${Number(item.amount).toFixed(2)}"
              style="width: 120px; padding: 6px 10px; font-weight: 800; font-size: 1rem; text-align: right; color: #10b981; border-color: #0891b2;"
              title="Puedes alterar el precio si este mes el recibo varía"
            >
          </div>
        </div>
      `;
      container.appendChild(card);
    });
  }

  openModal('modalRecurring');
}

async function handleGenerateNextMonthRecurring(targetMonthStr) {
  const customAmounts = {};
  document.querySelectorAll('.recurring-amount-input').forEach(input => {
    const k = input.getAttribute('data-key');
    const val = parseFloat(input.value);
    if (k && !isNaN(val) && val > 0 && val <= 1000000) {
      customAmounts[k] = val;
    }
  });

  try {
    const res = await fetch('/api/debts/recurring/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetMonth: targetMonthStr, customAmounts })
    });

    if (res.ok) {
      const json = await res.json();
      showToast(json.message || 'Pagos recurrentes programados.', 'success');
      closeModal('modalRecurring');
      state.currentMonth = targetMonthStr;
      syncMonthSelect();
      loadData();
    } else {
      const errJson = await res.json().catch(() => ({}));
      showToast(errJson.message || 'No se pudieron generar los pagos recurrentes.', 'error');
    }
  } catch {
    showToast('Error de red al conectar con el servidor.', 'error');
  }
}



// ==========================================================================
// HELPERS
// ==========================================================================
function openModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.add('open');
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.classList.remove('open');
}

function formatMoney(num) {
  return (Number(num) || 0).toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function formatDate(isoStr) {
  if (!isoStr) return '-';
  const parts = isoStr.split('-');
  if (parts.length < 3) return isoStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatDateTime(isoStr) {
  if (!isoStr) return '-';
  try {
    const d = new Date(isoStr);
    return d.toLocaleString('es-PE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return isoStr;
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  let icon = '';
  if (type === 'success') {
    icon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>';
  } else if (type === 'error') {
    icon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
  } else {
    icon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
  }

  toast.innerHTML = `${icon}<span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// ==========================================================================
// CONFIGURACIÓN DE TITULAR Y LOCALES AUTORIZADOS (GERENTE)
// ==========================================================================
async function loadCompanyConfig() {
  try {
    const res = await fetch('/api/config');
    if (res.ok) {
      const json = await res.json();
      if (json.data) {
        state.config = json.data;
        updateConfigUI();
      }
    }
  } catch (err) {
    console.warn('Error loading config:', err);
  }
}

function updateConfigUI() {
  const pill = document.getElementById('activeOwnerPill');
  if (pill) {
    const isGerente = state.currentUser?.role === 'gerente';
    pill.innerHTML = isGerente
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right: 4px;"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> Titular: ${escapeHtml(state.config.ownerName)}`
      : `Titular: ${escapeHtml(state.config.ownerName)}`;
  }
  const proofHint = document.getElementById('proofOwnerHint');
  if (proofHint) {
    const docLabel = state.config.ownerDocument ? ` (${state.config.ownerDocument})` : '';
    proofHint.textContent = `Audita automáticamente que el comprobante pertenezca a ${state.config.ownerName}${docLabel} (PDF/OCR/QR) y que no haya sido usado antes.`;
  }
  populateLocationSelects();
}

function populateLocationSelects() {
  const locs = state.config?.locations || [{ id: 'loc-1', name: 'Sede Principal' }];
  ['inpLocation', 'inpEditLocation'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = '';
    locs.forEach(loc => {
      const opt = document.createElement('option');
      opt.value = loc.id;
      opt.textContent = loc.address ? `${loc.name} — ${loc.address}` : loc.name;
      sel.appendChild(opt);
    });
    if (prev && locs.some(l => l.id === prev)) sel.value = prev;
  });
}

function openCompanyConfigModal() {
  if (state.currentUser?.role !== 'gerente') {
    showToast('Solo el Administrador / Gerente puede modificar la configuración del sistema.', 'error');
    return;
  }

  document.getElementById('cfgOwnerName').value = state.config?.ownerName || '';
  document.getElementById('cfgOwnerDocument').value = state.config?.ownerDocument || '';
  document.getElementById('cfgOwnerAliases').value = (state.config?.ownerAliases || []).join(', ');

  const container = document.getElementById('cfgLocationsContainer');
  container.innerHTML = '';
  const locs = state.config?.locations?.length ? state.config.locations : [{ id: 'loc-1', name: 'Sede Principal', address: '', supplies: [] }];
  locs.forEach(loc => addConfigLocationRow(loc));

  // Cargar configuración de correo para envío de PDF
  const es = state.config?.emailSettings || {};
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  setVal('cfgDefaultEmail', es.defaultRecipient || state.currentUser?.email || '');
  setVal('cfgResendKey', '');
  setVal('cfgSmtpHost', es.smtpHost || '');
  setVal('cfgSmtpUser', es.smtpUser || '');
  setVal('cfgSmtpPass', '');

  renderConfigPaymentMethods();
  syncMpConfigUI();

  openModal('modalCompanyConfig');
}

function addConfigLocationRow(loc = null) {
  const container = document.getElementById('cfgLocationsContainer');
  if (!container) return;

  const row = document.createElement('div');
  row.className = 'cfg-location-row';
  row.dataset.locId = loc?.id || `loc-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  row.style.cssText = 'background: var(--bg-card-subtle); border: 1px solid var(--border-medium); border-radius: 8px; padding: 10px 12px; display: grid; grid-template-columns: 1fr 1fr 1fr auto; gap: 8px; align-items: end;';

  row.innerHTML = `
    <div>
      <label class="form-label" style="font-size: 0.72rem;">Nombre del Local<span class="req">*</span></label>
      <input type="text" class="form-input cfg-loc-name" placeholder="Ej. Sede Principal" value="${escapeHtml(loc?.name || '')}" minlength="2" maxlength="80" required>
    </div>
    <div>
      <label class="form-label" style="font-size: 0.72rem;">Dirección (Opcional)</label>
      <input type="text" class="form-input cfg-loc-address" placeholder="Ej. Av. Larco 420" value="${escapeHtml(loc?.address || '')}" maxlength="150">
    </div>
    <div>
      <label class="form-label" style="font-size: 0.72rem;">N° Suministros (comas)</label>
      <input type="text" class="form-input cfg-loc-supplies" placeholder="Ej. 1029384, 554433" value="${escapeHtml((loc?.supplies || []).join(', '))}">
    </div>
    <button type="button" class="btn btn-danger btn-sm" style="padding: 8px 10px;" onclick="removeConfigLocationRow(this)" title="Quitar local">&times;</button>
  `;
  container.appendChild(row);
}

function removeConfigLocationRow(btn) {
  const container = document.getElementById('cfgLocationsContainer');
  if (!container) return;
  if (container.querySelectorAll('.cfg-location-row').length <= 1) {
    showToast('Debe existir al menos un local o sede autorizada.', 'error');
    return;
  }
  btn.closest('.cfg-location-row')?.remove();
}

async function handleSaveCompanyConfig(e) {
  e.preventDefault();
  const ownerName = document.getElementById('cfgOwnerName').value.trim();
  const ownerDocument = document.getElementById('cfgOwnerDocument').value.trim();
  const ownerAliases = document.getElementById('cfgOwnerAliases').value
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  const locations = [];
  document.querySelectorAll('#cfgLocationsContainer .cfg-location-row').forEach(row => {
    const name = row.querySelector('.cfg-loc-name')?.value.trim() || '';
    const address = row.querySelector('.cfg-loc-address')?.value.trim() || '';
    const supplies = (row.querySelector('.cfg-loc-supplies')?.value || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (name) {
      locations.push({ id: row.dataset.locId, name, address, supplies });
    }
  });

  if (!ownerName || ownerName.length < 3) {
    showToast('Ingresa el nombre o razón social del titular autorizado (mín. 3 caracteres).', 'error');
    return;
  }
  if (locations.length === 0) {
    showToast('Debes registrar al menos 1 local autorizado.', 'error');
    return;
  }

  const emailSettings = {
    defaultRecipient: (document.getElementById('cfgDefaultEmail')?.value || '').trim(),
    resendApiKey: (document.getElementById('cfgResendKey')?.value || '').trim(),
    smtpHost: (document.getElementById('cfgSmtpHost')?.value || '').trim(),
    smtpPort: 465,
    smtpUser: (document.getElementById('cfgSmtpUser')?.value || '').trim(),
    smtpPass: document.getElementById('cfgSmtpPass')?.value || ''
  };

  const mpSettings = {
    env: document.getElementById('cfgMpEnv')?.value || 'sandbox',
    currency: document.getElementById('cfgMpCurrency')?.value || 'PEN',
    publicKey: (document.getElementById('cfgMpPublicKey')?.value || '').trim(),
    accessToken: (document.getElementById('cfgMpAccessToken')?.value || '').trim()
  };

  try {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerName, ownerDocument, ownerAliases, locations, emailSettings, mpSettings })
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.data) {
      state.config = json.data;
      updateConfigUI();
      closeModal('modalCompanyConfig');
      showToast(json.message || 'Configuración actualizada correctamente.', 'success');
    } else {
      showToast(json.message || 'No se pudo guardar la configuración.', 'error');
    }
  } catch {
    showToast('Error de red al guardar la configuración.', 'error');
  }
}

// ==========================================================================
// REVISIÓN DE GERENCIA (OPCIÓN B: APROBAR O RECHAZAR DOCUMENTOS POCO LEGIBLES)
// ==========================================================================
async function handleReviewDecision(debtId, decision, target = 'debt', note = '') {
  if (state.currentUser?.role !== 'gerente') {
    showToast('Solo el Gerente General puede aprobar o rechazar documentos en revisión.', 'error');
    return;
  }
  try {
    const res = await fetch(`/api/debts/${encodeURIComponent(debtId)}/review`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, target, note })
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      showToast(json.message || 'Decisión de Gerencia registrada.', 'success');
      closeModal('modalRejectReview');
      closeModal('modalDocViewer');
      await loadData();
    } else {
      showToast(json.message || 'No se pudo procesar la revisión.', 'error');
    }
  } catch {
    showToast('Error de red al registrar la decisión de Gerencia.', 'error');
  }
}

function openRejectReviewModal(debtId, target = 'debt') {
  if (state.currentUser?.role !== 'gerente') {
    showToast('Solo el Gerente General puede rechazar documentos en revisión.', 'error');
    return;
  }
  const debt = state.debts.find(d => d.id === debtId);
  if (!debt) return;

  document.getElementById('rejectDebtId').value = debtId;
  document.getElementById('rejectTarget').value = target;
  document.getElementById('inpRejectReason').value = '';
  const infoEl = document.getElementById('rejectInfoText');
  if (infoEl) {
    infoEl.innerHTML = target === 'payment'
      ? `Vas a rechazar el <strong>comprobante de pago</strong> de <strong>${escapeHtml(debt.provider)}</strong> (${debt.currency || 'S/'} ${formatMoney(debt.amount)}). La deuda volverá a estado <strong>Pendiente</strong> para que el asistente cargue un comprobante válido.`
      : `Vas a rechazar el recibo de <strong>${escapeHtml(debt.provider)}</strong> (${debt.currency || 'S/'} ${formatMoney(debt.amount)}). Esta obligación quedará <strong>Rechazada</strong> y no podrá pagarse.`;
  }
  openModal('modalRejectReview');
}

async function handleConfirmRejectReview(e) {
  e.preventDefault();
  const debtId = document.getElementById('rejectDebtId').value;
  const target = document.getElementById('rejectTarget').value || 'debt';
  const reason = (document.getElementById('inpRejectReason')?.value || '').trim();
  if (reason.length < 5) {
    showToast('Indica el motivo del rechazo (mínimo 5 caracteres).', 'error');
    return;
  }
  await handleReviewDecision(debtId, 'reject', target, reason);
}

// ==========================================================================
// VALIDACIÓN EN TIEMPO REAL DE CUENTAS BANCARIAS Y CCI DEL PERÚ (SBS / BCRP)
// ==========================================================================
const CLIENT_PERU_CCI_BANKS = {
  '002': 'BCP (Banco de Crédito del Perú)',
  '003': 'Interbank',
  '007': 'Citibank',
  '009': 'Scotiabank Perú',
  '011': 'BBVA Perú',
  '018': 'Banco de la Nación',
  '023': 'Banco de Comercio',
  '035': 'Banco Pichincha',
  '038': 'BanBif',
  '049': 'MiBanco',
  '053': 'Banco GNB',
  '054': 'Banco Falabella',
  '055': 'Banco Ripley',
  '056': 'Banco Santander Perú',
  '058': 'Alfin Banco'
};

const CLIENT_PERU_LOCAL_LENGTHS = {
  'BCP (Banco de Crédito del Perú)': [13, 14],
  'BBVA Perú': [18],
  'Interbank': [13],
  'Scotiabank Perú': [10],
  'Banco de la Nación': [11],
  'BanBif': [12]
};

function validateProviderAccountRealtime(inputId, bankSelectId, feedbackId) {
  const input = document.getElementById(inputId);
  const bankSel = document.getElementById(bankSelectId);
  const fb = document.getElementById(feedbackId);
  if (!input || !fb) return true;

  const raw = (input.value || '').trim();
  const bank = (bankSel?.value || '').trim();
  if (!raw) {
    input.classList.remove('input-error');
    fb.style.display = 'none';
    fb.innerHTML = '';
    return true;
  }

  const showErr = (msg) => {
    input.classList.add('input-error');
    fb.className = 'ref-validation-feedback error';
    fb.style.display = 'block';
    fb.innerHTML = `⛔ ${escapeHtml(msg)}`;
    return false;
  };

  if (!/^[0-9\-\s]+$/.test(raw)) {
    return showErr('Solo se permiten números, guiones o espacios.');
  }
  const digits = raw.replace(/\D/g, '');
  if (/^(\d)\1+$/.test(digits)) {
    return showErr('Cuenta inválida: dígitos repetidos ficticios.');
  }
  if (digits.length >= 8 && ('012345678901234567890123456789'.includes(digits) || '987654321098765432109876543210'.includes(digits))) {
    return showErr('Cuenta inválida: secuencia numérica ficticia.');
  }

  if (digits.length === 20) {
    const prefix = digits.slice(0, 3);
    let detected = CLIENT_PERU_CCI_BANKS[prefix] || '';
    if (!detected && Number(prefix) >= 800 && Number(prefix) <= 899) detected = 'Caja Municipal / Rural';
    if (!detected) {
      return showErr(`CCI inválido: código de banco '${prefix}' no existe en Perú (ej. 002 BCP, 003 Interbank, 009 Scotiabank, 011 BBVA, 018 BN).`);
    }
    if (bankSel && !bank) {
      for (let i = 0; i < bankSel.options.length; i++) {
        if (bankSel.options[i].value === detected) {
          bankSel.selectedIndex = i;
          break;
        }
      }
    } else if (bank && bank !== 'Otro Banco' && detected !== 'Caja Municipal / Rural') {
      if (!bank.toLowerCase().includes(detected.toLowerCase().split(' ')[0]) && !detected.toLowerCase().includes(bank.toLowerCase().split(' ')[0])) {
        return showErr(`El CCI '${prefix}...' pertenece a ${detected}, pero elegiste ${bank}.`);
      }
    }
    input.classList.remove('input-error');
    fb.className = 'ref-validation-feedback valid';
    fb.style.display = 'block';
    fb.innerHTML = `✓ CCI válido (20 dígitos) — Entidad detectada: <strong>${escapeHtml(detected)}</strong>.`;
    return true;
  }

  if (digits.length < 10 || digits.length > 18) {
    return showErr(`Formato inválido (${digits.length} dígitos): usa cuenta local (10–18 díg.) o CCI peruano (20 díg.).`);
  }

  if (bank && CLIENT_PERU_LOCAL_LENGTHS[bank] && !CLIENT_PERU_LOCAL_LENGTHS[bank].includes(digits.length)) {
    return showErr(`Para ${bank}, la cuenta local debe tener ${CLIENT_PERU_LOCAL_LENGTHS[bank].join(' o ')} dígitos (tienes ${digits.length}) o CCI de 20 dígitos.`);
  }

  input.classList.remove('input-error');
  fb.className = 'ref-validation-feedback valid';
  fb.style.display = 'block';
  fb.innerHTML = `✓ Cuenta local con formato válido (${digits.length} dígitos${bank ? ` — ${escapeHtml(bank)}` : ''}).`;
  return true;
}

// ==========================================================================
// GESTIÓN DE TARJETAS CORPORATIVAS (ADMINISTRADOR) + DEMO 12 MESES
// ==========================================================================
function fillSampleCardForm() {
  const brandEl = document.getElementById('newPmBrand');
  const typeEl = document.getElementById('newPmCardType');
  const labelEl = document.getElementById('newPmLabel');
  const idEl = document.getElementById('newPmIdentifier');
  const expEl = document.getElementById('newPmExpiry');
  const balEl = document.getElementById('newPmBalance');

  if (typeEl) typeEl.value = 'Débito';
  if (brandEl) brandEl.value = 'Visa';
  if (labelEl) labelEl.value = 'Visa Empresarial Interbank';
  if (idEl) idEl.value = '4532015112830366'; // Número válido Luhn de prueba
  if (expEl) expEl.value = '09/29';
  if (balEl) balEl.value = '15000';
  showToast('Datos de tarjeta de prueba completados (pasa validación Luhn). Pulsa "+ Guardar Tarjeta".', 'info');
}

function renderConfigPaymentMethods() {
  const container = document.getElementById('cfgPaymentMethodsList');
  if (!container) return;

  const list = state.config?.paymentMethods || [];
  if (list.length === 0) {
    container.innerHTML = `<p style="font-size: 0.8rem; color: var(--text-muted); padding: 8px 0;">Aún no hay tarjetas corporativas registradas.</p>`;
    return;
  }

  container.innerHTML = list.map(pm => {
    const kindText = `Tarjeta ${pm.cardType || 'Débito'} (${pm.brand})`;
    const isActive = pm.active !== false;
    return `
      <div class="direct-pm-card ${!isActive ? 'disabled-pm' : ''}" style="cursor: default;">
        <div class="direct-pm-meta">
          <span class="direct-pm-title">💳 ${escapeHtml(pm.label)} ${isActive ? '<span class="badge-pill green" style="font-size: 0.66rem; padding: 1px 6px;">Activa</span>' : '<span class="badge-pill red" style="font-size: 0.66rem; padding: 1px 6px;">Inactiva</span>'}</span>
          <span class="direct-pm-sub">${escapeHtml(kindText)} &bull; ${escapeHtml(pm.identifier)}${pm.expiry ? ` &bull; Vence ${escapeHtml(pm.expiry)}` : ''} &bull; Saldo: <strong style="color: #10b981;">S/ ${formatMoney(pm.balance)}</strong></span>
        </div>
        <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="handleTopUpCard('${escapeHtml(pm.id)}', ${Number(pm.balance) || 0})" title="Agregar S/ 5,000 al saldo disponible">
            + S/ 5,000
          </button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="handleTogglePaymentMethod('${escapeHtml(pm.id)}', ${!isActive})">
            ${isActive ? 'Desactivar' : 'Activar'}
          </button>
          <button type="button" class="btn btn-danger btn-sm" onclick="handleDeletePaymentMethod('${escapeHtml(pm.id)}')" title="Eliminar tarjeta">&times;</button>
        </div>
      </div>
    `;
  }).join('');
}

async function handleTopUpCard(pmId, currentBalance) {
  const nextBalance = Math.round((Number(currentBalance || 0) + 5000) * 100) / 100;
  try {
    const res = await fetch(`/api/payment-methods/${encodeURIComponent(pmId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ balance: nextBalance })
    });
    if (res.ok) {
      await loadCompanyConfig();
      renderConfigPaymentMethods();
      showToast(`Saldo recargado correctamente. Nuevo saldo: S/ ${formatMoney(nextBalance)}.`, 'success');
    }
  } catch {
    showToast('Error al recargar saldo de la tarjeta.', 'error');
  }
}

async function handleAddPaymentMethod() {
  const kind = 'card';
  const brand = (document.getElementById('newPmBrand')?.value || 'Visa').trim();
  const cardType = document.getElementById('newPmCardType')?.value || 'Débito';
  const label = (document.getElementById('newPmLabel')?.value || '').trim();
  const identifier = (document.getElementById('newPmIdentifier')?.value || '').trim();
  const expiry = (document.getElementById('newPmExpiry')?.value || '08/29').trim();
  const balance = parseFloat(document.getElementById('newPmBalance')?.value || '15000');

  if (!brand || label.length < 2 || identifier.length < 4) {
    showToast('Completa marca, alias de la tarjeta (mín. 2 caracteres) y número o últimos 4 dígitos.', 'error');
    return;
  }

  try {
    const res = await fetch('/api/payment-methods', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, brand, cardType, label, identifier, expiry, balance: isNaN(balance) ? 15000 : balance })
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.data) {
      await loadCompanyConfig();
      renderConfigPaymentMethods();
      document.getElementById('newPmLabel').value = '';
      document.getElementById('newPmIdentifier').value = '';
      showToast(json.message || 'Tarjeta corporativa guardada.', 'success');
    } else {
      showToast(json.message || 'No se pudo agregar la tarjeta.', 'error');
    }
  } catch {
    showToast('Error de red al guardar la tarjeta.', 'error');
  }
}

async function handleTogglePaymentMethod(pmId, nextActive) {
  try {
    const res = await fetch(`/api/payment-methods/${encodeURIComponent(pmId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: nextActive })
    });
    if (res.ok) {
      await loadCompanyConfig();
      renderConfigPaymentMethods();
      showToast(`Medio de pago ${nextActive ? 'activado' : 'desactivado'}.`, 'info');
    }
  } catch {
    showToast('Error al actualizar el medio de pago.', 'error');
  }
}

async function handleDeletePaymentMethod(pmId) {
  try {
    const res = await fetch(`/api/payment-methods/${encodeURIComponent(pmId)}`, { method: 'DELETE' });
    if (res.ok) {
      await loadCompanyConfig();
      renderConfigPaymentMethods();
      showToast('Medio de pago eliminado.', 'info');
    }
  } catch {
    showToast('Error al eliminar el medio de pago.', 'error');
  }
}

async function handleSeedDemoData() {
  try {
    const res = await fetch('/api/debts/seed-demo', { method: 'POST' });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      state.currentMonth = getTodayStr().slice(0, 7);
      state.drillMonth = null;
      closeAnalyticsDrillDown();
      closeModal('modalCompanyConfig');
      await loadData();
      showToast(json.message || 'Datos de demostración (12 meses) cargados.', 'success');
      checkAndTriggerDueTodayNotification(true);
    } else {
      showToast(json.message || 'No se pudieron cargar los datos de prueba.', 'error');
    }
  } catch {
    showToast('Error de red al cargar datos de prueba.', 'error');
  }
}

async function handleClearAllData() {
  if (!confirm('¿Deseas limpiar todas las deudas registradas en el sistema?')) return;
  try {
    const res = await fetch('/api/debts/clear-all', { method: 'POST' });
    if (res.ok) {
      state.drillMonth = null;
      closeAnalyticsDrillDown();
      closeModal('modalCompanyConfig');
      await loadData();
      showToast('Todas las deudas fueron limpiadas.', 'info');
    }
  } catch {
    showToast('Error al limpiar datos.', 'error');
  }
}

// ==========================================================================
// NOTIFICACIONES NATIVAS EN WINDOWS / DISPOSITIVO (WEB PUSH REAL VAPID + SW)
// Funciona incluso con la pestaña cerrada sin entrar al sistema ni al correo
// ==========================================================================
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function ensureWebPushSubscription(interactive = false) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { ok: false, reason: 'unsupported' };
  }

  if (Notification.permission === 'denied') {
    return { ok: false, reason: 'denied' };
  }

  if (Notification.permission !== 'granted') {
    if (!interactive) return { ok: false, reason: 'default' };
    const perm = await Notification.requestPermission();
    updateDeviceNotifyButton();
    if (perm !== 'granted') return { ok: false, reason: perm };
  }

  try {
    let reg = state.swRegistration;
    if (!reg) {
      reg = await navigator.serviceWorker.register('/sw.js');
      state.swRegistration = reg;
    }
    reg = await navigator.serviceWorker.ready;
    state.swRegistration = reg;

    const keyRes = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
    const keyJson = await keyRes.json().catch(() => ({}));
    if (!keyRes.ok || !keyJson.publicKey) {
      return { ok: false, reason: 'no_vapid_key' };
    }

    const appServerKey = urlBase64ToUint8Array(keyJson.publicKey);
    let sub = await reg.pushManager.getSubscription();

    // Si ya existe una suscripción con otra llave VAPID (ej. reinicio de Render), renovarla
    if (sub && sub.options && sub.options.applicationServerKey) {
      const curKey = new Uint8Array(sub.options.applicationServerKey);
      const same = curKey.length === appServerKey.length && curKey.every((b, i) => b === appServerKey[i]);
      if (!same) {
        try { await sub.unsubscribe(); } catch {}
        sub = null;
      }
    }

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey
      });
    }

    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        userRole: state.currentUser?.role || 'gerente'
      })
    });
    const saveJson = await saveRes.json().catch(() => ({}));
    if (!saveRes.ok) {
      return { ok: false, reason: saveJson.message || 'subscribe_failed' };
    }

    state.pushSubscribed = true;
    state.pushSubscriberCount = saveJson.subscriberCount || 1;
    updateDeviceNotifyButton();
    return { ok: true, subscription: sub, subscriberCount: state.pushSubscriberCount };
  } catch (err) {
    console.warn('Web Push subscription error:', err);
    return { ok: false, reason: err?.message || 'push_error' };
  }
}

async function initDeviceNotifications() {
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      state.swRegistration = reg;
      if ('periodicSync' in reg) {
        try {
          await reg.periodicSync.register('paycontrol-due-check', { minInterval: 60 * 60 * 1000 });
        } catch {}
      }
      if ('Notification' in window && Notification.permission === 'granted') {
        ensureWebPushSubscription(false).then(() => updateDeviceNotifyButton()).catch(() => {});
      }
    } catch (err) {
      console.warn('Service Worker registration skipped:', err);
    }
  }
  updateDeviceNotifyButton();

  // Comprobar periódicamente cada 60 segundos si hay deudas que vencen HOY
  setInterval(() => {
    if (state.currentUser) {
      checkAndTriggerDueTodayNotification(false);
    }
  }, 60000);
}

function updateDeviceNotifyButton() {
  const btn = document.getElementById('btnDeviceNotify');
  const label = document.getElementById('deviceNotifyLabel');
  if (!btn || !label) return;

  btn.classList.remove('btn-notify-active', 'btn-notify-alert');
  if (!('Notification' in window)) {
    label.textContent = 'Alertas no soportadas';
    return;
  }

  if (Notification.permission === 'granted') {
    const overdueCount = Number(state.overdueCount || 0);
    const dueTodayCount = Number(state.dueTodayCount || 0);
    const pendingCount = Number(state.pendingAlertCount || 0);
    if (overdueCount > 0 && dueTodayCount > 0) {
      btn.classList.add('btn-notify-alert');
      label.textContent = `🚨 ${overdueCount} atrasada${overdueCount > 1 ? 's' : ''} • ${dueTodayCount} hoy`;
    } else if (overdueCount > 0) {
      btn.classList.add('btn-notify-alert');
      label.textContent = `🚨 ${overdueCount} atrasada${overdueCount > 1 ? 's' : ''}`;
    } else if (dueTodayCount > 0) {
      btn.classList.add('btn-notify-alert');
      label.textContent = `🔔 ${dueTodayCount} vence${dueTodayCount > 1 ? 'n' : ''} HOY`;
    } else if (pendingCount > 0) {
      btn.classList.add('btn-notify-active');
      label.textContent = `📋 ${pendingCount} pendiente${pendingCount > 1 ? 's' : ''}`;
    } else {
      btn.classList.add('btn-notify-active');
      label.textContent = state.pushSubscribed ? 'Push Windows Activo ✓' : 'Alertas Activas ✓';
    }
  } else if (Notification.permission === 'denied') {
    label.textContent = 'Alertas Bloqueadas';
  } else {
    const urgent = Number(state.overdueCount || 0) + Number(state.dueTodayCount || 0);
    label.textContent = urgent > 0
      ? `Activar Alerta (${urgent} urgente${urgent > 1 ? 's' : ''})`
      : 'Alertas Windows';
  }
}

async function refreshDevicePushModalUI() {
  const statusText = document.getElementById('pushModalStatusText');
  const statusBadge = document.getElementById('pushModalStatusBadge');
  const dueBox = document.getElementById('pushModalDueSummary');
  const btnSub = document.getElementById('btnPushSubscribe');

  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    if (statusText) statusText.textContent = 'Este navegador no soporta Web Push.';
    if (statusBadge) { statusBadge.className = 'badge-pill red'; statusBadge.textContent = 'No soportado'; }
    return;
  }

  const perm = Notification.permission;
  if (perm === 'denied') {
    if (statusText) statusText.textContent = 'Permiso bloqueado en el navegador (habilítalo en el candado de la URL).';
    if (statusBadge) { statusBadge.className = 'badge-pill red'; statusBadge.textContent = 'Bloqueado'; }
  } else if (perm === 'granted' && state.pushSubscribed) {
    if (statusText) statusText.textContent = 'Conectado al Centro de Notificaciones de Windows (funciona con la pestaña cerrada).';
    if (statusBadge) { statusBadge.className = 'badge-pill green'; statusBadge.textContent = 'Push Activo ✓'; }
    if (btnSub) btnSub.textContent = '🔄 Renovar Suscripción Push de este Dispositivo';
  } else if (perm === 'granted') {
    if (statusText) statusText.textContent = 'Permiso concedido — pulsa Activar para registrar este dispositivo en Web Push.';
    if (statusBadge) { statusBadge.className = 'badge-pill amber'; statusBadge.textContent = 'Falta suscribir'; }
    if (btnSub) btnSub.textContent = '🔔 Activar Notificaciones Push en este Dispositivo';
  } else {
    if (statusText) statusText.textContent = 'Aún no activado en este navegador.';
    if (statusBadge) { statusBadge.className = 'badge-pill amber'; statusBadge.textContent = 'Inactivo'; }
    if (btnSub) btnSub.textContent = '🔔 Activar Notificaciones Push en este Dispositivo';
  }

  try {
    const res = await fetch('/api/debts/due-today', { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    const dueToday = Array.isArray(json.data) ? json.data : [];
    const overdue = Array.isArray(json.overdue) ? json.overdue : [];
    const allPending = Array.isArray(json.allPending) ? json.allPending : [...overdue, ...dueToday];
    state.dueTodayCount = dueToday.length;
    state.overdueCount = overdue.length;
    state.pendingAlertCount = allPending.length;
    updateDeviceNotifyButton();
    if (dueBox) {
      const parts = [];
      if (overdue.length > 0) {
        const totOv = overdue.reduce((a, d) => a + (Number(d.amount) || 0), 0);
        parts.push(`🚨 <strong>${overdue.length} atrasada(s)</strong> (S/ ${formatMoney(totOv)}): ${overdue.slice(0, 3).map(d => `${escapeHtml(d.provider)} [${escapeHtml(d.dueDate)}]`).join(', ')}`);
      }
      if (dueToday.length > 0) {
        const totToday = dueToday.reduce((a, d) => a + (Number(d.amount) || 0), 0);
        parts.push(`⚠️ <strong>${dueToday.length} vence(n) HOY (${escapeHtml(json.today || '')})</strong> (S/ ${formatMoney(totToday)}): ${dueToday.slice(0, 3).map(d => escapeHtml(d.provider)).join(', ')}`);
      }
      const upcomingCount = Math.max(0, allPending.length - overdue.length - dueToday.length);
      if (upcomingCount > 0) {
        parts.push(`📋 <strong>${upcomingCount} pendiente(s) próxima(s)</strong> por pagar.`);
      }
      if (parts.length > 0) {
        dueBox.innerHTML = parts.join('<br>');
      } else {
        dueBox.innerHTML = `✅ Hoy (${escapeHtml(json.today || '')}) no tienes deudas atrasadas ni pendientes. Si haces una prueba, llegará una notificación nativa de confirmación a Windows.`;
      }
    }
  } catch {}
}

async function handleDeviceNotifyClick() {
  openModal('modalDevicePush');
  if ('Notification' in window && Notification.permission === 'granted' && !state.pushSubscribed) {
    await ensureWebPushSubscription(false);
  }
  await refreshDevicePushModalUI();
}

async function handleActivateWebPush() {
  const btn = document.getElementById('btnPushSubscribe');
  if (btn) { btn.disabled = true; btn.textContent = 'Activando Web Push en Windows...'; }
  try {
    const res = await ensureWebPushSubscription(true);
    if (res.ok) {
      showToast('¡Web Push activado! Tu PC ya recibirá notificaciones nativas en Windows incluso con la pestaña cerrada.', 'success');
    } else if (res.reason === 'denied') {
      showToast('Notificaciones bloqueadas: haz clic en el candado junto a la URL y permite Notificaciones.', 'error');
    } else {
      showToast(`No se pudo activar Web Push (${res.reason}). Asegúrate de usar HTTPS (Render) o localhost en Chrome/Edge/Opera.`, 'error');
    }
  } finally {
    if (btn) btn.disabled = false;
    await refreshDevicePushModalUI();
  }
}

async function handleTriggerServerWebPush(delaySeconds = 0) {
  // Asegurar que el dispositivo esté suscrito primero
  if (!state.pushSubscribed) {
    const subRes = await ensureWebPushSubscription(true);
    await refreshDevicePushModalUI();
    if (!subRes.ok) {
      showToast('Primero permite y activa las notificaciones Push en este navegador.', 'error');
      return;
    }
  }

  const btnId = delaySeconds > 0 ? 'btnPushSendDelay' : 'btnPushSendNow';
  const btn = document.getElementById(btnId);
  const origText = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = delaySeconds > 0 ? 'Programando...' : 'Enviando Push...'; }

  try {
    const res = await fetch('/api/push/send-due-today', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true, delaySeconds })
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.success) {
      if (json.scheduled) {
        showToast(json.message, 'success');
      } else if (json.sent > 0) {
        showToast(`✅ ${json.message} Revisa tu Centro de Notificaciones de Windows.`, 'success');
      } else {
        // Respaldo local directo vía Service Worker si el Push Service del navegador rechazó la entrega
        const fired = await checkAndTriggerDueTodayNotification(true);
        if (!fired) {
          await sendOsDeviceNotification(
            '🔔 PayControl: Alerta de Windows',
            'Notificación nativa emitida en tu dispositivo.',
            `paycontrol-fallback-${Date.now()}`
          );
        }
        showToast('Notificación enviada al dispositivo. Si no apareció en Windows, verifica "No molestar" en Windows.', 'info');
      }
    } else {
      showToast(json.message || 'No se pudo enviar la notificación Push.', 'error');
    }
  } catch {
    showToast('Error de red al solicitar envío Web Push.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origText; }
  }
}

async function checkAndTriggerDueTodayNotification(forceNotify = false) {
  try {
    const res = await fetch('/api/debts/due-today', { cache: 'no-store' });
    if (!res.ok) return false;
    const json = await res.json();
    const dueToday = Array.isArray(json.data) ? json.data : [];
    const overdue = Array.isArray(json.overdue) ? json.overdue : [];
    const allPending = Array.isArray(json.allPending) ? json.allPending : [...overdue, ...dueToday];
    const urgent = [...overdue, ...dueToday];

    state.dueTodayCount = dueToday.length;
    state.overdueCount = overdue.length;
    state.pendingAlertCount = allPending.length;
    updateDeviceNotifyButton();

    const targetList = urgent.length > 0 ? urgent : allPending;
    if (targetList.length === 0) return false;

    const notifyKey = `${json.today}:${targetList.map(d => d.id).sort().join(',')}`;
    if (!forceNotify && state.lastNotifiedKey === notifyKey) {
      return false;
    }

    const totalUrgent = urgent.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    const totalPending = allPending.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    let title = '';
    let body = '';

    if (overdue.length > 0 && dueToday.length > 0) {
      title = `🚨 ${overdue.length} deuda(s) ATRASADA(S) y ${dueToday.length} vence(n) HOY`;
      body = `Urgente: S/ ${formatMoney(totalUrgent)} — ${urgent.slice(0, 3).map(d => `${d.provider} (S/ ${formatMoney(d.amount)})`).join(' • ')}`;
    } else if (overdue.length > 0) {
      title = overdue.length === 1
        ? `🚨 Deuda ATRASADA: ${overdue[0].provider}`
        : `🚨 ${overdue.length} deudas ATRASADAS (S/ ${formatMoney(totalUrgent)})`;
      body = overdue.length === 1
        ? `Venció el ${overdue[0].dueDate} • S/ ${formatMoney(overdue[0].amount)} — ${overdue[0].concept || 'Pendiente de pago'}`
        : overdue.slice(0, 3).map(d => `• ${d.provider} (venc. ${d.dueDate}): S/ ${formatMoney(d.amount)}`).join('\n');
    } else if (dueToday.length > 0) {
      title = dueToday.length === 1
        ? `⚠️ Deuda vence HOY: ${dueToday[0].provider}`
        : `⚠️ ${dueToday.length} deudas vencen HOY (S/ ${formatMoney(totalUrgent)})`;
      body = dueToday.length === 1
        ? `Importe: S/ ${formatMoney(dueToday[0].amount)} — ${dueToday[0].concept || 'Pago pendiente hoy'}`
        : dueToday.slice(0, 3).map(d => `• ${d.provider}: S/ ${formatMoney(d.amount)}`).join('\n');
    } else {
      title = `📋 ${allPending.length} deuda(s) pendiente(s) por pagar`;
      body = `Total pendiente: S/ ${formatMoney(totalPending)} — ${allPending.slice(0, 3).map(d => `${d.provider} (venc. ${d.dueDate})`).join(' • ')}`;
    }

    state.lastNotifiedKey = notifyKey;

    // Mostrar siempre resumen visible al entrar (tanto Asistente como Gerente)
    if (forceNotify) {
      showToast(`${title}: ${body.replace(/\n/g, ' ')}`, overdue.length > 0 ? 'error' : 'info');
    }

    // Disparar notificación nativa de Windows si tiene permiso concedido (con tag único al entrar para que siempre aparezca en el Centro de Notificaciones)
    if ('Notification' in window && Notification.permission === 'granted') {
      const notifTag = forceNotify ? `paycontrol-entry-${Date.now()}` : `paycontrol-due-${json.today}`;
      await sendOsDeviceNotification(title, body, notifTag);
      return true;
    }
    return true;
  } catch {
    return false;
  }
}

async function sendOsDeviceNotification(title, body, tag) {
  try {
    if (state.swRegistration && typeof state.swRegistration.showNotification === 'function') {
      await state.swRegistration.showNotification(title, {
        body,
        icon: '/assets/logo.jpg',
        badge: '/assets/logo.jpg',
        tag: tag || 'paycontrol-due-today',
        renotify: true,
        requireInteraction: true,
        data: { url: '/' }
      });
      return;
    }
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, {
        body,
        icon: '/assets/logo.jpg',
        tag: tag || 'paycontrol-due-today'
      });
    }
  } catch (err) {
    console.warn('Notification display error:', err);
  }
}

// ==========================================================================
// ANALÍTICA ADMINISTRADOR: GRÁFICO DINÁMICO 12 MESES + NIVEL 2 DRILL-DOWN (Chart.js)
// Montos 100% EXACTOS sin redondeo ni abreviaciones (siempre S/ X,XXX.XX)
// ==========================================================================
let yearlyChartInstance = null;
let drillBarChartInstance = null;
let drillDoughnutChartInstance = null;
let analyticsChartType = 'stacked'; // 'stacked' | 'bar' | 'line'
let drillDoughnutMode = 'category'; // 'category' | 'status'
let currentDrillReportData = null;

function sumExactMoney(list) {
  return list.reduce((acc, item) => acc + Math.round((Number(item.amount) || 0) * 100), 0) / 100;
}

function setAnalyticsChartType(type) {
  analyticsChartType = ['stacked', 'bar', 'line'].includes(type) ? type : 'stacked';
  const map = {
    stacked: 'btnChartTypeStacked',
    bar: 'btnChartTypeBar',
    line: 'btnChartTypeLine'
  };
  Object.entries(map).forEach(([k, id]) => {
    const btn = document.getElementById(id);
    if (btn) btn.classList.toggle('active', k === analyticsChartType);
  });
  if (state.yearlyAnalytics) {
    renderYearlyChart(state.yearlyAnalytics);
  }
}

function onAnalyticsFilterChange() {
  loadYearlyAnalytics();
  if (state.drillMonth) {
    openAnalyticsDrillDown(state.drillMonth);
  }
}

function setDrillDoughnutMode(mode) {
  drillDoughnutMode = mode === 'status' ? 'status' : 'category';
  const btnCat = document.getElementById('btnDrillDoughnutCat');
  const btnSt = document.getElementById('btnDrillDoughnutStatus');
  if (btnCat) btnCat.classList.toggle('active', drillDoughnutMode === 'category');
  if (btnSt) btnSt.classList.toggle('active', drillDoughnutMode === 'status');
  if (currentDrillReportData) {
    renderDrillDoughnutChart(currentDrillReportData);
  }
}

function navigateDrillMonth(delta) {
  if (!state.drillMonth || !state.yearlyAnalytics || !Array.isArray(state.yearlyAnalytics.months)) return;
  const idx = state.yearlyAnalytics.months.findIndex(m => m.month === state.drillMonth);
  if (idx === -1) return;
  const nextIdx = idx + delta;
  if (nextIdx >= 0 && nextIdx < state.yearlyAnalytics.months.length) {
    openAnalyticsDrillDown(state.yearlyAnalytics.months[nextIdx].month);
  }
}

async function loadYearlyAnalytics() {
  if (state.currentUser?.role !== 'gerente') return;
  try {
    const statusVal = document.getElementById('analyticsStatusFilter')?.value || 'all';
    const catVal = document.getElementById('analyticsCategoryFilter')?.value || 'all';
    const params = new URLSearchParams();
    if (statusVal && statusVal !== 'all') params.set('status', statusVal);
    if (catVal && catVal !== 'all') params.set('category', catVal);
    const qs = params.toString();
    const res = await fetch(`/api/analytics/yearly${qs ? '?' + qs : ''}`, { cache: 'no-store' });
    if (!res.ok) return;
    const json = await res.json();
    state.yearlyAnalytics = json;

    // Actualizar opciones del filtro de categorías conservando la selección actual
    const catSel = document.getElementById('analyticsCategoryFilter');
    if (catSel && Array.isArray(json.categories)) {
      const prev = catSel.value || 'all';
      catSel.innerHTML = '<option value="all">Categoría: Todas</option>' +
        json.categories.map(c => `<option value="${escapeHtml(c)}">Categoría: ${escapeHtml(c)}</option>`).join('');
      catSel.value = json.categories.includes(prev) ? prev : 'all';
    }

    renderYearlyChart(json);
  } catch (err) {
    console.warn('Error loading yearly analytics:', err);
  }
}

function renderYearlyChart(data) {
  if (!data || !Array.isArray(data.months)) return;

  const s = data.summary || {};
  const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
  setTxt('yrTotalAmount', `S/ ${formatMoney(s.grandTotal || 0)}`);
  setTxt('yrPaidAmount', `S/ ${formatMoney(s.grandPaid || 0)}`);
  setTxt('yrPendingAmount', `S/ ${formatMoney(s.grandPending || 0)}`);
  setTxt('yrOverdueAmount', `S/ ${formatMoney(s.grandOverdue || 0)}`);

  const canvas = document.getElementById('yearlyChartCanvas');
  const canvasWrap = document.getElementById('yearlyChartCanvasWrap');
  const fallbackContainer = document.getElementById('yearlyChartContainer');

  // Si Chart.js está disponible, renderizar gráfico interactivo profesional con sumas exactas
  if (canvas && typeof Chart !== 'undefined') {
    if (canvasWrap) canvasWrap.style.display = 'block';
    if (fallbackContainer) fallbackContainer.style.display = 'none';

    if (yearlyChartInstance) {
      yearlyChartInstance.destroy();
      yearlyChartInstance = null;
    }

    const months = data.months;
    const labels = months.map(m => m.shortLabel);
    const currentYm = getTodayStr().slice(0, 7);

    let chartType = 'bar';
    let datasets = [];
    let isStacked = false;

    if (analyticsChartType === 'line') {
      chartType = 'line';
      datasets = [{
        label: 'Total Exacto de Deudas (S/)',
        data: months.map(m => m.totalAmount),
        borderColor: '#2563eb',
        backgroundColor: 'rgba(37, 99, 235, 0.14)',
        borderWidth: 3,
        pointRadius: 6,
        pointHoverRadius: 8,
        pointBackgroundColor: months.map(m => m.month === currentYm ? '#1d4ed8' : '#3b82f6'),
        pointBorderColor: '#ffffff',
        pointBorderWidth: 2,
        fill: true,
        tension: 0.25
      }];
    } else if (analyticsChartType === 'bar') {
      chartType = 'bar';
      datasets = [{
        label: 'Total Exacto de Deudas (S/)',
        data: months.map(m => m.totalAmount),
        backgroundColor: months.map(m => m.month === currentYm ? 'rgba(37, 99, 235, 0.92)' : 'rgba(59, 130, 246, 0.78)'),
        hoverBackgroundColor: '#1d4ed8',
        borderRadius: 6,
        maxBarThickness: 44
      }];
    } else {
      chartType = 'bar';
      isStacked = true;
      datasets = [
        {
          label: 'Pagado (S/)',
          data: months.map(m => m.paidAmount),
          backgroundColor: 'rgba(16, 185, 129, 0.85)',
          hoverBackgroundColor: '#059669',
          borderRadius: 4,
          maxBarThickness: 44
        },
        {
          label: 'Pendiente vigente (S/)',
          data: months.map(m => (m.onTimePendingAmount !== undefined ? m.onTimePendingAmount : Math.max(0, (Math.round(m.pendingAmount * 100) - Math.round((m.overdueAmount || 0) * 100)) / 100))),
          backgroundColor: 'rgba(245, 158, 11, 0.85)',
          hoverBackgroundColor: '#d97706',
          borderRadius: 4,
          maxBarThickness: 44
        },
        {
          label: 'Atrasado (S/)',
          data: months.map(m => m.overdueAmount || 0),
          backgroundColor: 'rgba(239, 68, 68, 0.88)',
          hoverBackgroundColor: '#dc2626',
          borderRadius: 4,
          maxBarThickness: 44
        }
      ];
    }

    // Plugin propio para dibujar el TOTAL EXACTO (sin redondeo ni "k") arriba de cada mes
    const yearlyExactTotalsPlugin = {
      id: 'yearlyExactTotalsPlugin',
      afterDatasetsDraw(chart) {
        const { ctx, scales } = chart;
        if (!scales || !scales.x || !scales.y) return;
        ctx.save();
        ctx.font = '700 10.5px "Plus Jakarta Sans", Inter, sans-serif';
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';

        months.forEach((m, idx) => {
          if (m.totalAmount <= 0) return;
          const x = scales.x.getPixelForValue(idx);
          const y = scales.y.getPixelForValue(m.totalAmount) - 6;
          const exactLabel = `S/ ${formatMoney(m.totalAmount)}`;
          ctx.fillText(exactLabel, x, Math.max(14, y));
        });
        ctx.restore();
      }
    };

    const maxMonthVal = Math.max(10, ...months.map(m => m.totalAmount));
    yearlyChartInstance = new Chart(canvas.getContext('2d'), {
      type: chartType,
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 26, right: 12, left: 4, bottom: 0 } },
        interaction: { mode: 'index', intersect: false },
        onHover: (event, elements) => {
          if (event?.native?.target) {
            event.native.target.style.cursor = elements.length > 0 ? 'pointer' : 'default';
          }
        },
        onClick: (_event, elements) => {
          if (elements && elements.length > 0) {
            const idx = elements[0].index;
            if (months[idx]) {
              openAnalyticsDrillDown(months[idx].month);
            }
          }
        },
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              usePointStyle: true,
              boxWidth: 9,
              padding: 14,
              color: '#334155',
              font: { family: '"Plus Jakarta Sans", Inter, sans-serif', size: 12, weight: '600' }
            }
          },
          tooltip: {
            backgroundColor: '#0f172a',
            titleColor: '#ffffff',
            bodyColor: '#e2e8f0',
            borderColor: 'rgba(148, 163, 184, 0.35)',
            borderWidth: 1,
            padding: 12,
            cornerRadius: 8,
            callbacks: {
              title: (items) => {
                const m = months[items[0].dataIndex];
                return m ? `${m.fullLabel} (${m.totalCount} ${m.totalCount === 1 ? 'deuda' : 'deudas'})` : '';
              },
              label: (ctx) => `${ctx.dataset.label.replace(' (S/)', '')}: S/ ${formatMoney(ctx.parsed.y || 0)}`,
              afterBody: (items) => {
                const m = months[items[0].dataIndex];
                if (!m) return [];
                return [
                  '────────────────────────',
                  `TOTAL EXACTO: S/ ${formatMoney(m.totalAmount)}`,
                  `Pagado: S/ ${formatMoney(m.paidAmount)} (${m.paidCount})`,
                  `Pendiente: S/ ${formatMoney(m.pendingAmount)} (${m.pendingCount})`,
                  ...(m.overdueCount > 0 ? [`Atrasado: S/ ${formatMoney(m.overdueAmount)} (${m.overdueCount})`] : []),
                  '👆 Clic para ver Nivel 2 (Detalle del mes)'
                ];
              }
            }
          }
        },
        scales: {
          x: {
            stacked: isStacked,
            grid: { display: false },
            ticks: {
              color: '#334155',
              font: { family: '"Plus Jakarta Sans", Inter, sans-serif', size: 11.5, weight: '700' }
            }
          },
          y: {
            stacked: isStacked,
            beginAtZero: true,
            suggestedMax: maxMonthVal * 1.18,
            grid: { color: 'rgba(148, 163, 184, 0.22)' },
            ticks: {
              color: '#475569',
              font: { family: '"Plus Jakarta Sans", Inter, sans-serif', size: 11 },
              callback: (val) => `S/ ${formatMoney(val)}`
            }
          }
        }
      },
      plugins: [yearlyExactTotalsPlugin]
    });
    return;
  }

  // Fallback HTML (solo si no hay internet y no cargó Chart.js) — también con monto EXACTO sin redondeo
  if (canvasWrap) canvasWrap.style.display = 'none';
  if (!fallbackContainer) return;
  fallbackContainer.style.display = 'grid';

  const maxVal = Math.max(1, Number(s.maxMonthAmount) || 1);
  const currentYm = getTodayStr().slice(0, 7);
  fallbackContainer.innerHTML = data.months.map(m => {
    const paidPct = Math.round((m.paidAmount / maxVal) * 100);
    const pendingPct = Math.round((m.pendingAmount / maxVal) * 100);
    const isCur = m.month === currentYm;
    return `
      <div class="ych-col ${isCur ? 'is-current-month' : ''}"
           onclick="openAnalyticsDrillDown('${m.month}')"
           title="${escapeHtml(m.fullLabel)} — Total Exacto: S/ ${formatMoney(m.totalAmount)} | Pagado: S/ ${formatMoney(m.paidAmount)} | Pendiente: S/ ${formatMoney(m.pendingAmount)}">
        <span class="ych-amount-top">S/ ${formatMoney(m.totalAmount)}</span>
        <div class="ych-bar-wrap">
          ${pendingPct > 0 ? `<div class="ych-bar-pending" style="height: ${Math.max(4, pendingPct)}%;"></div>` : ''}
          ${paidPct > 0 ? `<div class="ych-bar-paid" style="height: ${Math.max(4, paidPct)}%;"></div>` : ''}
        </div>
        <span class="ych-month-label">${escapeHtml(m.shortLabel)}</span>
        <span class="ych-count-sub">${m.totalCount} ${m.totalCount === 1 ? 'reg.' : 'regs.'}</span>
      </div>
    `;
  }).join('');
}

function renderDrillDownCharts(json) {
  currentDrillReportData = json;
  const list = Array.isArray(json.allDebts) ? json.allDebts : [];
  const todayStr = json.today || getTodayStr();
  const grid = document.getElementById('drillChartsGrid');
  if (grid) {
    grid.style.display = list.length > 0 ? 'grid' : 'none';
  }
  if (list.length === 0 || typeof Chart === 'undefined') {
    if (drillBarChartInstance) { drillBarChartInstance.destroy(); drillBarChartInstance = null; }
    if (drillDoughnutChartInstance) { drillDoughnutChartInstance.destroy(); drillDoughnutChartInstance = null; }
    return;
  }

  // 1. Gráfico de Barras Horizontales por Deuda / Proveedor (con monto EXACTO sin redondeo)
  const barCanvas = document.getElementById('drillBarChartCanvas');
  const barWrap = document.getElementById('drillBarCanvasWrap');
  if (barCanvas) {
    if (drillBarChartInstance) {
      drillBarChartInstance.destroy();
      drillBarChartInstance = null;
    }
    const sorted = [...list].sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0));
    if (barWrap) {
      barWrap.style.height = `${Math.max(250, Math.min(460, sorted.length * 42 + 70))}px`;
    }
    const labels = sorted.map(d => {
      const name = String(d.provider || 'Sin proveedor');
      const shortName = name.length > 24 ? `${name.slice(0, 22)}…` : name;
      return `${shortName} (${d.receiptCode || d.id})`;
    });
    const values = sorted.map(d => Math.round((Number(d.amount) || 0) * 100) / 100);
    const colors = sorted.map(d => {
      if (d.status === 'Pagado') return 'rgba(16, 185, 129, 0.86)';
      if (d.dueDate && d.dueDate < todayStr) return 'rgba(239, 68, 68, 0.88)';
      return 'rgba(245, 158, 11, 0.88)';
    });

    const horizontalExactPlugin = {
      id: 'horizontalExactPlugin',
      afterDatasetsDraw(chart) {
        const { ctx, data: cData } = chart;
        const meta = chart.getDatasetMeta(0);
        if (!meta || !meta.data) return;
        ctx.save();
        ctx.font = '700 11px "Plus Jakarta Sans", Inter, sans-serif';
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        meta.data.forEach((bar, idx) => {
          const val = cData.datasets[0].data[idx];
          ctx.fillText(`S/ ${formatMoney(val)}`, bar.x + 6, bar.y);
        });
        ctx.restore();
      }
    };

    const maxDebtVal = Math.max(10, ...values);
    drillBarChartInstance = new Chart(barCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [{
          label: 'Importe Exacto (S/)',
          data: values,
          backgroundColor: colors,
          borderRadius: 5,
          maxBarThickness: 28
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { right: 86, top: 4, bottom: 4 } },
        onHover: (event, elements) => {
          if (event?.native?.target) {
            event.native.target.style.cursor = elements.length > 0 ? 'pointer' : 'default';
          }
        },
        onClick: (_event, elements) => {
          if (elements && elements.length > 0) {
            const debt = sorted[elements[0].index];
            if (debt) openDualDocumentViewer(debt.id);
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f172a',
            padding: 11,
            cornerRadius: 8,
            callbacks: {
              title: (items) => sorted[items[0].dataIndex]?.provider || '',
              label: (ctx) => {
                const d = sorted[ctx.dataIndex];
                const st = d.status === 'Pagado' ? 'PAGADO' : (d.dueDate < todayStr ? 'ATRASADO' : 'PENDIENTE');
                return [
                  `Importe Exacto: S/ ${formatMoney(d.amount)}`,
                  `Estado: ${st}`,
                  `Vencimiento: ${formatDate(d.dueDate)}`,
                  `Categoría: ${d.category || 'Otros'}`,
                  `Recibo: ${d.receiptCode || d.id}`,
                  '👆 Clic para ver el expediente'
                ];
              }
            }
          }
        },
        scales: {
          x: {
            beginAtZero: true,
            suggestedMax: maxDebtVal * 1.15,
            grid: { color: 'rgba(148, 163, 184, 0.2)' },
            ticks: {
              color: '#475569',
              font: { size: 10.5 },
              callback: (v) => `S/ ${formatMoney(v)}`
            }
          },
          y: {
            grid: { display: false },
            ticks: {
              color: '#1e293b',
              font: { family: '"Plus Jakarta Sans", Inter, sans-serif', size: 11, weight: '600' }
            }
          }
        }
      },
      plugins: [horizontalExactPlugin]
    });
  }

  // 2. Gráfico Dona del Nivel 2 (Por Categoría o Por Estado)
  renderDrillDoughnutChart(json);
}

function renderDrillDoughnutChart(json) {
  const canvas = document.getElementById('drillDoughnutChartCanvas');
  if (!canvas || typeof Chart === 'undefined') return;

  if (drillDoughnutChartInstance) {
    drillDoughnutChartInstance.destroy();
    drillDoughnutChartInstance = null;
  }

  const list = Array.isArray(json.allDebts) ? json.allDebts : [];
  if (list.length === 0) return;

  const todayStr = json.today || getTodayStr();
  let labels = [];
  let values = [];
  let colors = [];

  if (drillDoughnutMode === 'status') {
    const paidCents = list.filter(d => d.status === 'Pagado').reduce((a, d) => a + Math.round((Number(d.amount) || 0) * 100), 0);
    const overdueCents = list.filter(d => d.status !== 'Pagado' && d.dueDate < todayStr).reduce((a, d) => a + Math.round((Number(d.amount) || 0) * 100), 0);
    const pendingCents = list.filter(d => d.status !== 'Pagado' && d.dueDate >= todayStr).reduce((a, d) => a + Math.round((Number(d.amount) || 0) * 100), 0);
    const entries = [
      { label: 'Pagado', cents: paidCents, color: '#10b981' },
      { label: 'Pendiente vigente', cents: pendingCents, color: '#f59e0b' },
      { label: 'Atrasado', cents: overdueCents, color: '#ef4444' }
    ].filter(x => x.cents > 0);
    labels = entries.map(x => `${x.label} (S/ ${formatMoney(x.cents / 100)})`);
    values = entries.map(x => x.cents / 100);
    colors = entries.map(x => x.color);
  } else {
    const catMap = new Map();
    list.forEach(d => {
      const cat = d.category || 'Otros';
      const cents = Math.round((Number(d.amount) || 0) * 100);
      catMap.set(cat, (catMap.get(cat) || 0) + cents);
    });
    const palette = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4', '#ec4899', '#14b8a6'];
    const entries = [...catMap.entries()].sort((a, b) => b[1] - a[1]);
    labels = entries.map(([cat, cents]) => `${cat} (S/ ${formatMoney(cents / 100)})`);
    values = entries.map(([, cents]) => cents / 100);
    colors = entries.map((_, i) => palette[i % palette.length]);
  }

  const totalExact = values.reduce((a, v) => a + Math.round(v * 100), 0) / 100;

  drillDoughnutChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: colors,
        borderColor: '#ffffff',
        borderWidth: 2,
        hoverOffset: 8
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '56%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            usePointStyle: true,
            boxWidth: 9,
            padding: 10,
            color: '#334155',
            font: { family: '"Plus Jakarta Sans", Inter, sans-serif', size: 11, weight: '600' }
          }
        },
        tooltip: {
          backgroundColor: '#0f172a',
          padding: 11,
          cornerRadius: 8,
          callbacks: {
            label: (ctx) => {
              const val = Number(ctx.parsed) || 0;
              const pct = totalExact > 0 ? ((val / totalExact) * 100).toFixed(2) : '0.00';
              return `S/ ${formatMoney(val)} (${pct}%)`;
            }
          }
        }
      }
    }
  });
}

async function openAnalyticsDrillDown(monthStr) {
  if (!monthStr) return;
  state.drillMonth = monthStr;

  const lvl1 = document.getElementById('analyticsLevel1');
  const lvl2 = document.getElementById('analyticsLevel2');
  if (lvl1) lvl1.style.display = 'none';
  if (lvl2) lvl2.style.display = 'block';

  // Habilitar/deshabilitar flechas de navegación entre meses del último año
  if (state.yearlyAnalytics && Array.isArray(state.yearlyAnalytics.months)) {
    const idx = state.yearlyAnalytics.months.findIndex(m => m.month === monthStr);
    const btnPrev = document.getElementById('btnDrillPrevMonth');
    const btnNext = document.getElementById('btnDrillNextMonth');
    if (btnPrev) btnPrev.disabled = idx <= 0;
    if (btnNext) btnNext.disabled = idx === -1 || idx >= state.yearlyAnalytics.months.length - 1;
  }

  const tbody = document.getElementById('analyticsMonthDetailBody');
  const tfoot = document.getElementById('analyticsMonthDetailFoot');
  if (tbody) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 20px; color: var(--text-muted);">Cargando detalle de ${escapeHtml(formatShortMonthLabel(monthStr))}...</td></tr>`;
  }
  if (tfoot) tfoot.innerHTML = '';

  try {
    const statusVal = document.getElementById('analyticsStatusFilter')?.value || 'all';
    const catVal = document.getElementById('analyticsCategoryFilter')?.value || 'all';
    const params = new URLSearchParams({ month: monthStr });
    if (statusVal && statusVal !== 'all') params.set('status', statusVal);
    if (catVal && catVal !== 'all') params.set('category', catVal);

    const res = await fetch(`/api/reports/monthly?${params.toString()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const json = await res.json();

    const titleEl = document.getElementById('drillMonthTitle');
    if (titleEl) titleEl.textContent = json.monthLabel || formatShortMonthLabel(monthStr);

    const s = json.summary || {};
    const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
    setTxt('drillTotalAmount', `S/ ${formatMoney(s.totalMonth || 0)}`);
    setTxt('drillPaidAmount', `S/ ${formatMoney(s.totalPaid || 0)}`);
    setTxt('drillPendingAmount', `S/ ${formatMoney(s.totalPending || 0)}`);
    setTxt('drillOverdueAmount', `S/ ${formatMoney(s.totalOverdue || 0)}`);

    const list = Array.isArray(json.allDebts) ? json.allDebts : [];
    const todayStr = json.today || getTodayStr();
    list.forEach(d => { state.reportDebtsMap[d.id] = d; });

    // Renderizar los 2 gráficos interactivos del Nivel 2
    renderDrillDownCharts(json);

    if (!tbody) return;
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 22px; color: var(--text-muted);">No existen deudas registradas en ${escapeHtml(json.monthLabel || monthStr)} con los filtros seleccionados.</td></tr>`;
      if (tfoot) tfoot.innerHTML = '';
      return;
    }

    tbody.innerHTML = list.map(d => {
      const isPaid = d.status === 'Pagado';
      const isOverdue = !isPaid && d.dueDate && d.dueDate < todayStr;
      const methodTxt = isPaid
        ? `${d.payment?.method || 'Pagado'}${d.payment?.transactionRef ? ` (${d.payment.transactionRef})` : ''}`
        : (isOverdue ? 'Atrasada' : 'Pendiente');
      const statusBadge = isPaid
        ? '<span class="badge-pill green">PAGADO</span>'
        : (isOverdue ? '<span class="badge-pill red">ATRASADO</span>' : '<span class="badge-pill amber">PENDIENTE</span>');
      return `
        <tr class="${isPaid ? 'row-status-paid' : (isOverdue ? 'row-status-red' : 'row-status-orange')}">
          <td><strong>${formatDate(d.dueDate)}</strong></td>
          <td><code>${escapeHtml(d.receiptCode || d.id)}</code></td>
          <td>
            <strong style="color: var(--text-heading);">${escapeHtml(d.provider)}</strong>
            <div style="font-size: 0.74rem; color: var(--text-muted);">${escapeHtml(d.concept || '')}</div>
          </td>
          <td>${escapeHtml(d.locationName || 'Sede Principal')} &bull; <span class="category-tag">${escapeHtml(d.category || 'Otros')}</span></td>
          <td style="text-align: right; font-weight: 800; color: ${isPaid ? '#10b981' : (isOverdue ? '#ef4444' : 'var(--text-heading)')};">S/ ${formatMoney(d.amount)}</td>
          <td style="text-align: center;">${statusBadge}</td>
          <td style="text-align: center;">
            <div style="display: flex; flex-direction: column; align-items: center; gap: 4px;">
              <span style="font-size: 0.72rem; color: var(--text-muted);">${escapeHtml(methodTxt)}</span>
              <button type="button" class="doc-btn ${isPaid ? 'has-proof' : 'has-doc'}" onclick="openDualDocumentViewer('${d.id}')">
                Ver Expediente
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    if (tfoot) {
      const exactTableSum = sumExactMoney(list);
      tfoot.innerHTML = `
        <tr style="background: var(--bg-card-subtle); border-top: 2px solid var(--border-medium);">
          <td colspan="4" style="font-weight: 800; color: var(--text-heading);">
            TOTAL EXACTO DEL MES (${list.length} ${list.length === 1 ? 'deuda' : 'deudas'})
          </td>
          <td style="text-align: right; font-weight: 900; font-size: 1rem; color: #2563eb;">
            S/ ${formatMoney(exactTableSum)}
          </td>
          <td colspan="2" style="text-align: center; font-size: 0.75rem; color: var(--text-muted);">
            Suma exacta sin redondeo
          </td>
        </tr>
      `;
    }
  } catch {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 20px; color: #ef4444;">Error al cargar el detalle del mes.</td></tr>`;
    }
  }
}

function closeAnalyticsDrillDown() {
  state.drillMonth = null;
  currentDrillReportData = null;
  if (drillBarChartInstance) { drillBarChartInstance.destroy(); drillBarChartInstance = null; }
  if (drillDoughnutChartInstance) { drillDoughnutChartInstance.destroy(); drillDoughnutChartInstance = null; }
  const lvl1 = document.getElementById('analyticsLevel1');
  const lvl2 = document.getElementById('analyticsLevel2');
  if (lvl1) lvl1.style.display = 'block';
  if (lvl2) lvl2.style.display = 'none';
  if (state.yearlyAnalytics) {
    renderYearlyChart(state.yearlyAnalytics);
  }
}

// ==========================================================================
// MODAL 10: REPORTE MENSUAL EN PDF Y ENVÍO AL CORREO (VISTA DE PAGADAS)
// ==========================================================================
function openMonthlyReportModal(monthStr = null) {
  const targetMonth = monthStr || state.currentMonth || getTodayStr().slice(0, 7);
  const monthInput = document.getElementById('reportMonthInput');
  if (monthInput) monthInput.value = targetMonth;

  const emailInput = document.getElementById('inpReportEmail');
  if (emailInput && !emailInput.value) {
    emailInput.value = state.config?.emailSettings?.defaultRecipient || state.currentUser?.email || '';
  }

  const statusBox = document.getElementById('reportEmailStatusBox');
  if (statusBox) { statusBox.style.display = 'none'; statusBox.innerHTML = ''; }

  loadMonthlyReportData(targetMonth);
  openModal('modalMonthlyReport');
}

async function loadMonthlyReportData(monthStr) {
  const targetMonth = (monthStr && /^\d{4}-\d{2}$/.test(monthStr)) ? monthStr : getTodayStr().slice(0, 7);
  const dlLink = document.getElementById('btnDownloadMonthlyPdf');
  if (dlLink) {
    dlLink.href = `/api/reports/monthly/pdf?month=${encodeURIComponent(targetMonth)}`;
  }

  const paidBody = document.getElementById('repPaidTableBody');
  const pendingBody = document.getElementById('repPendingTableBody');
  if (paidBody) paidBody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:16px; color:var(--text-muted);">Cargando reporte...</td></tr>`;
  if (pendingBody) pendingBody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:16px; color:var(--text-muted);">Cargando...</td></tr>`;

  try {
    const res = await fetch(`/api/reports/monthly?month=${encodeURIComponent(targetMonth)}`);
    if (!res.ok) return;
    const json = await res.json();
    const s = json.summary || {};

    const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
    setTxt('repTotalPaid', `S/ ${formatMoney(s.totalPaid || 0)}`);
    setTxt('repTotalPending', `S/ ${formatMoney(s.totalPending || 0)}`);
    setTxt('repTotalMonth', `S/ ${formatMoney(s.totalMonth || 0)}`);
    setTxt('repPaidCount', String(s.paidCount || 0));
    setTxt('repPendingCount', String(s.pendingCount || 0));

    const paidDebts = Array.isArray(json.paidDebts) ? json.paidDebts : [];
    const pendingDebts = Array.isArray(json.pendingDebts) ? json.pendingDebts : [];
    [...paidDebts, ...pendingDebts].forEach(d => { state.reportDebtsMap[d.id] = d; });

    if (paidBody) {
      if (paidDebts.length === 0) {
        paidBody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:16px; color:var(--text-muted);">No hay deudas pagadas registradas en ${escapeHtml(json.monthLabel || targetMonth)}.</td></tr>`;
      } else {
        paidBody.innerHTML = paidDebts.map(d => {
          const p = d.payment || {};
          const methodInfo = p.directMethodLabel
            ? `${p.method} (${p.directMethodLabel})`
            : `${p.method || 'Transferencia'} ${p.transactionRef ? `— ${p.transactionRef}` : ''}`;
          return `
            <tr class="row-status-paid">
              <td>${formatDate(d.dueDate)}</td>
              <td><code>${escapeHtml(d.receiptCode || d.id)}</code></td>
              <td><strong>${escapeHtml(d.provider)}</strong></td>
              <td style="font-size: 0.78rem;">${escapeHtml(methodInfo)}</td>
              <td style="font-size: 0.78rem;">${formatDateTime(p.paidDate)}</td>
              <td style="text-align: right; font-weight: 800; color: #10b981;">S/ ${formatMoney(d.amount)}</td>
              <td style="text-align: center;">
                <button type="button" class="doc-btn has-proof" onclick="openDualDocumentViewer('${d.id}')">Ver Voucher</button>
              </td>
            </tr>
          `;
        }).join('');
      }
    }

    if (pendingBody) {
      if (pendingDebts.length === 0) {
        pendingBody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:16px; color:var(--text-muted);">No quedan deudas pendientes en ${escapeHtml(json.monthLabel || targetMonth)}.</td></tr>`;
      } else {
        pendingBody.innerHTML = pendingDebts.map(d => `
          <tr class="row-status-orange">
            <td>${formatDate(d.dueDate)}</td>
            <td><code>${escapeHtml(d.receiptCode || d.id)}</code></td>
            <td><strong>${escapeHtml(d.provider)}</strong></td>
            <td>${escapeHtml(d.locationName || 'Sede Principal')} &bull; ${escapeHtml(d.category || 'Otros')}</td>
            <td style="text-align: right; font-weight: 800;">S/ ${formatMoney(d.amount)}</td>
          </tr>
        `).join('');
      }
    }
  } catch {
    if (paidBody) paidBody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:16px; color:#ef4444;">Error al cargar el reporte mensual.</td></tr>`;
  }
}

async function handleSendMonthlyReportEmail(e) {
  e.preventDefault();
  const month = document.getElementById('reportMonthInput')?.value || state.currentMonth;
  const email = (document.getElementById('inpReportEmail')?.value || '').trim();
  const btn = document.getElementById('btnSendReportEmail');
  const statusBox = document.getElementById('reportEmailStatusBox');

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showToast('Ingresa un correo electrónico válido.', 'error');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Enviando PDF...';
  }

  try {
    const res = await fetch('/api/reports/monthly/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month, email })
    });
    const json = await res.json().catch(() => ({}));

    if (statusBox) {
      statusBox.style.display = 'block';
      if (res.ok && json.delivered) {
        statusBox.innerHTML = `
          <div class="verified-doc-card" style="margin-top: 0;">
            <div class="verified-header">✓ Reporte PDF enviado al correo (${escapeHtml(email)})</div>
            <p style="font-size: 0.8rem; color: var(--text-main); margin: 4px 0;">${escapeHtml(json.message)}</p>
            ${json.pdfUrl ? `<a href="${json.pdfUrl}" target="_blank" class="btn btn-secondary btn-sm" style="margin-top: 6px;">Abrir PDF generado</a>` : ''}
          </div>
        `;
        showToast(json.message || 'Reporte PDF enviado al correo.', 'success');
      } else if (res.ok) {
        statusBox.innerHTML = `
          <div style="background: rgba(59, 130, 246, 0.12); border: 1px solid rgba(59, 130, 246, 0.45); border-radius: 8px; padding: 12px 14px; font-size: 0.8rem; color: var(--text-heading);">
            <strong style="color: #3b82f6;">📄 Reporte PDF generado y listo para envío (${escapeHtml(email)})</strong>
            <p style="margin: 6px 0; color: var(--text-main); line-height: 1.45;">${escapeHtml(json.message)}</p>
            ${json.pdfUrl ? `<a href="${json.pdfUrl}" target="_blank" class="btn btn-primary btn-sm">⬇️ Abrir / Descargar PDF generado</a>` : ''}
          </div>
        `;
        showToast('Reporte PDF generado correctamente.', 'info');
      } else {
        statusBox.innerHTML = `
          <div class="duplicate-alert-card" style="margin-top: 0;">
            <div class="alert-header">⚠️ No se pudo enviar el correo</div>
            <p>${escapeHtml(json.message || 'Error al enviar el reporte por correo.')}</p>
            ${json.pdfUrl ? `<a href="${json.pdfUrl}" target="_blank" class="btn btn-secondary btn-sm" style="margin-top: 6px;">Descargar PDF generado</a>` : ''}
          </div>
        `;
        showToast(json.message || 'Error al enviar el correo.', 'error');
      }
    }
  } catch {
    showToast('Error de red al enviar el reporte por correo.', 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '📧 Enviar PDF al Correo';
    }
  }
}

// ==========================================================================
// PASARELA MERCADO PAGO (CHECKOUT API EMBEBIDO — 100% SIN SALIR DE LA WEB)
// ==========================================================================
function syncMpConfigUI() {
  const mp = state.config?.mpSettings || {};
  const envEl = document.getElementById('cfgMpEnv');
  const curEl = document.getElementById('cfgMpCurrency');
  const pubEl = document.getElementById('cfgMpPublicKey');
  const tokEl = document.getElementById('cfgMpAccessToken');
  const pubHint = document.getElementById('cfgMpPubKeyHint');
  const hint = document.getElementById('cfgMpTokenHint');
  const badge = document.getElementById('cfgMpStatusBadge');

  if (envEl) envEl.value = mp.env === 'production' ? 'production' : 'sandbox';
  if (curEl) curEl.value = mp.currency || 'PEN';
  if (pubEl) {
    pubEl.value = mp.publicKey || '';
    pubEl.placeholder = 'APP_USR-xxxxxxxx-xxxx-...';
  }
  if (tokEl) {
    tokEl.value = '';
    tokEl.placeholder = mp.hasAccessToken
      ? `Configurado (${mp.tokenPreview}) — dejar vacío para mantener`
      : 'APP_USR-... o TEST-...';
  }
  if (pubHint) {
    pubHint.textContent = mp.hasPublicKey
      ? '✓ Public Key configurada (lista para SDK v2).'
      : 'Copia la "Public Key" de la pantalla Credenciales de Mercado Pago.';
    pubHint.style.color = mp.hasPublicKey ? '#10b981' : 'var(--text-muted)';
  }
  if (hint) {
    hint.textContent = mp.hasAccessToken
      ? `✓ Access Token guardado de forma segura (${mp.tokenPreview}).`
      : 'Copia el "Access Token" (campo censurado con ojo) de Mercado Pago.';
    hint.style.color = mp.hasAccessToken ? '#10b981' : 'var(--text-muted)';
  }
  if (badge) {
    if (mp.configured) {
      badge.className = 'badge-pill green';
      badge.textContent = `Conectado ✓ (${mp.env === 'production' ? 'Producción' : 'Sandbox'})`;
    } else if (mp.hasAccessToken || mp.hasPublicKey) {
      badge.className = 'badge-pill amber';
      badge.textContent = mp.hasPublicKey ? 'Falta Access Token' : 'Falta Public Key';
    } else {
      badge.className = 'badge-pill amber';
      badge.textContent = 'Sin configurar';
    }
  }
}

async function handleSaveMpConfig(clearToken = false) {
  const payload = {
    env: document.getElementById('cfgMpEnv')?.value || 'sandbox',
    currency: document.getElementById('cfgMpCurrency')?.value || 'PEN',
    publicKey: clearToken ? '' : (document.getElementById('cfgMpPublicKey')?.value || '').trim(),
    accessToken: clearToken ? '' : (document.getElementById('cfgMpAccessToken')?.value || '').trim(),
    clearToken: !!clearToken
  };

  if (!clearToken && !payload.publicKey && !payload.accessToken && !state.config?.mpSettings?.configured) {
    showToast('Pega tu Public Key y Access Token de Mercado Pago para guardarlos.', 'error');
    return;
  }

  try {
    const res = await fetch('/api/mercadopago/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.data) {
      state.config = json.data;
      syncMpConfigUI();
      updateMpPayModalUI();
      showToast(json.message || 'Configuración de Mercado Pago guardada.', clearToken ? 'info' : 'success');
    } else {
      showToast(json.message || 'No se pudo guardar la configuración de Mercado Pago.', 'error');
    }
  } catch {
    showToast('Error de red al guardar la configuración de Mercado Pago.', 'error');
  }
}

function updateMpPayModalUI() {
  const mp = state.config?.mpSettings || {};
  const badge = document.getElementById('mpPayModalStatus');

  if (badge) {
    if (mp.configured) {
      badge.className = 'badge-pill green';
      badge.textContent = `💙 Mercado Pago ${mp.env === 'production' ? 'En Vivo' : 'Sandbox'} Listo ✓`;
    } else if (mp.hasAccessToken && !mp.hasPublicKey) {
      badge.className = 'badge-pill amber';
      badge.textContent = 'Falta Public Key en Admin';
    } else {
      badge.className = 'badge-pill amber';
      badge.textContent = 'Tarjeta Interna (MP sin llaves)';
    }
  }
  updateDirectSecurityCodeUI();
  updatePaySubmitButtonState();
}

function openEditManagerNameModal() {
  if (state.currentUser?.role !== 'gerente') {
    showToast('Solo el Gerente General puede cambiar su propio nombre.', 'error');
    return;
  }
  const inp = document.getElementById('inpManagerProfileName');
  if (inp) {
    inp.value = state.config?.managerName || state.currentUser?.name || 'Carlos Mendoza';
  }
  openModal('modalEditManagerName');
  setTimeout(() => inp?.focus(), 60);
}

async function handleSaveManagerName(e) {
  e.preventDefault();
  if (state.currentUser?.role !== 'gerente') {
    showToast('Solo el Gerente General puede cambiar su propio nombre.', 'error');
    return;
  }
  const inp = document.getElementById('inpManagerProfileName');
  const newName = (inp?.value || '').trim().replace(/\s+/g, ' ');
  if (newName.length < 3 || newName.length > 100) {
    showToast('El nombre debe tener entre 3 y 100 caracteres.', 'error');
    return;
  }

  const btn = document.getElementById('btnSaveManagerName');
  if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }

  try {
    const res = await fetch('/api/config/manager-name', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-user-role': state.currentUser.role
      },
      body: JSON.stringify({ role: state.currentUser.role, name: newName })
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.success) {
      state.currentUser.name = json.managerName || newName;
      try {
        sessionStorage.setItem('paycontrol_user', JSON.stringify(state.currentUser));
      } catch {}
      if (json.data) {
        state.config = json.data;
      }
      const userNameEl = document.getElementById('currentUserName');
      if (userNameEl) userNameEl.textContent = state.currentUser.name;
      closeModal('modalEditManagerName');
      showToast(json.message || `Nombre del Gerente cambiado a "${state.currentUser.name}".`, 'success');
    } else {
      showToast(json.message || 'No se pudo actualizar el nombre del Gerente.', 'error');
    }
  } catch {
    showToast('Error de red al guardar el nombre del Gerente.', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Guardar Nombre'; }
  }
}

function handleMercadoPagoReturnParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    const mpStatus = params.get('mpStatus');
    if (!mpStatus) return;

    const mpPaymentId = params.get('mpPaymentId') || '';
    const mpBrand = params.get('mpBrand') || 'Mercado Pago';
    const mpMsg = params.get('mpMsg') || '';

    window.history.replaceState({}, document.title, window.location.pathname);

    if (mpStatus === 'approved' || mpStatus === 'success') {
      showToast(`✅ ¡Pago aprobado en Mercado Pago (${mpBrand}, ID #${mpPaymentId})! Voucher PDF emitido y disponible en Reporte Mensual.`, 'success');
      loadData();
    } else if (mpStatus === 'pending' || mpStatus === 'in_process') {
      showToast(`⏳ Pago en Mercado Pago pendiente de acreditación (ID #${mpPaymentId}).`, 'info');
    } else if (mpStatus === 'rejected' || mpStatus === 'failure') {
      showToast('❌ El pago fue rechazado o cancelado en Mercado Pago. La deuda sigue pendiente.', 'error');
    } else {
      showToast(`⚠️ No se pudo verificar el retorno de Mercado Pago${mpMsg ? ': ' + mpMsg : '.'}`, 'error');
    }
  } catch {}
}
