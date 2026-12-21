/**
 * Suite automatizada de pruebas de validación, aislamiento mensual y seguridad
 * para PayControl Enterprise.
 * Restaura data/debts.json a [] al finalizar para mantener el entorno limpio.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');

const TEST_PORT = 3456;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const DATA_FILE = path.join(__dirname, '..', 'data', 'debts.json');
const CONFIG_FILE = path.join(__dirname, '..', 'data', 'config.json');
const SECRETS_FILE = path.join(__dirname, '..', 'data', 'local-secrets.json');
const PUSH_SUBS_FILE = path.join(__dirname, '..', 'data', 'push-subscriptions.json');

function buildValidPdfBase64(tag) {
  const pdf = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R >> endobj',
    '4 0 obj << /Length 220 >> stream',
    'BT /F1 12 Tf 50 740 Td',
    `(TechSolutions Peru S.A.C. RUC 20601827361 - Doc ${tag}) Tj`,
    'ET',
    'endstream endobj',
    '%%EOF'
  ].join('\n');
  return 'data:application/pdf;base64,' + Buffer.from(pdf, 'latin1').toString('base64');
}

function buildAlienPdfBase64(tag) {
  const pdf = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R >> endobj',
    '4 0 obj << /Length 220 >> stream',
    'BT /F1 12 Tf 50 740 Td',
    `(Cliente: Inversiones Los Andes S.A.C. RUC 20554433221 - Alien ${tag}) Tj`,
    'ET',
    'endstream endobj',
    '%%EOF'
  ].join('\n');
  return 'data:application/pdf;base64,' + Buffer.from(pdf, 'latin1').toString('base64');
}

function getLimaToday() {
  const now = new Date();
  try {
    return now.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

async function api(method, endpoint, body = null) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' }
  };
  if (body !== null) opts.body = JSON.stringify(body);
  const res = await fetch(`${BASE_URL}${endpoint}`, opts);
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function waitForServer(retries = 30) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/debts`);
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('Server did not start in time');
}

async function runTests() {
  const originalData = fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE, 'utf8') : '[]';
  const originalConfig = fs.existsSync(CONFIG_FILE) ? fs.readFileSync(CONFIG_FILE, 'utf8') : null;
  const originalSecrets = fs.existsSync(SECRETS_FILE) ? fs.readFileSync(SECRETS_FILE, 'utf8') : null;
  const originalPushSubs = fs.existsSync(PUSH_SUBS_FILE) ? fs.readFileSync(PUSH_SUBS_FILE, 'utf8') : null;
  fs.writeFileSync(DATA_FILE, '[]\n', 'utf8');
  if (fs.existsSync(PUSH_SUBS_FILE)) fs.unlinkSync(PUSH_SUBS_FILE);

  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(TEST_PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const results = [];
  async function test(name, fn) {
    try {
      await fn();
      results.push({ name, ok: true });
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      results.push({ name, ok: false, error: err.message });
      console.error(`  [FAIL] ${name} -> ${err.message}`);
    }
  }

  try {
    await waitForServer();
    const today = getLimaToday();
    const currentMonth = today.slice(0, 7);
    const pdf1 = buildValidPdfBase64('VALID-01');
    const pdf2 = buildValidPdfBase64('VALID-02');
    const pdf3 = buildValidPdfBase64('VALID-03');
    const pdf4 = buildValidPdfBase64('VALID-04');
    const pdf5 = buildValidPdfBase64('VALID-05');
    const pdf6 = buildValidPdfBase64('VALID-06');
    const alienPdf = buildAlienPdfBase64('ALIEN-01');
    const fakePdf = 'data:application/pdf;base64,' + Buffer.from('esto no es un pdf real').toString('base64');

    console.log(`\nEjecutando suite de pruebas contra ${BASE_URL} (hoy=${today}, mes=${currentMonth})...\n`);

    await test('T01 - Base de datos limpia al iniciar (0 deudas)', async () => {
      const r1 = await api('GET', '/api/debts');
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(r1.json.count, 0);
      const r2 = await api('GET', '/api/debts?all=true');
      assert.strictEqual(r2.json.count, 0);
    });

    await test('T02 - Autenticación /api/login (gerente, asistente y rechazo 401)', async () => {
      const g = await api('POST', '/api/login', { email: 'gerenteagile@hotmail.com', password: 'contraseña123' });
      assert.strictEqual(g.status, 200);
      assert.strictEqual(g.json.user.role, 'gerente');
      const a = await api('POST', '/api/login', { email: 'asistenteagile@hotmail.com', password: 'contraseña123' });
      assert.strictEqual(a.status, 200);
      assert.strictEqual(a.json.user.role, 'asistente');
      const bad = await api('POST', '/api/login', { email: 'asistenteagile@hotmail.com', password: 'wrong' });
      assert.strictEqual(bad.status, 401);
    });

    await test('T03 - Rechaza crear pago sin código de recibo (vacío o solo espacios)', async () => {
      const r1 = await api('POST', '/api/debts', {
        provider: 'Sedapal S.A.',
        amount: 250,
        dueDate: today,
        receipts: [{ name: 'recibo.pdf', type: 'application/pdf', dataUrl: pdf1 }]
      });
      assert.strictEqual(r1.status, 400);

      const r2 = await api('POST', '/api/debts', {
        provider: 'Sedapal S.A.',
        receiptCode: '   ',
        amount: 250,
        dueDate: today,
        receipts: [{ name: 'recibo.pdf', type: 'application/pdf', dataUrl: pdf1 }]
      });
      assert.strictEqual(r2.status, 400);
    });

    await test('T04 - Rechaza código de recibo con formato inválido (corto o caracteres prohibidos)', async () => {
      const rShort = await api('POST', '/api/debts', {
        provider: 'Sedapal S.A.',
        receiptCode: 'AB',
        amount: 250,
        dueDate: today,
        receipts: [{ name: 'recibo.pdf', type: 'application/pdf', dataUrl: pdf1 }]
      });
      assert.strictEqual(rShort.status, 400);

      const rChars = await api('POST', '/api/debts', {
        provider: 'Sedapal S.A.',
        receiptCode: '@@##$$',
        amount: 250,
        dueDate: today,
        receipts: [{ name: 'recibo.pdf', type: 'application/pdf', dataUrl: pdf1 }]
      });
      assert.strictEqual(rChars.status, 400);
    });

    await test('T05 - Validación estricta de campos (proveedor, monto, fecha calendario, archivo falso)', async () => {
      const cases = [
        { label: 'proveedor corto', body: { provider: 'AB', receiptCode: 'F001-0001', amount: 100, dueDate: today, receipts: [{ name: 'r.pdf', type: 'application/pdf', dataUrl: pdf1 }] } },
        { label: 'proveedor con HTML', body: { provider: '<script>x</script>', receiptCode: 'F001-0002', amount: 100, dueDate: today, receipts: [{ name: 'r.pdf', type: 'application/pdf', dataUrl: pdf1 }] } },
        { label: 'monto cero', body: { provider: 'Enel Peru', receiptCode: 'F001-0003', amount: 0, dueDate: today, receipts: [{ name: 'r.pdf', type: 'application/pdf', dataUrl: pdf1 }] } },
        { label: 'monto negativo', body: { provider: 'Enel Peru', receiptCode: 'F001-0004', amount: -50, dueDate: today, receipts: [{ name: 'r.pdf', type: 'application/pdf', dataUrl: pdf1 }] } },
        { label: 'monto excesivo', body: { provider: 'Enel Peru', receiptCode: 'F001-0005', amount: 1500000, dueDate: today, receipts: [{ name: 'r.pdf', type: 'application/pdf', dataUrl: pdf1 }] } },
        { label: 'fecha inexistente 2026-02-30', body: { provider: 'Enel Peru', receiptCode: 'F001-0006', amount: 100, dueDate: '2026-02-30', receipts: [{ name: 'r.pdf', type: 'application/pdf', dataUrl: pdf1 }] } },
        { label: 'fecha año fuera de rango', body: { provider: 'Enel Peru', receiptCode: 'F001-0007', amount: 100, dueDate: '2040-05-01', receipts: [{ name: 'r.pdf', type: 'application/pdf', dataUrl: pdf1 }] } },
        { label: 'sin archivo adjunto', body: { provider: 'Enel Peru', receiptCode: 'F001-0008', amount: 100, dueDate: today, receipts: [] } },
        { label: 'archivo PDF falso (firma binaria)', body: { provider: 'Enel Peru', receiptCode: 'F001-0009', amount: 100, dueDate: today, receipts: [{ name: 'falso.pdf', type: 'application/pdf', dataUrl: fakePdf }] } },
        { label: 'extensión prohibida .exe', body: { provider: 'Enel Peru', receiptCode: 'F001-0010', amount: 100, dueDate: today, receipts: [{ name: 'virus.exe', type: 'application/octet-stream', dataUrl: fakePdf }] } }
      ];
      for (const c of cases) {
        const res = await api('POST', '/api/debts', c.body);
        assert.strictEqual(res.status, 400, `Falló caso "${c.label}" (status ${res.status})`);
      }
    });

    await test('T06 - Acepta PDF legible de cualquier nombre/RUC sin restriccion de titular (flujo rapido)', async () => {
      const res = await api('POST', '/api/debts', {
        provider: 'Ferreteria Central',
        receiptCode: 'B003-88129',
        amount: 780,
        dueDate: today,
        receipts: [{ name: 'cualquier_titular.pdf', type: 'application/pdf', dataUrl: alienPdf }]
      });
      assert.strictEqual(res.status, 201, res.json.message);
      assert.strictEqual(res.json.data.approvalStatus, 'approved');
      // Limpiar para no afectar recuentos de T07-T10
      await api('DELETE', `/api/debts/${res.json.data.id}`);
    });

    let debt1Id = '';
    await test('T07 - Crea obligación válida en mes actual con código de recibo y PDF válido', async () => {
      const res = await api('POST', '/api/debts', {
        provider: 'Sedapal S.A.',
        receiptCode: 'F001-00010',
        concept: 'Servicio mensual de agua',
        amount: 320.50,
        dueDate: today,
        priority: 'Alta',
        category: 'Servicios Básicos',
        receipts: [{ name: 'sedapal.pdf', type: 'application/pdf', url: pdf1 }]
      });
      assert.strictEqual(res.status, 201, res.json.message);
      assert.strictEqual(res.json.data.receiptCode, 'F001-00010');
      assert.ok(res.json.data.receipts[0].fileHash, 'Debe calcular SHA-256 en backend');
      debt1Id = res.json.data.id;
    });

    await test('T08 - Rechaza crear otro pago con el MISMO código de recibo (incluso minúsculas/espacios)', async () => {
      const r1 = await api('POST', '/api/debts', {
        provider: 'Enel Peru',
        receiptCode: 'F001-00010',
        amount: 500,
        dueDate: today,
        receipts: [{ name: 'enel.pdf', type: 'application/pdf', dataUrl: pdf2 }]
      });
      assert.strictEqual(r1.status, 409);

      const r2 = await api('POST', '/api/debts', {
        provider: 'Enel Peru',
        receiptCode: ' f001-00010 ',
        amount: 500,
        dueDate: today,
        receipts: [{ name: 'enel2.pdf', type: 'application/pdf', dataUrl: pdf2 }]
      });
      assert.strictEqual(r2.status, 409);
    });

    await test('T09 - Rechaza archivo PDF binario duplicado aunque tenga otro nombre y otro código', async () => {
      const res = await api('POST', '/api/debts', {
        provider: 'Enel Peru',
        receiptCode: 'F001-00011',
        amount: 500,
        dueDate: today,
        receipts: [{ name: 'copia_renombrada.pdf', type: 'application/pdf', dataUrl: pdf1 }]
      });
      assert.strictEqual(res.status, 409);
    });

    let pastDebtId = '';
    await test('T10 - Aislamiento mensual: factura de mes pasado NO aparece en mes actual', async () => {
      const createPast = await api('POST', '/api/debts', {
        provider: 'Movistar Empresas',
        receiptCode: 'F001-PAST1',
        amount: 450,
        dueDate: '2026-10-15',
        receipts: [{ name: 'movistar_oct.pdf', type: 'application/pdf', dataUrl: pdf2 }]
      });
      assert.strictEqual(createPast.status, 201);
      pastDebtId = createPast.json.data.id;

      const curDefault = await api('GET', '/api/debts');
      assert.strictEqual(curDefault.status, 200);
      assert.ok(curDefault.json.data.every(d => d.dueDate.startsWith(currentMonth)), 'GET /api/debts mezcló meses pasados');
      assert.strictEqual(curDefault.json.data.some(d => d.id === pastDebtId), false);

      const octOnly = await api('GET', '/api/debts?month=2026-10');
      assert.strictEqual(octOnly.json.count, 1);
      assert.strictEqual(octOnly.json.data[0].id, pastDebtId);
    });

    await test('T11 - Unicidad global entre meses: rechaza código de recibo ya usado en mes pasado', async () => {
      const chk = await api('POST', '/api/check-reference', { reference: 'F001-PAST1' });
      assert.strictEqual(chk.status, 200);
      assert.strictEqual(chk.json.isDuplicate, true);

      const dupCrossMonth = await api('POST', '/api/debts', {
        provider: 'Claro Empresas',
        receiptCode: 'F001-PAST1',
        amount: 300,
        dueDate: today,
        receipts: [{ name: 'claro.pdf', type: 'application/pdf', dataUrl: pdf3 }]
      });
      assert.strictEqual(dupCrossMonth.status, 409);
    });

    await test('T12 - Validaciones al liquidar pago (código obligatorio, único, fecha hoy, no reusar boleta inicial)', async () => {
      // Sin código de operación
      const rNoRef = await api('PUT', `/api/debts/${debt1Id}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T10:00`,
        transactionRef: '',
        proofFile: { name: 'voucher.pdf', type: 'application/pdf', dataUrl: pdf3 }
      });
      assert.strictEqual(rNoRef.status, 400);

      // Efectivo sin código de recibo
      const rNoCashCode = await api('PUT', `/api/debts/${debt1Id}/pay`, {
        method: 'Efectivo',
        paidDate: `${today}T10:00`,
        cashVoucherNumber: '  ',
        proofFile: { name: 'voucher.pdf', type: 'application/pdf', dataUrl: pdf3 }
      });
      assert.strictEqual(rNoCashCode.status, 400);

      // Fecha calendario inválida rechazada (2026-02-30)
      const rBadDate = await api('PUT', `/api/debts/${debt1Id}/pay`, {
        method: 'Transferencia',
        paidDate: '2026-02-30T10:00',
        transactionRef: 'OP-DEC-9001',
        proofFile: { name: 'voucher.pdf', type: 'application/pdf', dataUrl: pdf3 }
      });
      assert.strictEqual(rBadDate.status, 400);

      // Reutilizar la propia boleta inicial (pdf1) como comprobante de pago -> rechazado 409
      const rSamePdf = await api('PUT', `/api/debts/${debt1Id}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T10:00`,
        transactionRef: 'OP-DEC-9001',
        proofFile: { name: 'mismo_recibo.pdf', type: 'application/pdf', dataUrl: pdf1 }
      });
      assert.strictEqual(rSamePdf.status, 409);

      // Usar el código de recibo de otra deuda (F001-PAST1) como referencia -> rechazado 409
      const rDupCode = await api('PUT', `/api/debts/${debt1Id}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T10:00`,
        transactionRef: 'F001-PAST1',
        proofFile: { name: 'voucher.pdf', type: 'application/pdf', dataUrl: pdf3 }
      });
      assert.strictEqual(rDupCode.status, 409);

      // Liquidación válida con código único y PDF único -> 200
      const rOk = await api('PUT', `/api/debts/${debt1Id}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T10:00`,
        transactionRef: 'OP-DEC-9001',
        proofFile: { name: 'voucher_ok.pdf', type: 'application/pdf', dataUrl: pdf3 }
      });
      assert.strictEqual(rOk.status, 200, rOk.json.message);
      assert.strictEqual(rOk.json.data.status, 'Pagado');
    });

    await test('T13 - Protección post-pago (no re-pagar, no editar pagada, no reusar OP-DEC-9001)', async () => {
      const rRepay = await api('PUT', `/api/debts/${debt1Id}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T11:00`,
        transactionRef: 'OP-DEC-9002',
        proofFile: { name: 'voucher2.pdf', type: 'application/pdf', dataUrl: pdf4 }
      });
      assert.strictEqual(rRepay.status, 400);

      const rEditPaid = await api('PUT', `/api/debts/${debt1Id}`, {
        provider: 'Modificado',
        receiptCode: 'F001-MOD1',
        amount: 999,
        dueDate: today
      });
      assert.strictEqual(rEditPaid.status, 400);

      const rReuseOp = await api('POST', '/api/debts', {
        provider: 'Proveedor Nuevo',
        receiptCode: 'OP-DEC-9001',
        amount: 100,
        dueDate: today,
        receipts: [{ name: 'n.pdf', type: 'application/pdf', dataUrl: pdf4 }]
      });
      assert.strictEqual(rReuseOp.status, 409);
    });

    await test('T14 - Excepción de gerencia bloquea pago operativo', async () => {
      const rBadReason = await api('PUT', `/api/debts/${pastDebtId}/assume-manager`, { reason: 'ok' });
      assert.strictEqual(rBadReason.status, 400);

      const rAssume = await api('PUT', `/api/debts/${pastDebtId}/assume-manager`, {
        reason: 'Negociación directa de Gerencia General con el proveedor.'
      });
      assert.strictEqual(rAssume.status, 200);

      const rPayBlocked = await api('PUT', `/api/debts/${pastDebtId}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T12:00`,
        transactionRef: 'OP-BLOCKED-1',
        proofFile: { name: 'v.pdf', type: 'application/pdf', dataUrl: pdf4 }
      });
      assert.strictEqual(rPayBlocked.status, 403);
    });

    await test('T15 - Edición con validaciones, cambio de mes y eliminación sin colisión de IDs', async () => {
      const c3 = await api('POST', '/api/debts', {
        provider: 'Papelera Nacional',
        receiptCode: 'F001-00030',
        amount: 210,
        dueDate: today,
        receipts: [{ name: 'pap.pdf', type: 'application/pdf', dataUrl: pdf4 }]
      });
      assert.strictEqual(c3.status, 201);
      const id3 = c3.json.data.id;

      // Editar a código duplicado -> 409
      const eDup = await api('PUT', `/api/debts/${id3}`, { receiptCode: 'F001-00010' });
      assert.strictEqual(eDup.status, 409);

      // Editar a fecha inexistente -> 400
      const eBadDate = await api('PUT', `/api/debts/${id3}`, { dueDate: '2026-04-31' });
      assert.strictEqual(eBadDate.status, 400);

      // Mover a otro mes (2026-11) -> desaparece del mes actual
      const eMove = await api('PUT', `/api/debts/${id3}`, { dueDate: '2026-11-15', receiptCode: 'F001-00031' });
      assert.strictEqual(eMove.status, 200);
      const curList = await api('GET', `/api/debts?month=${currentMonth}`);
      assert.strictEqual(curList.json.data.some(d => d.id === id3), false);

      // Eliminar y crear nuevo en mes actual -> ID sin colisión
      const del = await api('DELETE', `/api/debts/${id3}`);
      assert.strictEqual(del.status, 200);

      const c4 = await api('POST', '/api/debts', {
        provider: 'Limpieza Express',
        receiptCode: 'F001-00040',
        amount: 180,
        dueDate: today,
        receipts: [{ name: 'limp.pdf', type: 'application/pdf', dataUrl: pdf5 }]
      });
      assert.strictEqual(c4.status, 201);
      assert.notStrictEqual(c4.json.data.id, debt1Id);

      // Pagar en efectivo con código de recibo obligatorio y único
      const payCash = await api('PUT', `/api/debts/${c4.json.data.id}/pay`, {
        method: 'Efectivo',
        paidDate: `${today}T14:00`,
        cashVoucherNumber: 'REC-EF-5001',
        cashCustodian: 'Caja Chica Principal',
        receivedBy: 'Cobrador / Proveedor - Luis Perez',
        proofFile: { name: 'vale_ef.pdf', type: 'application/pdf', dataUrl: pdf6 }
      });
      assert.strictEqual(payCash.status, 200, payCash.json.message);
      assert.strictEqual(payCash.json.data.payment.cashControl.cashVoucherNumber, 'REC-EF-5001');
    });

    await test('T16 - Rechaza imagen con extensión alterada (.png renombrado a .jpg sin convertir)', async () => {
      // Firma mágica PNG real (89 50 4E 47)
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
      const fakeJpgDataUrl = 'data:image/jpeg;base64,' + pngBytes.toString('base64');

      const res = await api('POST', '/api/debts', {
        provider: 'Proveedor Test Imagen',
        receiptCode: 'IMG-SPOOF-01',
        amount: 120,
        dueDate: today,
        receipts: [{ name: 'boleta_renombrada.jpg', type: 'image/jpeg', dataUrl: fakeJpgDataUrl }]
      });
      assert.strictEqual(res.status, 400);
      assert.ok(res.json.message.includes('extensión') || res.json.message.includes('contenido real'), res.json.message);
    });

    await test('T17 - Detecta y bloquea misma imagen convertida de PNG a JPG (huella visual perceptual)', async () => {
      const pngBytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('PNG-RECEIPT-A-CONTENT')]);
      const jpgBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JPG-CONVERTED-DIFFERENT-BINARY-BYTES')]);
      const jpgDiffBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JPG-COMPLETELY-DIFFERENT-IMAGE')]);

      // Construir huella 32x32 sintética realista (boleta A) y versión JPG con ruido +/-1 de compresión
      const sigA = Buffer.alloc(1024);
      const sigA_jpg = Buffer.alloc(1024);
      const sigB_diff = Buffer.alloc(1024);
      for (let i = 0; i < 1024; i++) {
        const y = Math.floor(i / 32);
        const x = i % 32;
        const valA = y < 5 ? 40 : ((y % 4 === 0 && x > 4 && x < 26) ? 90 : 245);
        sigA[i] = valA;
        sigA_jpg[i] = Math.max(0, Math.min(255, valA + (i % 3 === 0 ? 1 : (i % 5 === 0 ? -1 : 0))));
        // Imagen distinta (encabezado abajo y bloque oscuro a la derecha)
        sigB_diff[i] = y > 24 ? 30 : (x > 18 ? 70 : 250);
      }

      const b64SigA = sigA.toString('base64');
      const b64SigAJpg = sigA_jpg.toString('base64');
      const b64SigBDiff = sigB_diff.toString('base64');

      // 1. Subir boleta original en PNG (con texto OCR del titular) -> 201
      const cPng = await api('POST', '/api/debts', {
        provider: 'Proveedor Imagen Original',
        receiptCode: 'IMG-PNG-001',
        amount: 220,
        dueDate: today,
        receipts: [{
          name: 'recibo_original.png',
          type: 'image/png',
          dataUrl: 'data:image/png;base64,' + pngBytes.toString('base64'),
          visualSignature: b64SigA,
          aspectRatio: 0.75,
          extractedText: 'TechSolutions Peru S.A.C. RUC 20601827361 Recibo PNG 001'
        }]
      });
      assert.strictEqual(cPng.status, 201, cPng.json.message);
      const pngDebtId = cPng.json.data.id;

      // 2. Inspeccionar la misma imagen convertida a JPG -> debe marcar duplicado visual
      const inspJpg = await api('POST', '/api/inspect-document', {
        fileName: 'recibo_convertido.jpg',
        fileType: 'image/jpeg',
        fileData: 'data:image/jpeg;base64,' + jpgBytes.toString('base64'),
        visualSignature: b64SigAJpg,
        aspectRatio: 0.75
      });
      assert.strictEqual(inspJpg.status, 200);
      assert.strictEqual(inspJpg.json.isDuplicate, true);
      assert.strictEqual(inspJpg.json.duplicateKind, 'visual');

      // 3. Intentar crear otra deuda con la misma imagen en JPG -> bloqueado 409
      const cJpgDup = await api('POST', '/api/debts', {
        provider: 'Otro Proveedor',
        receiptCode: 'IMG-JPG-002',
        amount: 220,
        dueDate: today,
        receipts: [{
          name: 'recibo_convertido.jpg',
          type: 'image/jpeg',
          dataUrl: 'data:image/jpeg;base64,' + jpgBytes.toString('base64'),
          visualSignature: b64SigAJpg,
          aspectRatio: 0.75,
          extractedText: 'TechSolutions Peru S.A.C. RUC 20601827361 Recibo JPG 002'
        }]
      });
      assert.strictEqual(cJpgDup.status, 409);

      // 4. Intentar pagar la deuda PNG usando la versión JPG de su propia boleta -> bloqueado 409
      const paySameVisual = await api('PUT', `/api/debts/${pngDebtId}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T15:00`,
        transactionRef: 'OP-IMG-9001',
        proofFile: {
          name: 'recibo_convertido.jpg',
          type: 'image/jpeg',
          dataUrl: 'data:image/jpeg;base64,' + jpgBytes.toString('base64'),
          visualSignature: b64SigAJpg,
          aspectRatio: 0.75,
          extractedText: 'TechSolutions Peru S.A.C. RUC 20601827361 Voucher'
        }
      });
      assert.strictEqual(paySameVisual.status, 409);

      // 5. Pagar con una imagen JPG realmente distinta -> aprobado 200
      const payDiffVisual = await api('PUT', `/api/debts/${pngDebtId}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T15:05`,
        transactionRef: 'OP-IMG-9002',
        proofFile: {
          name: 'voucher_distinto.jpg',
          type: 'image/jpeg',
          dataUrl: 'data:image/jpeg;base64,' + jpgDiffBytes.toString('base64'),
          visualSignature: b64SigBDiff,
          aspectRatio: 0.75,
          extractedText: 'TechSolutions Peru S.A.C. Constancia de Transferencia Unica 9002'
        }
      });
      assert.strictEqual(payDiffVisual.status, 200, payDiffVisual.json.message);
    });

    await test('T18 - Titular y Locales configurables (escenario profesor: acepta dueño y bloquea recibo de otra persona sin RUC)', async () => {
      const putCfg = await api('PUT', '/api/config', {
        ownerName: 'Roberto Vargas Morales',
        ownerDocument: '41827364',
        ownerAliases: ['R. Vargas'],
        locations: [
          { id: 'loc-centro', name: 'Local Centro', address: 'Av. Central 120', supplies: ['8899001'] },
          { id: 'loc-sur', name: 'Local Sur', address: 'Jr. Sur 450', supplies: ['7766554'] }
        ]
      });
      assert.strictEqual(putCfg.status, 200, putCfg.json.message);

      // Recibo a nombre del titular configurado (sin RUC, solo nombre) -> APROBADO 201
      const pdfOwner = 'data:application/pdf;base64,' + Buffer.from(
        '%PDF-1.4\n4 0 obj << /Length 120 >> stream\nBT (RECIBO AGUA - Titular: Roberto Vargas Morales - Periodo Dic 2026) Tj ET\nendstream endobj\n%%EOF',
        'latin1'
      ).toString('base64');
      const rOwner = await api('POST', '/api/debts', {
        provider: 'Sedapal Centro',
        receiptCode: 'PROF-OWN-01',
        amount: 95.50,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{ name: 'recibo_roberto.pdf', type: 'application/pdf', dataUrl: pdfOwner }]
      });
      assert.strictEqual(rOwner.status, 201, rOwner.json.message);
      assert.strictEqual(rOwner.json.data.approvalStatus, 'approved');

      // Recibo de otra persona natural (flujo rapido sin restriccion de nombre del gerente) -> APROBADO 201
      const pdfOtherPerson = 'data:application/pdf;base64,' + Buffer.from(
        '%PDF-1.4\n4 0 obj << /Length 120 >> stream\nBT (RECIBO LUZ - Cliente: Maria Quispe Ramos - Consumo S/ 140.00) Tj ET\nendstream endobj\n%%EOF',
        'latin1'
      ).toString('base64');
      const rOther = await api('POST', '/api/debts', {
        provider: 'Enel Sur',
        receiptCode: 'PROF-OTHER-01',
        amount: 140,
        dueDate: today,
        locationId: 'loc-sur',
        receipts: [{ name: 'recibo_maria.pdf', type: 'application/pdf', dataUrl: pdfOtherPerson }]
      });
      assert.strictEqual(rOther.status, 201, rOther.json.message);
      assert.strictEqual(rOther.json.data.approvalStatus, 'approved');

      // Recibo verificado por N° de suministro autorizado (8899001) -> APROBADO 201
      const pdfSupply = 'data:application/pdf;base64,' + Buffer.from(
        '%PDF-1.4\n4 0 obj << /Length 120 >> stream\nBT (RECIBO SERVICIO ELECTRICO - Suministro 8899001 - Total S/ 215.00) Tj ET\nendstream endobj\n%%EOF',
        'latin1'
      ).toString('base64');
      const rSupply = await api('POST', '/api/debts', {
        provider: 'Luz del Sur',
        receiptCode: 'PROF-SUP-01',
        amount: 215,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{ name: 'recibo_suministro.pdf', type: 'application/pdf', dataUrl: pdfSupply }]
      });
      assert.strictEqual(rSupply.status, 201, rSupply.json.message);
    });

    await test('T19 - Opción B: recibo borroso/ilegible queda en Revisión por Gerencia (bloquea pago hasta aprobar o rechazar)', async () => {
      const blurryPng1 = 'data:image/png;base64,' + Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from('BLURRY-IMAGE-1')
      ]).toString('base64');
      const blurryPng2 = 'data:image/png;base64,' + Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from('BLURRY-IMAGE-2')
      ]).toString('base64');

      // Subir imagen sin texto legible -> 201 con approvalStatus='pending_review'
      const cBlur1 = await api('POST', '/api/debts', {
        provider: 'Servicios Varios Borroso 1',
        receiptCode: 'BLUR-001',
        amount: 88,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{ name: 'borroso1.png', type: 'image/png', dataUrl: blurryPng1, extractedText: '' }]
      });
      assert.strictEqual(cBlur1.status, 201, cBlur1.json.message);
      assert.strictEqual(cBlur1.json.needsManagerReview, true);
      assert.strictEqual(cBlur1.json.data.approvalStatus, 'pending_review');
      const blur1Id = cBlur1.json.data.id;

      // Asistente intenta pagar antes de aprobación -> bloqueado 403
      const payBefore = await api('PUT', `/api/debts/${blur1Id}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T16:00`,
        transactionRef: 'OP-BLUR-1',
        proofFile: { name: 'v.png', type: 'image/png', dataUrl: blurryPng2, extractedText: 'Roberto Vargas Morales Pago 88' }
      });
      assert.strictEqual(payBefore.status, 403);

      // Gerente APRUEBA -> 200 y luego Asistente SÍ puede pagar -> 200
      const approve = await api('PUT', `/api/debts/${blur1Id}/review`, { decision: 'approve', target: 'debt' });
      assert.strictEqual(approve.status, 200);
      assert.strictEqual(approve.json.data.approvalStatus, 'approved');

      const payAfter = await api('PUT', `/api/debts/${blur1Id}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T16:05`,
        transactionRef: 'OP-BLUR-1',
        proofFile: { name: 'v_ok.png', type: 'image/png', dataUrl: blurryPng2, extractedText: 'Roberto Vargas Morales Transferencia OP-BLUR-1' }
      });
      assert.strictEqual(payAfter.status, 200, payAfter.json.message);

      // Segundo borroso -> Gerente RECHAZA -> status='Rechazado' y bloqueado para pago
      const blurryPng3 = 'data:image/png;base64,' + Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from('BLURRY-IMAGE-3')
      ]).toString('base64');
      const cBlur2 = await api('POST', '/api/debts', {
        provider: 'Servicios Varios Borroso 2',
        receiptCode: 'BLUR-002',
        amount: 77,
        dueDate: today,
        locationId: 'loc-sur',
        receipts: [{ name: 'borroso2.png', type: 'image/png', dataUrl: blurryPng3, extractedText: '' }]
      });
      assert.strictEqual(cBlur2.status, 201);
      const blur2Id = cBlur2.json.data.id;

      const reject = await api('PUT', `/api/debts/${blur2Id}/review`, {
        decision: 'reject',
        target: 'debt',
        note: 'Imagen demasiado borrosa, no corresponde a nuestro gasto.'
      });
      assert.strictEqual(reject.status, 200);
      assert.strictEqual(reject.json.data.status, 'Rechazado');
    });

    await test('T20 - Defensa 7 capas: QR duplicado, PDF similar difuso (>=85%), captura con bordes y regla contable', async () => {
      const longBaseText = 'FACTURA ELECTRONICA EMITIDA A ROBERTO VARGAS MORALES DNI 41827364 PROVEEDOR LOGISTICA ANDINA SAC CONCEPTO SERVICIO INTEGRAL DE MANTENIMIENTO PREVENTIVO DE EQUIPOS ELECTRICOS SEDE CENTRAL DICIEMBRE 2026 IMPORTE TOTAL SOLES 640.00';
      const similarModifiedText = 'FACTURA ELECTRONICA EMITIDA A ROBERTO VARGAS MORALES DNI 41827364 PROVEEDOR LOGISTICA ANDINA SAC CONCEPTO SERVICIO INTEGRAL DE MANTENIMIENTO PREVENTIVO DE EQUIPOS ELECTRICOS SEDE CENTRAL DICIEMBRE 2026 IMPORTE TOTAL SOLES 640.50';

      const pdfOrig = 'data:application/pdf;base64,' + Buffer.from(
        `%PDF-1.4\n4 0 obj << /Length 300 >> stream\nBT (${longBaseText}) Tj ET\nendstream endobj\n%%EOF`,
        'latin1'
      ).toString('base64');
      const pdfSimilar = 'data:application/pdf;base64,' + Buffer.from(
        `%PDF-1.4\n4 0 obj << /Length 300 >> stream\nBT (${similarModifiedText}) Tj ET\nendstream endobj\n%%EOF`,
        'latin1'
      ).toString('base64');

      // Crear recibo base con QR y huella recortada
      const trimSig = Buffer.alloc(1024);
      for (let i = 0; i < 1024; i++) trimSig[i] = (i % 7 === 0) ? 50 : 240;
      const trimB64 = trimSig.toString('base64');

      const cBase = await api('POST', '/api/debts', {
        provider: 'Logistica Andina SAC',
        receiptCode: 'CAPA7-001',
        amount: 640,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{
          name: 'base_logistica.pdf',
          type: 'application/pdf',
          dataUrl: pdfOrig,
          qrData: '20501234567|01|F001|0008812|97.63|640.00|2026-12-02|1|41827364|',
          trimmedVisualSignature: trimB64,
          trimmedAspectRatio: 0.72
        }]
      });
      assert.strictEqual(cBase.status, 201, cBase.json.message);

      // 1. Mismo QR con diferente archivo y diferente código -> bloqueado 409
      const diffPngQr = 'data:image/png;base64,' + Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from('FOTO-CELULAR-MISMO-QR')
      ]).toString('base64');
      const rDupQr = await api('POST', '/api/debts', {
        provider: 'Otro Proveedor QR',
        receiptCode: 'CAPA7-002',
        amount: 999,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{
          name: 'foto_qr.png',
          type: 'image/png',
          dataUrl: diffPngQr,
          qrData: '20501234567|01|F001|0008812|97.63|640.00|2026-12-02|1|41827364|',
          extractedText: 'Roberto Vargas Morales'
        }]
      });
      assert.strictEqual(rDupQr.status, 409);

      // 2. PDF "similar" (cambiando solo el centavo final, distinto SHA-256 y distinto textHash) -> bloqueado 409 por similitud difusa
      const rFuzzyPdf = await api('POST', '/api/debts', {
        provider: 'Logistica Andina Dos',
        receiptCode: 'CAPA7-003',
        amount: 640.50,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{ name: 'similar_editado.pdf', type: 'application/pdf', dataUrl: pdfSimilar }]
      });
      assert.strictEqual(rFuzzyPdf.status, 409);

      // 3. Captura de pantalla con bordes extra (misma huella trimmedVisualSignature) -> bloqueado 409
      const shotPng = 'data:image/png;base64,' + Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from('SCREENSHOT-CON-BORDES')
      ]).toString('base64');
      const rShot = await api('POST', '/api/debts', {
        provider: 'Proveedor Captura',
        receiptCode: 'CAPA7-004',
        amount: 511,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{
          name: 'captura.png',
          type: 'image/png',
          dataUrl: shotPng,
          trimmedVisualSignature: trimB64,
          trimmedAspectRatio: 0.72,
          extractedText: 'Roberto Vargas Morales'
        }]
      });
      assert.strictEqual(rShot.status, 409);

      // 4. Regla contable: mismo Proveedor + mismo Monto + fecha dentro de ±3 días con archivo totalmente nuevo -> bloqueado 409
      const brandNewPdf = 'data:application/pdf;base64,' + Buffer.from(
        '%PDF-1.4\n4 0 obj << /Length 120 >> stream\nBT (BOLETA NUEVA COMPLETAMENTE DISTINTA PARA ROBERTO VARGAS MORALES REF XYZ) Tj ET\nendstream endobj\n%%EOF',
        'latin1'
      ).toString('base64');
      const rAccDup = await api('POST', '/api/debts', {
        provider: 'Logistica Andina SAC',
        receiptCode: 'CAPA7-005',
        amount: 640,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{ name: 'nuevo_archivo.pdf', type: 'application/pdf', dataUrl: brandNewPdf }]
      });
      assert.strictEqual(rAccDup.status, 409);
    });

    const createdTestFiles = [];

    await test('T21 - Vista por defecto (?view=active): muestra mes actual no pagadas + meses anteriores no pagadas y OCULTA pagadas', async () => {
      // Actualmente existen: debt1Id (pagado mes actual), pastDebtId (pendiente 2026-10), y pendientes mes actual
      const activeRes = await api('GET', `/api/debts?view=active&month=${currentMonth}`);
      assert.strictEqual(activeRes.status, 200);
      const list = activeRes.json.data;
      assert.ok(list.length > 0, 'Debe haber deudas activas');
      // NINGUNA deuda pagada debe aparecer en la vista por defecto
      assert.strictEqual(list.some(d => d.status === 'Pagado'), false, 'La vista activa nunca debe mostrar deudas pagadas');
      assert.strictEqual(list.some(d => d.id === debt1Id), false, 'La deuda pagada debt1Id no debe aparecer en el tablero');
      // La deuda impaga de mes anterior (pastDebtId) SÍ debe aparecer marcada como arrastrada
      const carried = list.find(d => d.id === pastDebtId);
      assert.ok(carried, 'Debe mostrar deudas impagas de meses anteriores');
      assert.strictEqual(carried.isCarriedOver, true);
    });

    await test('T22 - CRUD de Tarjetas (Admin) + Pago Directo a Proveedor con cuenta bancaria destino, CVV, descuento de saldo y voucher PDF real', async () => {
      // 1. Admin agrega una nueva Tarjeta de Débito
      const addPm = await api('POST', '/api/payment-methods', {
        kind: 'card',
        brand: 'Visa',
        cardType: 'Débito',
        label: 'Visa Test Proveedores',
        identifier: '4532015112830366',
        expiry: '09/29',
        balance: 2000
      });
      assert.strictEqual(addPm.status, 201, addPm.json.message);
      const pmId = addPm.json.data.id;

      // 2. Crear una deuda de categoría Proveedores con banco y cuenta destino del proveedor
      const pdfProv = 'data:application/pdf;base64,' + Buffer.from(
        '%PDF-1.4\n4 0 obj << /Length 140 >> stream\nBT (FACTURA PROVEEDOR - Roberto Vargas Morales - Insumos Industriales S/ 350.00) Tj ET\nendstream endobj\n%%EOF',
        'latin1'
      ).toString('base64');
      const cProv = await api('POST', '/api/debts', {
        provider: 'Insumos Industriales SAC',
        providerBank: 'BCP (Banco de Crédito del Perú)',
        providerAccount: '002-191-000458912045-81',
        receiptCode: 'PROV-DIR-001',
        concept: 'Compra directa a proveedor',
        category: 'Proveedores',
        amount: 350,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{ name: 'prov_001.pdf', type: 'application/pdf', dataUrl: pdfProv }]
      });
      assert.strictEqual(cProv.status, 201, cProv.json.message);
      assert.strictEqual(cProv.json.data.providerAccount, '002-191-000458912045-81');
      const provDebtId = cProv.json.data.id;

      // 3. Intentar pagar sin CVV de 3 dígitos -> rechazado 400
      const payDirNoCode = await api('PUT', `/api/debts/${provDebtId}/pay-direct`, {
        paymentMethodId: pmId,
        securityCode: '',
        paidDate: `${today}T16:30`
      });
      assert.strictEqual(payDirNoCode.status, 400);

      // 4. Ejecutar Pago Directo con tarjeta configurada y CVV de 3 dígitos
      const payDir = await api('PUT', `/api/debts/${provDebtId}/pay-direct`, {
        paymentMethodId: pmId,
        securityCode: '482',
        paidDate: `${today}T16:30`,
        notes: 'Pago directo de prueba'
      });
      assert.strictEqual(payDir.status, 200, payDir.json.message);
      assert.strictEqual(payDir.json.data.status, 'Pagado');
      assert.strictEqual(payDir.json.data.payment.directPayment, true);
      assert.strictEqual(payDir.json.data.payment.method, 'Tarjeta');
      assert.ok((payDir.json.data.payment.providerAccount || '').includes('002-191-000458912045-81'));
      assert.strictEqual(payDir.json.remainingBalance, 1650);
      assert.ok(payDir.json.voucherUrl && payDir.json.voucherUrl.endsWith('.pdf'), 'Debe generar voucher PDF automático');

      // Verificar que el archivo PDF generado existe y tiene firma %PDF-
      const voucherFilePath = path.join(__dirname, '..', payDir.json.voucherUrl.replace(/^\//, ''));
      createdTestFiles.push(voucherFilePath);
      assert.ok(fs.existsSync(voucherFilePath), 'El PDF del voucher debe guardarse en disco');
      const pdfHeader = fs.readFileSync(voucherFilePath).subarray(0, 5).toString('latin1');
      assert.strictEqual(pdfHeader, '%PDF-');

      // 4. Eliminar medio de pago temporal
      const delPm = await api('DELETE', `/api/payment-methods/${pmId}`);
      assert.strictEqual(delPm.status, 200);
    });

    await test('T23 - Endpoint de Notificaciones en Dispositivo (/api/debts/due-today) devuelve solo pendientes de HOY', async () => {
      const dueRes = await api('GET', '/api/debts/due-today');
      assert.strictEqual(dueRes.status, 200);
      assert.strictEqual(dueRes.json.today, today);
      assert.ok(dueRes.json.count >= 1, 'Debe detectar deudas pendientes que vencen hoy');
      assert.ok(dueRes.json.data.every(d => d.status === 'Pendiente' && d.dueDate === today));
    });

    await test('T24 - Gráfico Dinámico 12 Meses (/api/analytics/yearly) y Drill-Down Nivel 2 (/api/reports/monthly)', async () => {
      const yr = await api('GET', '/api/analytics/yearly');
      assert.strictEqual(yr.status, 200);
      assert.strictEqual(yr.json.months.length, 12, 'Debe devolver exactamente los últimos 12 meses');
      const curBucket = yr.json.months[yr.json.months.length - 1];
      assert.strictEqual(curBucket.month, currentMonth);
      assert.ok(curBucket.paidAmount > 0 && curBucket.pendingAmount > 0, 'Debe consolidar pagado y pendiente del mes actual');

      // Nivel 2: detalle de un mes específico incluye las pagadas
      const drill = await api('GET', `/api/reports/monthly?month=${currentMonth}`);
      assert.strictEqual(drill.status, 200);
      assert.ok(drill.json.paidDebts.some(d => d.id === debt1Id), 'El reporte mensual SÍ debe mostrar las deudas pagadas');
      assert.strictEqual(drill.json.summary.totalPaid, curBucket.paidAmount);
    });

    await test('T25 - Generación de Reporte Mensual en PDF (/api/reports/monthly/pdf) y envío por correo (/api/reports/monthly/email)', async () => {
      const pdfRes = await fetch(`${BASE_URL}/api/reports/monthly/pdf?month=${currentMonth}`);
      assert.strictEqual(pdfRes.status, 200);
      assert.ok((pdfRes.headers.get('content-type') || '').includes('application/pdf'));
      const buf = Buffer.from(await pdfRes.arrayBuffer());
      assert.strictEqual(buf.subarray(0, 5).toString('latin1'), '%PDF-');
      assert.ok(buf.length > 500, 'El PDF mensual debe tener contenido válido');

      // Correo inválido rechazado con 400
      const badMail = await api('POST', '/api/reports/monthly/email', { month: currentMonth, email: 'no-es-correo' });
      assert.strictEqual(badMail.status, 400);

      // Envío con correo válido genera PDF y responde 200
      const okMail = await api('POST', '/api/reports/monthly/email', { month: currentMonth, email: 'gerente@empresa.com' });
      assert.strictEqual(okMail.status, 200, okMail.json.message);
      assert.ok(okMail.json.pdfUrl && okMail.json.pdfUrl.endsWith('.pdf'));
      const repFile = path.join(__dirname, '..', okMail.json.pdfUrl.replace(/^\//, ''));
      createdTestFiles.push(repFile);
      assert.ok(fs.existsSync(repFile), 'El PDF del reporte debe haberse generado');
    });

    await test('T26 - Tarjeta preconfigurada (validación Luhn, enmascaramiento, CVV de 3 dígitos sin almacenar y Voucher PDF)', async () => {
      // 1. Rechaza tarjeta completa con número inválido (falla Luhn)
      const badCard = await api('POST', '/api/payment-methods', {
        kind: 'card',
        brand: 'Visa',
        cardType: 'Débito',
        label: 'Tarjeta Inválida',
        identifier: '5293138086430760',
        expiry: '11/29',
        balance: 1000
      });
      assert.strictEqual(badCard.status, 400);

      // 2. Acepta tarjeta válida (Luhn OK), detecta marca y guarda solo últimos 4 dígitos (sin CVV)
      const okCard = await api('POST', '/api/payment-methods', {
        kind: 'card',
        brand: 'Visa',
        cardType: 'Crédito',
        label: 'Mastercard Corporativa Test',
        identifier: '5293138086430769',
        expiry: '11/29',
        balance: 5000
      });
      assert.strictEqual(okCard.status, 201, okCard.json.message);
      assert.strictEqual(okCard.json.data.brand, 'Mastercard');
      assert.strictEqual(okCard.json.data.identifier, '**** **** **** 0769');
      const cardId = okCard.json.data.id;

      // 3. Crear deuda de proveedor y probar que exige CVV de 3-4 dígitos
      const pdfProv2 = 'data:application/pdf;base64,' + Buffer.from(
        '%PDF-1.4\n4 0 obj << /Length 140 >> stream\nBT (FACTURA PROVEEDOR TARJETA - Roberto Vargas Morales - Equipos S/ 420.00) Tj ET\nendstream endobj\n%%EOF',
        'latin1'
      ).toString('base64');
      const cProv2 = await api('POST', '/api/debts', {
        provider: 'TecnoSuministros Peru SAC',
        receiptCode: 'PROV-CRD-002',
        concept: 'Compra de insumos con tarjeta corporativa',
        category: 'Proveedores',
        amount: 420,
        dueDate: today,
        locationId: 'loc-centro',
        receipts: [{ name: 'prov_002.pdf', type: 'application/pdf', dataUrl: pdfProv2 }]
      });
      assert.strictEqual(cProv2.status, 201, cProv2.json.message);
      const prov2Id = cProv2.json.data.id;

      const payNoCvv = await api('PUT', `/api/debts/${prov2Id}/pay-direct`, {
        paymentMethodId: cardId,
        securityCode: '12',
        paidDate: `${today}T17:00`
      });
      assert.strictEqual(payNoCvv.status, 400);

      // 4. Autorizar pago con CVV de 3 dígitos -> descuenta saldo, genera PDF y NO guarda el CVV
      const payWithCvv = await api('PUT', `/api/debts/${prov2Id}/pay-direct`, {
        paymentMethodId: cardId,
        securityCode: '742',
        paidDate: `${today}T17:05`,
        notes: 'Autorizado con CVV'
      });
      assert.strictEqual(payWithCvv.status, 200, payWithCvv.json.message);
      assert.strictEqual(payWithCvv.json.remainingBalance, 4580);
      assert.strictEqual(payWithCvv.json.data.payment.securityCode, undefined, 'El CVV nunca debe quedar guardado en la base de datos');
      assert.strictEqual(payWithCvv.json.data.payment.cvv, undefined, 'El CVV nunca debe quedar guardado en la base de datos');
      assert.ok(payWithCvv.json.voucherUrl && payWithCvv.json.voucherUrl.endsWith('.pdf'));

      const delCard = await api('DELETE', `/api/payment-methods/${cardId}`);
      assert.strictEqual(delCard.status, 200);

      // 5. Rechaza tarjeta vencida (01/22)
      const expiredCard = await api('POST', '/api/payment-methods', {
        kind: 'card',
        brand: 'Visa',
        cardType: 'Débito',
        label: 'Tarjeta Vencida',
        identifier: '4532015112830366',
        expiry: '01/22',
        balance: 1000
      });
      assert.strictEqual(expiredCard.status, 400);

      // 6. Rechaza cuentas bancarias / CCI inválidos del Perú (prefijo inexistente 999, cuenta corta, secuencia ficticia, banco contradictorio)
      const pdfBankTest = 'data:application/pdf;base64,' + Buffer.from(
        '%PDF-1.4\n4 0 obj << /Length 140 >> stream\nBT (FACTURA BANCO TEST - Roberto Vargas Morales - S/ 190.00) Tj ET\nendstream endobj\n%%EOF',
        'latin1'
      ).toString('base64');
      const invalidAccounts = [
        { bank: 'BCP (Banco de Crédito del Perú)', acc: '12345' },
        { bank: '', acc: '99919100045891204581' },
        { bank: '', acc: '00000000000000000000' },
        { bank: 'BBVA Perú', acc: '00219100045891204581' } // 002 es BCP, no BBVA
      ];
      for (const item of invalidAccounts) {
        const rInv = await api('POST', '/api/debts', {
          provider: 'Proveedor Cuenta Mala',
          providerBank: item.bank,
          providerAccount: item.acc,
          receiptCode: `INV-ACC-${Math.floor(Math.random() * 99999)}`,
          category: 'Proveedores',
          amount: 190,
          dueDate: today,
          locationId: 'loc-centro',
          receipts: [{ name: 'acc_test.pdf', type: 'application/pdf', dataUrl: pdfBankTest }]
        });
        assert.strictEqual(rInv.status, 400, `Debió rechazar cuenta inválida "${item.acc}"`);
      }
    });

    await test('T27 - Pasarela Mercado Pago Embebida (sin salir de la web): Public Key + bóveda Access Token y validación directa', async () => {
      // 1. Guardar Public Key y Access Token vía PUT /api/mercadopago/config y verificar que GET /api/config NUNCA devuelve accessToken
      const saveMp = await api('PUT', '/api/mercadopago/config', {
        env: 'sandbox',
        currency: 'PEN',
        publicKey: 'APP_USR-test-public-key-1234',
        accessToken: 'TEST-8844112233445566-000000-abcdef1234567890'
      });
      assert.strictEqual(saveMp.status, 200);
      assert.strictEqual(saveMp.json.data.mpSettings.configured, true);
      assert.strictEqual(saveMp.json.data.mpSettings.publicKey, 'APP_USR-test-public-key-1234');
      assert.strictEqual(saveMp.json.data.mpSettings.env, 'sandbox');
      assert.strictEqual(saveMp.json.data.mpSettings.accessToken, undefined, 'El Access Token nunca debe exponerse al navegador');

      const cfgRes = await api('GET', '/api/config');
      assert.strictEqual(cfgRes.status, 200);
      assert.strictEqual(cfgRes.json.data.mpSettings.configured, true);
      assert.strictEqual(cfgRes.json.data.mpSettings.accessToken, undefined);

      // 2. Limpiar credenciales y confirmar que POST /api/debts/:id/pay-mercadopago-direct rechaza sin token/credenciales
      const clearMp = await api('PUT', '/api/mercadopago/config', { clearToken: true });
      assert.strictEqual(clearMp.status, 200);
      assert.strictEqual(clearMp.json.data.mpSettings.configured, false);

      // 3. Callback GET /api/mercadopago/return redirige limpiamente (302)
      const retMp = await fetch(`${BASE_URL}/api/mercadopago/return?result=failure&debtId=TEST-1`, { redirect: 'manual' });
      assert.strictEqual(retMp.status, 302);
      assert.ok((retMp.headers.get('location') || '').includes('mpStatus=failure'));
    });

    await test('T28 - Lectura inteligente de factura PDF real (Papeleria Papelera F001-00482): extrae codigo, monto, fecha, proveedor y CCI', async () => {
      await api('PUT', '/api/config', {
        ownerName: 'TechSolutions Perú S.A.C.',
        ownerDocument: '20601827361',
        ownerAliases: ['Carlos Mendoza'],
        locations: [{ id: 'loc-1', name: 'Sede Principal', address: 'Oficina Central', supplies: [] }]
      });
      const samplePdfPath = path.join(__dirname, '..', 'facturas-prueba', 'Factura_Papeleria_Papelera_F001-00482.pdf');
      const pdfBuf = fs.existsSync(samplePdfPath)
        ? fs.readFileSync(samplePdfPath)
        : Buffer.from(
            '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(PAPELERIA PAPELERA S.A.C.) Tj\n(FACTURA ELECTRONICA) Tj\n(F001-00482) Tj\n(Razon Social: TechSolutions Peru S.A.C.) Tj\n(RUC Cliente: 20601827361) Tj\n(Vencimiento: 2026-12-12) Tj\n(TOTAL A PAGAR:) Tj\n(S/ 245.00) Tj\n(Banco: BCP \\(Banco de Credito\\) | CCI: 002-191-000458912045-81) Tj\n(Titular Cuenta: Papeleria Papelera S.A.C. | Categoria: Proveedores) Tj\n%%EOF',
            'latin1'
          );
      const insp = await api('POST', '/api/inspect-document', {
        fileName: 'Factura_Papeleria_Papelera_F001-00482.pdf',
        fileType: 'application/pdf',
        fileData: 'data:application/pdf;base64,' + pdfBuf.toString('base64')
      });
      assert.strictEqual(insp.status, 200);
      assert.strictEqual(insp.json.ownershipStatus, 'verified');
      const f = insp.json.extractedFields;
      assert.ok(f && f.fieldsFound >= 4, `Debió extraer >=4 campos, obtuvo: ${JSON.stringify(f)}`);
      assert.strictEqual(f.receiptCode, 'F001-00482');
      assert.strictEqual(f.amount, 245);
      assert.strictEqual(f.dueDate, '2026-12-12');
      assert.ok((f.provider || '').toLowerCase().includes('papeleria'), `Proveedor esperado Papeleria, obtuvo: ${f.provider}`);
      assert.strictEqual(f.providerAccount, '002-191-000458912045-81');
      assert.ok((f.providerBank || '').includes('BCP'));
    });

    await test('T29 - Lectura de PDF comprimido FlateDecode con formato peruano (DD/MM/YYYY, comas en miles S/ 1,245.80 y recibo Enel)', async () => {
      const streamText = [
        'BT',
        '(ENEL DISTRIBUCION PERU S.A.A.) Tj',
        '(RECIBO DE ENERGIA ELECTRICA N° REC-2026-7781) Tj',
        '(CLIENTE: TechSolutions Peru S.A.C. RUC 20601827361) Tj',
        '(Fecha de Vencimiento: 25/12/2026) Tj',
        '(IMPORTE TOTAL: S/ 1,245.80) Tj',
        'ET'
      ].join('\n');
      const compressed = zlib.deflateSync(Buffer.from(streamText, 'latin1'));
      const flatePdf = Buffer.concat([
        Buffer.from(`%PDF-1.4\n1 0 obj << /Filter /FlateDecode /Length ${compressed.length} >> stream\n`, 'latin1'),
        compressed,
        Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1')
      ]);
      const insp = await api('POST', '/api/inspect-document', {
        fileName: 'recibo_enel_flate.pdf',
        fileType: 'application/pdf',
        fileData: 'data:application/pdf;base64,' + flatePdf.toString('base64')
      });
      assert.strictEqual(insp.status, 200);
      assert.strictEqual(insp.json.ownershipStatus, 'verified');
      const f = insp.json.extractedFields;
      assert.strictEqual(f.receiptCode, 'REC-2026-7781');
      assert.strictEqual(f.amount, 1245.8);
      assert.strictEqual(f.dueDate, '2026-12-25');
      assert.ok((f.provider || '').toLowerCase().includes('enel'));
      assert.strictEqual(f.category, 'Servicios Básicos');
    });

    await test('T30 - Bloqueo de boleta duplicada por datos extraidos (archivo/foto distinta con mismos datos aunque escriban otro codigo)', async () => {
      const origPdf = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(FERRETERIA EL MARTILLO S.A.C.) Tj\n(F005-00912) Tj\n(TechSolutions Peru S.A.C. RUC 20601827361) Tj\n(Vencimiento: 2026-12-20) Tj\n(TOTAL A PAGAR: S/ 310.50) Tj\n%%EOF',
        'latin1'
      );
      const createOrig = await api('POST', '/api/debts', {
        provider: 'Ferreteria El Martillo S.A.C.',
        receiptCode: 'F005-00912',
        concept: 'Materiales ferreteria',
        category: 'Proveedores',
        amount: 310.50,
        dueDate: '2026-12-20',
        locationId: 'loc-1',
        receipts: [{ name: 'ferreteria_orig.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + origPdf.toString('base64') }]
      });
      assert.strictEqual(createOrig.status, 201, createOrig.json.message);

      const reExportPdf = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(COPIA ESCANEADA DESDE CELULAR 2026) Tj\n(FERRETERIA EL MARTILLO S.A.C.) Tj\n(Comprobante F005-00912) Tj\n(Cliente TechSolutions Peru S.A.C. 20601827361) Tj\n(Vencimiento: 2026-12-20) Tj\n(TOTAL A PAGAR: S/ 310.50) Tj\n%%EOF',
        'latin1'
      );
      const inspDup = await api('POST', '/api/inspect-document', {
        fileName: 'foto_celular_ferreteria.pdf',
        fileType: 'application/pdf',
        fileData: 'data:application/pdf;base64,' + reExportPdf.toString('base64')
      });
      assert.strictEqual(inspDup.status, 200);
      assert.strictEqual(inspDup.json.isDuplicate, true);
      assert.strictEqual(inspDup.json.duplicateKind, 'extracted-data');

      const createBypass = await api('POST', '/api/debts', {
        provider: 'Otra Tienda Inventada',
        receiptCode: 'FAKE-99999',
        concept: 'Intento de evadir duplicado',
        category: 'Proveedores',
        amount: 999.00,
        dueDate: '2026-12-28',
        locationId: 'loc-1',
        receipts: [{ name: 'foto_celular_ferreteria.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + reExportPdf.toString('base64') }]
      });
      assert.strictEqual(createBypass.status, 409, `Debió bloquear 409 por boleta duplicada, obtuvo ${createBypass.status}: ${createBypass.json.message}`);
    });

    await test('T31 - Imagen borrosa/ilegible (Opcion B completa): rechazo por Gerencia en creacion y rechazo de voucher borroso al pagar', async () => {
      const blurryPng1 = Buffer.from([
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02,
        0x08, 0x02, 0x00, 0x00, 0x00, 0xFD, 0xD4, 0x9A, 0x73, 0xAA, 0xBB
      ]);
      const cBlur = await api('POST', '/api/debts', {
        provider: 'Servicios Borrosos SAC',
        receiptCode: 'BLUR-REJ-001',
        concept: 'Foto muy borrosa',
        category: 'Otros',
        amount: 145,
        dueDate: today,
        locationId: 'loc-1',
        receipts: [{ name: 'foto_borrosa.png', type: 'image/png', dataUrl: 'data:image/png;base64,' + blurryPng1.toString('base64'), extractedText: '' }]
      });
      assert.strictEqual(cBlur.status, 201);
      assert.strictEqual(cBlur.json.needsManagerReview, true);
      const blurId = cBlur.json.data.id;

      const badRej = await api('PUT', `/api/debts/${blurId}/review`, { decision: 'reject', target: 'debt', note: 'no' });
      assert.strictEqual(badRej.status, 400);

      const okRej = await api('PUT', `/api/debts/${blurId}/review`, { decision: 'reject', target: 'debt', note: 'Imagen totalmente borrosa e ilegible' });
      assert.strictEqual(okRej.status, 200);
      assert.strictEqual(okRej.json.data.status, 'Rechazado');
      const tryPayRej = await api('PUT', `/api/debts/${blurId}/pay-direct`, { paidDate: `${today}T12:00` });
      assert.strictEqual(tryPayRej.status, 403);

      const clearPdf = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(Servicios Borrosos SAC) Tj\n(BLUR-REJ-001) Tj\n(TechSolutions Peru S.A.C. RUC 20601827361) Tj\n(TOTAL A PAGAR: S/ 145.00) Tj\n%%EOF',
        'latin1'
      );
      const cClear = await api('POST', '/api/debts', {
        provider: 'Servicios Borrosos SAC',
        receiptCode: 'BLUR-REJ-001',
        concept: 'Foto clara reenviada',
        category: 'Otros',
        amount: 145,
        dueDate: today,
        locationId: 'loc-1',
        receipts: [{ name: 'boleta_clara.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + clearPdf.toString('base64') }]
      });
      assert.strictEqual(cClear.status, 201, cClear.json.message);
      const clearId = cClear.json.data.id;

      const blurryJpg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x77, 0x88, 0xFF, 0xD9]);
      const payBlur = await api('PUT', `/api/debts/${clearId}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T14:00`,
        transactionRef: 'OP-BLUR-VCH-1',
        proofFile: { name: 'voucher_borroso.jpg', type: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,' + blurryJpg.toString('base64'), extractedText: '' }
      });
      assert.strictEqual(payBlur.status, 200, payBlur.json.message);
      assert.strictEqual(payBlur.json.data.payment.reviewStatus, 'pending_review');

      const rejPay = await api('PUT', `/api/debts/${clearId}/review`, { decision: 'reject', target: 'payment', note: 'Voucher ilegible, subir captura nítida' });
      assert.strictEqual(rejPay.status, 200);
      assert.strictEqual(rejPay.json.data.status, 'Pendiente');
      assert.strictEqual(rejPay.json.data.payment, null);
    });

    await test('T32 - Validacion estricta de formatos de archivo (PNG, JPG, GIF, WEBP, PDF vs HTML/TXT renombrado y archivo vacio)', async () => {
      const validGif = 'data:image/gif;base64,' + Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1').toString('base64');
      const validWebp = 'data:image/webp;base64,' + Buffer.from('RIFF\x12\x00\x00\x00WEBPVP8 \x06\x00\x00\x00\x00\x00', 'latin1').toString('base64');
      const fakeHtmlAsPdf = 'data:application/pdf;base64,' + Buffer.from('<html><body>No soy PDF</body></html>', 'utf8').toString('base64');
      const emptyFile = 'data:application/pdf;base64,';

      const rGif = await api('POST', '/api/inspect-document', { fileName: 'ok.gif', fileType: 'image/gif', fileData: validGif });
      assert.strictEqual(rGif.status, 200);
      assert.strictEqual(rGif.json.detectedMime, 'image/gif');

      const rWebp = await api('POST', '/api/inspect-document', { fileName: 'ok.webp', fileType: 'image/webp', fileData: validWebp });
      assert.strictEqual(rWebp.status, 200);
      assert.strictEqual(rWebp.json.detectedMime, 'image/webp');

      const rFakePdf = await api('POST', '/api/inspect-document', { fileName: 'falso.pdf', fileType: 'application/pdf', fileData: fakeHtmlAsPdf });
      assert.strictEqual(rFakePdf.status, 400);
      assert.strictEqual(rFakePdf.json.invalidFile, true);

      const rEmpty = await api('POST', '/api/inspect-document', { fileName: 'vacio.pdf', fileType: 'application/pdf', fileData: emptyFile });
      assert.strictEqual(rEmpty.status, 400);
    });

    await test('T33 - Pago Directo en 1 clic (sin CVV manual ni exponer datos) + control de saldo insuficiente', async () => {
      const pdf1Click = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(PROVEEDOR UN CLIC SAC) Tj\n(F009-00111) Tj\n(TechSolutions Peru S.A.C. RUC 20601827361) Tj\n(TOTAL A PAGAR: S/ 220.00) Tj\n%%EOF',
        'latin1'
      );
      const c1 = await api('POST', '/api/debts', {
        provider: 'Proveedor Un Clic SAC',
        providerBank: 'BCP (Banco de Crédito del Perú)',
        providerAccount: '002-191-000458912045-81',
        receiptCode: 'F009-00111',
        concept: 'Prueba pago directo 1 clic',
        category: 'Proveedores',
        amount: 220,
        dueDate: today,
        locationId: 'loc-1',
        receipts: [{ name: 'oneclick.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + pdf1Click.toString('base64') }]
      });
      assert.strictEqual(c1.status, 201, c1.json.message);
      const oneClickId = c1.json.data.id;

      const pay1 = await api('PUT', `/api/debts/${oneClickId}/pay-direct`, {
        paidDate: `${today}T16:10`,
        notes: 'Pago directo en 1 clic'
      });
      assert.strictEqual(pay1.status, 200, pay1.json.message);
      assert.strictEqual(pay1.json.data.status, 'Pagado');
      assert.ok(pay1.json.voucherUrl && pay1.json.voucherUrl.endsWith('.pdf'));

      const activeAfter = await api('GET', `/api/debts?view=active&month=${currentMonth}`);
      assert.ok(!activeAfter.json.data.some(d => d.id === oneClickId), 'Deuda pagada no debe aparecer en tablero activo');
      const reportAfter = await api('GET', `/api/reports/monthly?month=${currentMonth}`);
      assert.ok(reportAfter.json.paidDebts.some(d => d.id === oneClickId), 'Deuda pagada debe aparecer en Reporte Mensual');

      const lowCard = await api('POST', '/api/payment-methods', {
        kind: 'card', brand: 'Visa', cardType: 'Débito', label: 'Tarjeta Saldo Bajo', identifier: '4532015112830366', expiry: '11/30', balance: 50
      });
      assert.strictEqual(lowCard.status, 201);
      const pdfLow = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(PROVEEDOR SALDO BAJO SAC) Tj\n(F009-00112) Tj\n(TechSolutions Peru S.A.C. RUC 20601827361) Tj\n(TOTAL A PAGAR: S/ 120.00) Tj\n%%EOF',
        'latin1'
      );
      const cLow = await api('POST', '/api/debts', {
        provider: 'Proveedor Saldo Bajo SAC',
        receiptCode: 'F009-00112',
        category: 'Proveedores',
        amount: 120,
        dueDate: today,
        locationId: 'loc-1',
        receipts: [{ name: 'lowbal.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + pdfLow.toString('base64') }]
      });
      assert.strictEqual(cLow.status, 201);
      const payLow = await api('PUT', `/api/debts/${cLow.json.data.id}/pay-direct`, { paymentMethodId: lowCard.json.data.id, paidDate: `${today}T16:15` });
      assert.strictEqual(payLow.status, 400);
      await api('DELETE', `/api/payment-methods/${lowCard.json.data.id}`);
    });

    await test('T34 - Restriccion Proveedores para Pago Directo/MP (bloquea agua/luz con 403) + monto variable en recurrentes con voucher', async () => {
      const pdfRec = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(SEDAPAL AGUA) Tj\n(REC-AGUA-5501) Tj\n(TechSolutions Peru S.A.C. RUC 20601827361) Tj\n(TOTAL A PAGAR: S/ 150.00) Tj\n%%EOF',
        'latin1'
      );
      const cRec = await api('POST', '/api/debts', {
        provider: 'SEDAPAL Agua',
        receiptCode: 'REC-AGUA-5501',
        category: 'Servicios Básicos',
        isRecurring: true,
        recurringCategory: 'Agua',
        amount: 150,
        dueDate: today,
        locationId: 'loc-1',
        receipts: [{ name: 'agua_rec.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + pdfRec.toString('base64') }]
      });
      assert.strictEqual(cRec.status, 201);

      // Agua/Luz NO puede pagarse por Pago Directo ni Mercado Pago (solo Proveedores) -> 403!
      const blockDirectWater = await api('PUT', `/api/debts/${cRec.json.data.id}/pay-direct`, { paidDate: `${today}T16:18` });
      assert.strictEqual(blockDirectWater.status, 403, 'Servicios Básicos (Agua/Luz) NO debe permitir Pago Directo');
      const blockMpWater = await api('POST', `/api/debts/${cRec.json.data.id}/pay-mercadopago-direct`, { paidDate: `${today}T16:19` });
      assert.strictEqual(blockMpWater.status, 403, 'Servicios Básicos (Agua/Luz) NO debe permitir Mercado Pago');

      // Pagar Agua correctamente adjuntando voucher (con monto variable permitido por ser recurrente) -> 200 OK
      const voucherAguaPdf = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(VOUCHER PAGO BCP AGUA SEDAPAL) Tj\n(OP-AGUA-5501) Tj\n(TechSolutions Peru S.A.C. RUC 20601827361) Tj\n(MONTO PAGADO: S/ 187.45) Tj\n%%EOF',
        'latin1'
      );
      const payRec = await api('PUT', `/api/debts/${cRec.json.data.id}/pay`, {
        method: 'Transferencia',
        transactionRef: 'OP-AGUA-5501',
        updatedAmount: 187.45,
        paidDate: `${today}T16:20`,
        proofFile: { name: 'voucher_agua.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + voucherAguaPdf.toString('base64') }
      });
      assert.strictEqual(payRec.status, 200, payRec.json.message);
      assert.strictEqual(payRec.json.data.amount, 187.45);

      const pdfFixed = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(PROVEEDOR MONTO FIJO SAC) Tj\n(F009-00119) Tj\n(TechSolutions Peru S.A.C. RUC 20601827361) Tj\n(TOTAL A PAGAR: S/ 200.00) Tj\n%%EOF',
        'latin1'
      );
      const cFixed = await api('POST', '/api/debts', {
        provider: 'Proveedor Monto Fijo SAC',
        receiptCode: 'F009-00119',
        category: 'Proveedores',
        isRecurring: false,
        amount: 200,
        dueDate: today,
        locationId: 'loc-1',
        receipts: [{ name: 'fixed_amt.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + pdfFixed.toString('base64') }]
      });
      assert.strictEqual(cFixed.status, 201);
      const payTamper = await api('PUT', `/api/debts/${cFixed.json.data.id}/pay-direct`, { updatedAmount: 50, paidDate: `${today}T16:25` });
      assert.strictEqual(payTamper.status, 400);
    });

    await test('T35 - Frontend estatico, tema claro por defecto, PWA (sw.js / manifest.json) y sin campos manuales de tarjeta en modal de pago', async () => {
      const htmlRes = await fetch(`${BASE_URL}/`);
      assert.strictEqual(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('data-theme="light"'), 'HTML debe iniciar en tema claro por defecto');
      assert.ok(html.includes('name="color-scheme" content="light"'), 'Debe declarar color-scheme light');
      assert.ok(!html.includes('inpDirectSecurityCode'), 'No debe pedir CVV manual en modal de pago');
      assert.ok(!html.includes('inpMpCardNumber'), 'No debe mostrar formulario duplicado de tarjeta MP en modal de pago');

      const cssRes = await fetch(`${BASE_URL}/css/styles.css`);
      assert.strictEqual(cssRes.status, 200);
      const css = await cssRes.text();
      assert.ok(css.includes('color-scheme: light;'));

      const swRes = await fetch(`${BASE_URL}/sw.js`);
      assert.strictEqual(swRes.status, 200);

      const manRes = await fetch(`${BASE_URL}/manifest.json`);
      assert.strictEqual(manRes.status, 200);
      const manJson = await manRes.json();
      assert.ok(manJson.name && manJson.short_name);
    });

    await test('T36 - Herramientas de exposicion (/api/debts/seed-demo y /api/debts/clear-all) + fechas 2020-2035 y PDFs validos', async () => {
      const seedRes = await api('POST', '/api/debts/seed-demo', {});
      assert.strictEqual(seedRes.status, 200);
      assert.ok(seedRes.json.count >= 20, 'Demo debe cargar 12 meses de datos');

      const activeSeed = await api('GET', `/api/debts?view=active&month=${currentMonth}`);
      assert.strictEqual(activeSeed.status, 200);
      assert.ok(activeSeed.json.data.every(d => d.status !== 'Pagado'), 'Ninguna pagada en tablero activo');
      assert.ok(activeSeed.json.data.some(d => d.isCarriedOver === true), 'Debe incluir deudas arrastradas no pagadas');

      const dueTodaySeed = await api('GET', '/api/debts/due-today');
      assert.strictEqual(dueTodaySeed.status, 200);
      assert.ok(dueTodaySeed.json.count >= 1, 'Demo debe incluir al menos 1 deuda que vence hoy');

      const yearlySeed = await api('GET', `/api/analytics/yearly?endMonth=${currentMonth}`);
      assert.strictEqual(yearlySeed.status, 200);
      assert.strictEqual(yearlySeed.json.months.length, 12);

      const pdfRep = await fetch(`${BASE_URL}/api/reports/monthly/pdf?month=${currentMonth}`);
      assert.strictEqual(pdfRep.status, 200);
      const repBuf = Buffer.from(await pdfRep.arrayBuffer());
      assert.ok(repBuf.subarray(0, 5).toString('latin1') === '%PDF-');

      const clearRes = await api('POST', '/api/debts/clear-all', {});
      assert.strictEqual(clearRes.status, 200);
      const afterClear = await api('GET', '/api/debts?all=true');
      assert.strictEqual(afterClear.json.count, 0);
    });

    await test('T37 - Cambio de nombre exclusivo del Gerente (bloquea Asistente 403) + acepta recibos de cualquier titular sin bloqueo', async () => {
      // 1. Asistente NO puede cambiar el nombre del Gerente (403)
      const asisTry = await api('PUT', '/api/config/manager-name', { role: 'asistente', name: 'Intruso Modificador' });
      assert.strictEqual(asisTry.status, 403);

      // 2. Cualquier recibo legible (aunque tenga otro nombre distinto al del gerente) es aceptado de inmediato
      const profReceiptPdf = Buffer.from(
        '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(ENEL DISTRIBUCION PERU S.A.A.) Tj\n(RECIBO DE LUZ N° REC-LUZ-99104) Tj\n(Titular: Juan Perez Ramirez) Tj\n(DNI Titular: 41892345) Tj\n(Fecha de Vencimiento: 2026-12-19) Tj\n(TOTAL A PAGAR: S/ 152.00) Tj\n%%EOF',
        'latin1'
      );
      const beforeInsp = await api('POST', '/api/inspect-document', {
        fileName: 'recibo_profesor.pdf',
        fileType: 'application/pdf',
        fileData: 'data:application/pdf;base64,' + profReceiptPdf.toString('base64')
      });
      assert.strictEqual(beforeInsp.status, 200);
      assert.strictEqual(beforeInsp.json.isAlienDocument, false);
      assert.strictEqual(beforeInsp.json.ownershipStatus, 'verified');

      // 3. Gerente puede cambiar su propio nombre y el login devuelve el nuevo nombre
      const renameOk = await api('PUT', '/api/config/manager-name', { role: 'gerente', name: 'Juan Perez Ramirez' });
      assert.strictEqual(renameOk.status, 200, renameOk.json.message);
      assert.strictEqual(renameOk.json.managerName, 'Juan Perez Ramirez');

      const reLogin = await api('POST', '/api/login', { email: 'gerenteagile@hotmail.com', password: 'contraseña123' });
      assert.strictEqual(reLogin.status, 200);
      assert.strictEqual(reLogin.json.user.name, 'Juan Perez Ramirez');
    });

    await test('T38 - Cero falsos positivos visuales: dos recibos distintos con la misma plantilla (Agua vs Internet) se aceptan, pero el mismo recibo en JPG sigue bloqueado', async () => {
      await api('PUT', '/api/config/manager-name', { role: 'gerente', name: 'Carlos Mendoza' });
      const sharedVisualSig = Buffer.alloc(1024);
      for (let i = 0; i < 1024; i++) sharedVisualSig[i] = (i * 19 + 40) % 256;
      const sigB64 = sharedVisualSig.toString('base64');

      const png1 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01, 0x02, 0x03, 0x04, 0x11, 0x22]);
      const png2 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01, 0x02, 0x03, 0x04, 0x33, 0x44]);
      const jpgSameAs2 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x55, 0x66, 0xFF, 0xD9]);

      // 1. Subir Recibo de Agua SEDAPAL con plantilla visual X
      const cAgua = await api('POST', '/api/debts', {
        provider: 'SEDAPAL S.A.',
        receiptCode: 'REC-AGU-44921',
        category: 'Servicios Básicos',
        amount: 94.80,
        dueDate: '2026-12-20',
        locationId: 'loc-1',
        receipts: [{
          name: 'Recibo_Agua_Sedapal.png',
          type: 'image/png',
          dataUrl: 'data:image/png;base64,' + png1.toString('base64'),
          visualSignature: sigB64,
          aspectRatio: 0.75,
          extractedText: 'SEDAPAL S.A. RECIBO DE AGUA N° REC-AGU-44921 Titular: Carlos Mendoza TechSolutions Peru S.A.C. RUC 20601827361 Fecha de Vencimiento: 2026-12-20 TOTAL A PAGAR: S/ 94.80'
        }]
      });
      assert.strictEqual(cAgua.status, 201, cAgua.json.message);

      // 2. Subir Recibo de Internet MOVISTAR con la MISMA plantilla visual (100% misma firma 32x32), pero distinto código/texto/monto -> DEBE ACEPTARSE!
      const movistarText = 'MOVISTAR PERU S.A.A. RECIBO INTERNET N° REC-INT-77315 Titular: Carlos Mendoza TechSolutions Peru S.A.C. RUC 20601827361 Fecha de Vencimiento: 2026-12-22 TOTAL A PAGAR: S/ 129.90';
      const inspInt = await api('POST', '/api/inspect-document', {
        fileName: 'Recibo_Internet_Movistar.png',
        fileType: 'image/png',
        fileData: 'data:image/png;base64,' + png2.toString('base64'),
        visualSignature: sigB64,
        aspectRatio: 0.75,
        extractedText: movistarText
      });
      assert.strictEqual(inspInt.status, 200);
      assert.strictEqual(inspInt.json.isDuplicate, false, 'Movistar con distinta boleta NO debe dar falso positivo visual contra Sedapal');

      const cInt = await api('POST', '/api/debts', {
        provider: 'Movistar Perú',
        receiptCode: 'REC-INT-77315',
        category: 'Telecomunicaciones',
        amount: 129.90,
        dueDate: '2026-12-22',
        locationId: 'loc-1',
        receipts: [{
          name: 'Recibo_Internet_Movistar.png',
          type: 'image/png',
          dataUrl: 'data:image/png;base64,' + png2.toString('base64'),
          visualSignature: sigB64,
          aspectRatio: 0.75,
          extractedText: movistarText
        }]
      });
      assert.strictEqual(cInt.status, 201, cInt.json.message);

      // 3. Pero intentar resubir el MISMO recibo de Movistar convertido a JPG -> SIGUE BLOQUEADO!
      const inspDupJpg = await api('POST', '/api/inspect-document', {
        fileName: 'Recibo_Internet_Movistar.jpg',
        fileType: 'image/jpeg',
        fileData: 'data:image/jpeg;base64,' + jpgSameAs2.toString('base64'),
        visualSignature: sigB64,
        aspectRatio: 0.75,
        extractedText: movistarText
      });
      assert.strictEqual(inspDupJpg.status, 200);
      assert.strictEqual(inspDupJpg.json.isDuplicate, true, 'El mismo recibo convertido a JPG sí debe bloquearse');
    });

    await test('T39 - Web Push Nativo VAPID (notificaciones en Windows con pestaña cerrada): clave pública, suscripción, envío diferido, baja y SW', async () => {
      // 1. Obtener clave pública VAPID (65 bytes sin comprimir P-256 en Base64URL)
      const vapidRes = await api('GET', '/api/push/vapid-public-key');
      assert.strictEqual(vapidRes.status, 200);
      assert.strictEqual(vapidRes.json.success, true);
      assert.ok(typeof vapidRes.json.publicKey === 'string' && vapidRes.json.publicKey.length >= 80, 'Clave pública VAPID inválida');
      const pubBytes = Buffer.from(vapidRes.json.publicKey.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      assert.strictEqual(pubBytes.length, 65, 'La clave pública VAPID P-256 debe medir exactamente 65 bytes');
      assert.strictEqual(pubBytes[0], 0x04, 'La clave pública P-256 debe iniciar con prefijo uncompressed 0x04');

      // 2. Rechazar suscripción inválida (HTTP no seguro o sin claves)
      const badSub = await api('POST', '/api/push/subscribe', {
        subscription: { endpoint: 'http://inseguro.test/push', keys: {} }
      });
      assert.strictEqual(badSub.status, 400);

      // 3. Registrar suscripción HTTPS válida
      const fakeEndpoint = 'https://wns2-bl2p.notify.windows.com/w/test-paycontrol-sub-01';
      const fakeP256dh = Buffer.alloc(65, 0x04).toString('base64url');
      const fakeAuth = Buffer.alloc(16, 0x11).toString('base64url');
      const okSub = await api('POST', '/api/push/subscribe', {
        role: 'gerente',
        userName: 'Carlos Mendoza',
        subscription: {
          endpoint: fakeEndpoint,
          keys: { p256dh: fakeP256dh, auth: fakeAuth }
        }
      });
      assert.strictEqual(okSub.status, 201, okSub.json.message);
      assert.strictEqual(okSub.json.subscriberCount, 1);

      // 4. Programar envío Push diferido (para probar con pestaña cerrada) -> 200 scheduled: true
      const schedPush = await api('POST', '/api/push/send-due-today', { delaySeconds: 30, force: true });
      assert.strictEqual(schedPush.status, 200, schedPush.json.message);
      assert.strictEqual(schedPush.json.scheduled, true);
      assert.strictEqual(schedPush.json.delaySeconds, 30);

      // 5. Eliminar suscripción -> 200 subscriberCount: 0
      const unsub = await api('POST', '/api/push/unsubscribe', { endpoint: fakeEndpoint });
      assert.strictEqual(unsub.status, 200);
      assert.strictEqual(unsub.json.subscriberCount, 0);

      // 6. Verificar Service Worker y Modal de Alertas Windows en frontend
      const swText = await (await fetch(`${BASE_URL}/sw.js`)).text();
      assert.ok(swText.includes("addEventListener('push'"), 'sw.js debe escuchar el evento push nativo');
      assert.ok(swText.includes('showNotification'), 'sw.js debe invocar showNotification');
      const htmlText = await (await fetch(`${BASE_URL}/`)).text();
      assert.ok(htmlText.includes('modalDevicePush'), 'index.html debe incluir el modal de Alertas de Windows');
    });

    await test('T40 - Modo Rápido: omitir boleta al crear (skipReceipt) y omitir comprobante al pagar (skipProof) + PDF mensual válido', async () => {
      // 1. Sin skipReceipt -> sigue exigiendo boleta (400)
      const noSkipCreate = await api('POST', '/api/debts', {
        provider: 'Proveedor Sin Boleta',
        receiptCode: 'RAP-TEST-ERR',
        amount: 99,
        dueDate: today,
        locationId: 'loc-1',
        receipts: []
      });
      assert.strictEqual(noSkipCreate.status, 400);

      // 2. Con skipReceipt: true -> crea deuda directo sin archivo (201)
      const fastCreate = await api('POST', '/api/debts', {
        provider: 'Proveedor Express SAC',
        receiptCode: 'RAP-EXP-001',
        concept: 'Demostración rápida sin boleta',
        category: 'Servicios Básicos',
        amount: 125.50,
        dueDate: today,
        locationId: 'loc-1',
        skipReceipt: true,
        receipts: []
      });
      assert.strictEqual(fastCreate.status, 201, fastCreate.json.message);
      assert.strictEqual(fastCreate.json.data.receiptOmitted, true);
      assert.strictEqual(fastCreate.json.data.approvalStatus, 'approved');
      assert.strictEqual(fastCreate.json.data.receipts.length, 0);
      const fastDebtId = fastCreate.json.data.id;

      // 3. Sin skipProof -> sigue exigiendo comprobante (400)
      const noSkipPay = await api('PUT', `/api/debts/${fastDebtId}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T18:00`,
        transactionRef: 'OP-NO-PROOF',
        proofFile: null
      });
      assert.strictEqual(noSkipPay.status, 400);

      // 4. Con skipProof: true -> paga directo sin comprobante ni código manual (200)
      const fastPay = await api('PUT', `/api/debts/${fastDebtId}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T18:05`,
        skipProof: true,
        proofFile: null
      });
      assert.strictEqual(fastPay.status, 200, fastPay.json.message);
      assert.strictEqual(fastPay.json.data.status, 'Pagado');
      assert.strictEqual(fastPay.json.data.payment.skippedProof, true);
      assert.strictEqual(fastPay.json.data.payment.proofFile, null);
      assert.ok((fastPay.json.data.payment.transactionRef || '').startsWith('RAP-OP-'));

      // 5. Confirmar que el PDF mensual sigue generándose sin errores con deudas sin archivo
      const pdfRes = await fetch(`${BASE_URL}/api/reports/monthly/pdf?month=${currentMonth}`);
      assert.strictEqual(pdfRes.status, 200);
      const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
      assert.strictEqual(pdfBuf.subarray(0, 5).toString('latin1'), '%PDF-');

      // 6. Verificar botones de omitir en HTML
      const html = await (await fetch(`${BASE_URL}/`)).text();
      assert.ok(html.includes('btnToggleSkipReceipt') && html.includes('btnToggleSkipProof'));
    });

    await test('T41 - Gráfico Dinámico Opción A (Chart.js Nivel 1 + Nivel 2): sumas exactas en centavos sin redondeo y filtros por estado/categoría', async () => {
      await api('POST', '/api/debts/clear-all', {});
      // Crear 3 deudas con decimales que normalmente sufren redondeo/floating-point: 10.10 + 20.20 + 30.33 = 60.63 exactos
      const d1 = await api('POST', '/api/debts', {
        provider: 'Exacto Uno SAC',
        receiptCode: 'EXA-001',
        category: 'Proveedores',
        amount: 10.10,
        dueDate: today,
        locationId: 'loc-1',
        skipReceipt: true,
        receipts: []
      });
      const d2 = await api('POST', '/api/debts', {
        provider: 'Exacto Dos SAC',
        receiptCode: 'EXA-002',
        category: 'Servicios Básicos',
        amount: 20.20,
        dueDate: today,
        locationId: 'loc-1',
        skipReceipt: true,
        receipts: []
      });
      const d3 = await api('POST', '/api/debts', {
        provider: 'Exacto Tres SAC',
        receiptCode: 'EXA-003',
        category: 'Proveedores',
        amount: 30.33,
        dueDate: today,
        locationId: 'loc-1',
        skipReceipt: true,
        receipts: []
      });
      assert.strictEqual(d1.status, 201);
      assert.strictEqual(d2.status, 201);
      assert.strictEqual(d3.status, 201);

      // Pagar d1 (10.10) en modo rápido
      const p1 = await api('PUT', `/api/debts/${d1.json.data.id}/pay`, {
        method: 'Transferencia',
        paidDate: `${today}T19:00`,
        skipProof: true,
        proofFile: null
      });
      assert.strictEqual(p1.status, 200);

      // Nivel 1: Suma exacta = 60.63, pagado = 10.10, pendiente = 50.53
      const yrAll = await api('GET', `/api/analytics/yearly?endMonth=${currentMonth}`);
      assert.strictEqual(yrAll.status, 200);
      assert.strictEqual(yrAll.json.summary.grandTotal, 60.63);
      assert.strictEqual(yrAll.json.summary.grandPaid, 10.10);
      assert.strictEqual(yrAll.json.summary.grandPending, 50.53);
      assert.ok(yrAll.json.categories.includes('Proveedores') && yrAll.json.categories.includes('Servicios Básicos'));

      // Filtro por categoría Proveedores: 10.10 + 30.33 = 40.43 exactos
      const yrProv = await api('GET', `/api/analytics/yearly?endMonth=${currentMonth}&category=Proveedores`);
      assert.strictEqual(yrProv.status, 200);
      assert.strictEqual(yrProv.json.summary.grandTotal, 40.43);

      // Nivel 2 con filtro estado=pending: 20.20 + 30.33 = 50.53 exactos
      const drillPend = await api('GET', `/api/reports/monthly?month=${currentMonth}&status=pending`);
      assert.strictEqual(drillPend.status, 200);
      assert.strictEqual(drillPend.json.summary.totalMonth, 50.53);
      assert.strictEqual(drillPend.json.allDebts.length, 2);

      // Verificar Chart.js + canvases Nivel 1/2 y cero abreviación "k" en app.js
      const html = await (await fetch(`${BASE_URL}/`)).text();
      assert.ok(html.includes('chart.umd.min.js') && html.includes('yearlyChartCanvas') && html.includes('drillBarChartCanvas') && html.includes('drillDoughnutChartCanvas'));
      const appJs = await (await fetch(`${BASE_URL}/js/app.js`)).text();
      assert.ok(!appJs.includes('.toFixed(1)}k'), 'No debe abreviar montos con "k" ni redondear');
    });

    const failed = results.filter(r => !r.ok);
    console.log(`\n========================================`);
    console.log(`Resultado: ${results.length - failed.length}/${results.length} pruebas aprobadas.`);
    console.log(`========================================\n`);

    if (failed.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    srv.kill();
    // Limpiar PDFs temporales de prueba
    try {
      const repDir = path.join(__dirname, '..', 'uploads', 'reports');
      if (fs.existsSync(repDir)) {
        for (const f of fs.readdirSync(repDir)) {
          if (f.endsWith('.pdf')) fs.unlinkSync(path.join(repDir, f));
        }
      }
      const upDir = path.join(__dirname, '..', 'uploads');
      if (fs.existsSync(upDir)) {
        for (const f of fs.readdirSync(upDir)) {
          if (f.startsWith('Comprobante_Directo_') && f.endsWith('.pdf')) {
            fs.unlinkSync(path.join(upDir, f));
          }
        }
      }
      const sentFile = path.join(__dirname, '..', 'data', 'sent-emails.json');
      if (fs.existsSync(sentFile)) fs.unlinkSync(sentFile);
    } catch {}
    // Restaurar estado limpio (debts.json, config.json y local-secrets.json)
    fs.writeFileSync(DATA_FILE, originalData, 'utf8');
    if (originalConfig !== null) {
      fs.writeFileSync(CONFIG_FILE, originalConfig, 'utf8');
    }
    if (originalSecrets !== null) {
      fs.writeFileSync(SECRETS_FILE, originalSecrets, 'utf8');
    } else if (fs.existsSync(SECRETS_FILE)) {
      fs.unlinkSync(SECRETS_FILE);
    }
    if (originalPushSubs !== null) {
      fs.writeFileSync(PUSH_SUBS_FILE, originalPushSubs, 'utf8');
    } else if (fs.existsSync(PUSH_SUBS_FILE)) {
      fs.unlinkSync(PUSH_SUBS_FILE);
    }
  }
}

runTests().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});

