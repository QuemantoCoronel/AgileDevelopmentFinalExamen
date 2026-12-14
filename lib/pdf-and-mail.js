/**
 * PayControl Enterprise - Generador de PDF Nativo y Envío de Correo (0 dependencias npm)
 * - Genera reportes mensuales reales en PDF (multi-página, tabla xref válida).
 * - Genera comprobantes/vouchers PDF automáticos para Pagos Directos (Billetera / Tarjeta).
 * - Envía correos reales con adjunto PDF vía Resend HTTPS API o SMTP nativo (TLS/STARTTLS).
 */
const net = require('net');
const tls = require('tls');

const MONTH_NAMES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Setiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

function pdfEscape(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .trim();
}

function truncateText(text, maxLen) {
  const s = pdfEscape(text);
  if (s.length <= maxLen) return s;
  return s.substring(0, Math.max(0, maxLen - 2)) + '..';
}

function formatMoneySimple(num) {
  const n = Number(num) || 0;
  return n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function formatMonthLabel(ym) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym || '';
  const monthIdx = parseInt(m[2], 10) - 1;
  return `${MONTH_NAMES_ES[monthIdx] || m[2]} ${m[1]}`;
}

/**
 * Construye un archivo PDF 1.4 válido multi-página con tabla xref calculada al byte exacto.
 */
function buildPdfFromPageStreams(pageStreams) {
  const objects = [];
  // Obj 1: Catalog, Obj 2: Pages, Obj 3: Helvetica Regular, Obj 4: Helvetica Bold
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const pageObjIds = [];
  const firstPageObjId = 5;
  for (let i = 0; i < pageStreams.length; i++) {
    pageObjIds.push(firstPageObjId + i * 2);
  }

  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

  for (let i = 0; i < pageStreams.length; i++) {
    const pageId = firstPageObjId + i * 2;
    const contentId = pageId + 1;
    const streamStr = pageStreams[i];
    const streamLen = Buffer.byteLength(streamStr, 'latin1');

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>\nendobj\n`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamStr}\nendstream\nendobj\n`
    );
  }

  const header = '%PDF-1.4\n';
  const chunks = [Buffer.from(header, 'latin1')];
  let offset = chunks[0].length;
  const offsets = [0]; // obj 0

  for (const objStr of objects) {
    offsets.push(offset);
    const buf = Buffer.from(objStr, 'latin1');
    chunks.push(buf);
    offset += buf.length;
  }

  const xrefOffset = offset;
  let xref = `xref\n0 ${offsets.length}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  xref += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, 'latin1'));

  return Buffer.concat(chunks);
}

/**
 * Genera el Reporte Mensual en formato PDF (incluye Pagadas + Pendientes del mes)
 */
function generateMonthlyReportPdf(month, monthDebts, config, generatedDateStr) {
  const activeDebts = (monthDebts || []).filter(d => d.status !== 'Rechazado');
  const paidDebts = activeDebts.filter(d => d.status === 'Pagado');
  const pendingDebts = activeDebts.filter(d => d.status !== 'Pagado');

  const totalPaid = paidDebts.reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const totalPending = pendingDebts.reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const totalMonth = totalPaid + totalPending;
  const pctPaid = totalMonth > 0 ? Math.round((totalPaid / totalMonth) * 100) : 0;

  const directPaid = paidDebts
    .filter(d => d.payment?.method === 'Billetera Digital' || d.payment?.method === 'Tarjeta')
    .reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const voucherPaid = totalPaid - directPaid;

  const ownerName = config?.ownerName || 'Empresa Autorizada';
  const ownerDoc = config?.ownerDocument || '-';
  const periodLabel = formatMonthLabel(month);

  const pages = [];
  let cmds = [];
  let y = 800;

  function addText(x, yPos, text, size = 10, bold = false, rgb = [0.08, 0.11, 0.18]) {
    cmds.push(`BT ${rgb[0]} ${rgb[1]} ${rgb[2]} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${yPos} Td (${pdfEscape(text)}) Tj ET`);
  }
  function addRect(x, yPos, w, h, rgb) {
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg ${x} ${yPos} ${w} ${h} re f`);
  }
  function addLine(x1, y1, x2, y2, rgb = [0.82, 0.85, 0.90]) {
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} RG 0.7 w ${x1} ${y1} m ${x2} ${y2} l S`);
  }

  function startNewPage(isFirst = false) {
    if (cmds.length > 0) {
      pages.push(cmds.join('\n'));
      cmds = [];
    }
    // Header band
    addRect(0, 775, 595, 67, [0.06, 0.12, 0.25]);
    addText(40, 814, 'PAYCONTROL ENTERPRISE', 15, true, [1, 1, 1]);
    addText(40, 794, `REPORTE MENSUAL DE DEUDAS Y PAGOS - ${periodLabel.toUpperCase()}`, 10, false, [0.75, 0.86, 1]);
    addText(435, 814, `Periodo: ${month}`, 9, true, [0.58, 0.78, 1]);
    addText(435, 796, `Emitido: ${generatedDateStr}`, 8.5, false, [0.85, 0.9, 0.96]);

    y = 752;
    if (isFirst) {
      addText(40, y, `Titular Autorizado: ${truncateText(ownerName, 58)}   |   RUC/DNI: ${ownerDoc}`, 9.5, true);
      y -= 20;

      // Summary KPI boxes
      addRect(40, y - 48, 165, 52, [0.91, 0.98, 0.94]);
      addText(50, y - 14, 'TOTAL PAGADO EN EL MES', 7.5, true, [0.04, 0.45, 0.28]);
      addText(50, y - 31, `S/ ${formatMoneySimple(totalPaid)}`, 13, true, [0.04, 0.55, 0.34]);
      addText(50, y - 43, `${paidDebts.length} pagos (${pctPaid}% liquidado)`, 7.5, false, [0.2, 0.35, 0.3]);

      addRect(215, y - 48, 165, 52, [0.99, 0.95, 0.88]);
      addText(225, y - 14, 'TOTAL PENDIENTE', 7.5, true, [0.68, 0.35, 0.03]);
      addText(225, y - 31, `S/ ${formatMoneySimple(totalPending)}`, 13, true, [0.8, 0.42, 0.04]);
      addText(225, y - 43, `${pendingDebts.length} deudas sin pagar`, 7.5, false, [0.45, 0.3, 0.15]);

      addRect(390, y - 48, 165, 52, [0.93, 0.95, 0.99]);
      addText(400, y - 14, 'TOTAL CONSOLIDADO', 7.5, true, [0.15, 0.25, 0.65]);
      addText(400, y - 31, `S/ ${formatMoneySimple(totalMonth)}`, 13, true, [0.15, 0.32, 0.82]);
      addText(400, y - 43, `Directo: S/ ${formatMoneySimple(directPaid)} | Voucher: S/ ${formatMoneySimple(voucherPaid)}`, 6.8, false, [0.25, 0.3, 0.45]);

      y -= 68;
    }
  }

  function ensureSpace(minSpace) {
    if (y < minSpace) {
      startNewPage(false);
    }
  }

  startNewPage(true);

  // SECCION 1: DEUDAS PAGADAS (SOLO VISIBLES EN REPORTE MENSUAL)
  addText(40, y, `1. DEUDAS PAGADAS DEL PERIODO (${paidDebts.length})`, 11, true, [0.05, 0.48, 0.30]);
  y -= 14;
  addRect(40, y - 4, 515, 16, [0.92, 0.94, 0.97]);
  addText(44, y, 'Venc.', 7.8, true);
  addText(92, y, 'Codigo Recibo', 7.8, true);
  addText(168, y, 'Proveedor', 7.8, true);
  addText(298, y, 'Metodo / Operacion', 7.8, true);
  addText(425, y, 'Fecha Pago', 7.8, true);
  addText(495, y, 'Importe', 7.8, true);
  y -= 18;

  if (paidDebts.length === 0) {
    addText(44, y, 'No se registraron deudas pagadas en este periodo.', 8.5, false, [0.45, 0.5, 0.58]);
    y -= 20;
  } else {
    for (const d of paidDebts) {
      ensureSpace(70);
      const p = d.payment || {};
      const methodSummary = p.directMethodLabel
        ? `${p.method} (${truncateText(p.directMethodLabel, 14)})`
        : `${p.method || '-'} ${p.transactionRef ? '(' + truncateText(p.transactionRef, 12) + ')' : ''}`;
      const paidDateShort = (p.paidDate || '-').substring(0, 10);

      addText(44, y, d.dueDate || '-', 7.8);
      addText(92, y, truncateText(d.receiptCode || d.id, 14), 7.8);
      addText(168, y, truncateText(d.provider, 24), 7.8, true);
      addText(298, y, truncateText(methodSummary, 24), 7.5);
      addText(425, y, paidDateShort, 7.8);
      addText(492, y, `S/ ${formatMoneySimple(d.amount)}`, 8, true, [0.05, 0.5, 0.3]);
      y -= 5;
      addLine(40, y, 555, y, [0.9, 0.92, 0.95]);
      y -= 12;
    }
  }

  y -= 14;
  ensureSpace(95);

  // SECCION 2: DEUDAS PENDIENTES DEL PERIODO
  addText(40, y, `2. DEUDAS PENDIENTES DEL PERIODO (${pendingDebts.length})`, 11, true, [0.75, 0.35, 0.04]);
  y -= 14;
  addRect(40, y - 4, 515, 16, [0.92, 0.94, 0.97]);
  addText(44, y, 'Venc.', 7.8, true);
  addText(92, y, 'Codigo Recibo', 7.8, true);
  addText(168, y, 'Proveedor', 7.8, true);
  addText(310, y, 'Local / Categoria', 7.8, true);
  addText(430, y, 'Estado', 7.8, true);
  addText(495, y, 'Importe', 7.8, true);
  y -= 18;

  if (pendingDebts.length === 0) {
    addText(44, y, 'Todas las obligaciones de este periodo han sido canceladas.', 8.5, false, [0.1, 0.5, 0.3]);
    y -= 20;
  } else {
    for (const d of pendingDebts) {
      ensureSpace(70);
      const locCat = `${d.locationName || 'Sede'} / ${d.category || 'General'}`;
      const stLabel = d.approvalStatus === 'pending_review' ? 'En Revision' : 'Pendiente';

      addText(44, y, d.dueDate || '-', 7.8);
      addText(92, y, truncateText(d.receiptCode || d.id, 14), 7.8);
      addText(168, y, truncateText(d.provider, 26), 7.8, true);
      addText(310, y, truncateText(locCat, 22), 7.5);
      addText(430, y, stLabel, 7.8, true, [0.78, 0.36, 0.04]);
      addText(492, y, `S/ ${formatMoneySimple(d.amount)}`, 8, true, [0.75, 0.15, 0.15]);
      y -= 5;
      addLine(40, y, 555, y, [0.9, 0.92, 0.95]);
      y -= 12;
    }
  }

  // Footer
  addLine(40, 42, 555, 42, [0.8, 0.84, 0.9]);
  addText(40, 28, `PayControl Enterprise - Reporte Oficial generado automaticamente el ${generatedDateStr}.`, 7.5, false, [0.45, 0.5, 0.58]);

  pages.push(cmds.join('\n'));
  return buildPdfFromPageStreams(pages);
}

/**
 * Genera un comprobante PDF oficial cuando se realiza un Pago Directo con Tarjeta
 */
function generateDirectPaymentVoucherPdf(debt, paymentMethod, transactionRef, paidDate, config, providerDestInfo = '') {
  const ownerName = config?.ownerName || 'Empresa Autorizada';
  const ownerDoc = config?.ownerDocument || '';
  const kindLabel = `Tarjeta ${paymentMethod.cardType || 'Debito/Credito'}`;

  const cmds = [];
  const addText = (x, yPos, text, size = 10, bold = false, rgb = [0.08, 0.11, 0.18]) => {
    cmds.push(`BT ${rgb[0]} ${rgb[1]} ${rgb[2]} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${yPos} Td (${pdfEscape(text)}) Tj ET`);
  };
  const addRect = (x, yPos, w, h, rgb) => {
    cmds.push(`${rgb[0]} ${rgb[1]} ${rgb[2]} rg ${x} ${yPos} ${w} ${h} re f`);
  };

  addRect(0, 760, 595, 82, [0.04, 0.45, 0.30]);
  addText(45, 808, 'COMPROBANTE DE PAGO CON TARJETA - PAYCONTROL', 14.5, true, [1, 1, 1]);
  addText(45, 784, 'OPERACION AUTORIZADA DIRECTAMENTE DESDE EL SISTEMA', 10, false, [0.82, 0.98, 0.90]);

  let y = 720;
  const rows = [
    ['Estado de Operacion:', 'PAGO CONCILIADO Y APROBADO'],
    ['Codigo de Autorizacion:', transactionRef],
    ['Fecha y Hora de Pago:', paidDate],
    ['Titular Pagador:', `${ownerName}${ownerDoc ? ' - RUC/DNI ' + ownerDoc : ''}`],
    ['Proveedor Beneficiario:', debt.provider],
    ...(providerDestInfo ? [['Cuenta Destino Proveedor:', providerDestInfo]] : []),
    ['Concepto:', debt.concept || 'Pago a proveedor'],
    ['Codigo de Recibo / Factura:', debt.receiptCode || debt.id],
    ['Local / Sede:', debt.locationName || 'Sede Principal'],
    ['Tarjeta Utilizada:', `${kindLabel} - ${paymentMethod.brand} (${paymentMethod.label})`],
    ['Numero / Vencimiento:', `${paymentMethod.identifier}${paymentMethod.expiry ? ' - Vence ' + paymentMethod.expiry : ''} (${paymentMethod.holder || ownerName})`],
    ['Importe Pagado:', `${debt.currency || 'PEN'} S/ ${formatMoneySimple(debt.amount)}`]
  ];

  for (const [k, v] of rows) {
    addRect(45, y - 6, 505, 24, [0.96, 0.97, 0.99]);
    addText(55, y + 2, k, 9.5, true, [0.25, 0.32, 0.42]);
    addText(225, y + 2, truncateText(v, 54), 10, k === 'Importe Pagado:', k === 'Importe Pagado:' ? [0.04, 0.5, 0.3] : [0.08, 0.11, 0.18]);
    y -= 30;
  }

  addText(45, 95, 'Documento generado automaticamente por PayControl Enterprise tras verificacion CVV (no almacenado).', 8.3, false, [0.45, 0.5, 0.58]);
  return buildPdfFromPageStreams([cmds.join('\n')]);
}

/**
 * Envía un correo real vía SMTP (TLS directo puerto 465 o STARTTLS puerto 587) sin dependencias npm
 */
function sendSmtpEmailWithPdf({ host, port, user, pass, from, to, subject, textBody, pdfBuffer, pdfFileName }) {
  return new Promise((resolve, reject) => {
    const boundary = `----PayControlBoundary_${Date.now()}`;
    const pdfB64 = pdfBuffer.toString('base64').replace(/.{76}/g, '$&\r\n');
    const mimeLines = [
      `From: PayControl Enterprise <${from || user}>`,
      `To: <${to}>`,
      `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(textBody, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n'),
      '',
      `--${boundary}`,
      `Content-Type: application/pdf; name="${pdfFileName}"`,
      `Content-Disposition: attachment; filename="${pdfFileName}"`,
      'Content-Transfer-Encoding: base64',
      '',
      pdfB64,
      '',
      `--${boundary}--`,
      '.'
    ].join('\r\n');

    const useDirectTls = Number(port) === 465;
    let socket = useDirectTls
      ? tls.connect({ host, port: Number(port), servername: host, family: 4, rejectUnauthorized: false })
      : net.connect({ host, port: Number(port), family: 4 });

    socket.setTimeout(15000);

    let buffer = '';
    let step = 0;
    let upgraded = useDirectTls;

    const sendCmd = (cmd) => {
      socket.write(cmd + '\r\n');
    };

    const fail = (err) => {
      try { socket.destroy(); } catch {}
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    socket.on('timeout', () => fail(new Error('Tiempo de espera agotado conectando con el servidor SMTP.')));
    socket.on('error', fail);

    function handleData(chunk) {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line) continue;
        // Multi-line SMTP response continuation (e.g. 250-...)
        if (/^\d{3}-/.test(line)) continue;
        const code = parseInt(line.substring(0, 3), 10);
        if (isNaN(code)) continue;
        if (code >= 400) {
          return fail(new Error(`Error SMTP (${code}): ${line}`));
        }

        if (step === 0 && code === 220) {
          step = 1;
          sendCmd('EHLO paycontrol.local');
        } else if (step === 1 && code === 250) {
          if (!upgraded) {
            step = 15;
            sendCmd('STARTTLS');
          } else {
            step = 2;
            sendCmd('AUTH LOGIN');
          }
        } else if (step === 15 && code === 220) {
          socket.removeListener('data', handleData);
          const tlsSock = tls.connect({ socket, servername: host, rejectUnauthorized: false }, () => {
            upgraded = true;
            step = 1;
            sendCmd('EHLO paycontrol.local');
          });
          tlsSock.setTimeout(15000);
          tlsSock.on('timeout', () => fail(new Error('Timeout TLS SMTP.')));
          tlsSock.on('error', fail);
          tlsSock.on('data', handleData);
          socket = tlsSock;
        } else if (step === 2 && code === 334) {
          step = 3;
          sendCmd(Buffer.from(user, 'utf8').toString('base64'));
        } else if (step === 3 && code === 334) {
          step = 4;
          const cleanPass = String(pass || '').replace(/\s+/g, '');
          sendCmd(Buffer.from(cleanPass, 'utf8').toString('base64'));
        } else if (step === 4 && code === 235) {
          step = 5;
          sendCmd(`MAIL FROM:<${from || user}>`);
        } else if (step === 5 && code === 250) {
          step = 6;
          sendCmd(`RCPT TO:<${to}>`);
        } else if (step === 6 && (code === 250 || code === 251)) {
          step = 7;
          sendCmd('DATA');
        } else if (step === 7 && code === 354) {
          step = 8;
          socket.write(mimeLines + '\r\n');
        } else if (step === 8 && code === 250) {
          step = 9;
          sendCmd('QUIT');
          try { socket.end(); } catch {}
          resolve({ delivered: true, mode: 'smtp' });
        }
      }
    }

    socket.on('data', handleData);
  });
}

/**
 * Envía el reporte mensual PDF por correo electrónico (Resend API -> SMTP -> Fallback local con descarga PDF)
 */
async function sendMonthlyReportEmail({ to, month, pdfBuffer, pdfFileName, summary, config }) {
  const emailCfg = config?.emailSettings || {};
  const resendKey = String(process.env.RESEND_API_KEY || emailCfg.resendApiKey || '').trim();
  const smtpUser = String(process.env.SMTP_USER || emailCfg.smtpUser || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || emailCfg.smtpPass || '').trim();
  let smtpHost = String(process.env.SMTP_HOST || emailCfg.smtpHost || '').trim();
  if (!smtpHost && smtpUser.toLowerCase().endsWith('@gmail.com') && smtpPass) {
    smtpHost = 'smtp.gmail.com';
  }
  const smtpPort = Number(process.env.SMTP_PORT || emailCfg.smtpPort || 465);
  const fromEmail = process.env.SMTP_FROM || emailCfg.fromEmail || smtpUser || 'onboarding@resend.dev';

  const periodLabel = formatMonthLabel(month);
  const subject = `PayControl - Reporte Mensual de Deudas y Pagos (${periodLabel})`;
  const textBody = [
    `Hola,`,
    ``,
    `Adjuntamos el Reporte Mensual de Deudas y Pagos en formato PDF correspondiente a ${periodLabel}.`,
    ``,
    `Resumen Ejecutivo:`,
    `- Titular: ${config?.ownerName || 'Empresa'}`,
    `- Total Pagado: S/ ${formatMoneySimple(summary.totalPaid)} (${summary.paidCount} pagos)`,
    `- Total Pendiente: S/ ${formatMoneySimple(summary.totalPending)} (${summary.pendingCount} pendientes)`,
    `- Total del Periodo: S/ ${formatMoneySimple(summary.totalMonth)}`,
    ``,
    `Generado automaticamente por PayControl Enterprise.`
  ].join('\n');

  const hasValidSmtp = Boolean(smtpHost && smtpUser && smtpPass);
  const hasValidResendKey = Boolean(resendKey && resendKey.startsWith('re_'));
  const hasValidBrevoKey = Boolean(resendKey && resendKey.startsWith('xkeysib-'));

  // 1A. Brevo HTTPS API (puerto 443 — NUNCA bloqueado en Render Free; envía a CUALQUIER correo sin dominio propio)
  if (hasValidBrevoKey) {
    const senderEmail = (smtpUser && smtpUser.includes('@'))
      ? smtpUser
      : ((fromEmail && fromEmail.includes('@') && !fromEmail.endsWith('.local')) ? fromEmail : to);
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': resendKey,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({
        sender: { name: 'PayControl Enterprise', email: senderEmail },
        to: [{ email: to }],
        subject,
        textContent: textBody,
        attachment: [
          {
            name: pdfFileName,
            content: pdfBuffer.toString('base64')
          }
        ]
      })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.message || `Error Brevo API (${res.status})`);
    }
    return { delivered: true, mode: 'brevo', id: json.messageId };
  }

  // 1B. Resend HTTPS API (puerto 443 — NUNCA bloqueado en Render Free; ideal para pruebas rápidas)
  if (hasValidResendKey) {
    try {
      const resendFrom = (fromEmail && fromEmail.includes('@') && !fromEmail.endsWith('.local'))
        ? fromEmail
        : 'PayControl <onboarding@resend.dev>';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: resendFrom,
          to: [to],
          subject,
          text: textBody,
          attachments: [
            {
              filename: pdfFileName,
              content: pdfBuffer.toString('base64')
            }
          ]
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.message || `Error Resend API (${res.status})`);
      }
      return { delivered: true, mode: 'resend', id: json.id };
    } catch (resendErr) {
      if (!hasValidSmtp) throw resendErr;
      // Si Resend falló pero SMTP sí está configurado, usar SMTP como respaldo automático
    }
  }

  // 2. SMTP nativo (Gmail / Outlook / Brevo SMTP / Mailtrap) — intenta puerto configurado y respaldo 587 STARTTLS
  if (hasValidSmtp) {
    try {
      return await sendSmtpEmailWithPdf({
        host: smtpHost,
        port: smtpPort,
        user: smtpUser,
        pass: smtpPass,
        from: smtpUser,
        to,
        subject,
        textBody,
        pdfBuffer,
        pdfFileName
      });
    } catch (smtpErr) {
      // Si falló puerto 465 (ej. firewall/timeout), reintentar automáticamente por puerto 587 (STARTTLS)
      if (smtpPort === 465) {
        try {
          return await sendSmtpEmailWithPdf({
            host: smtpHost,
            port: 587,
            user: smtpUser,
            pass: smtpPass,
            from: smtpUser,
            to,
            subject,
            textBody,
            pdfBuffer,
            pdfFileName
          });
        } catch (err587) {
          throw new Error(`${smtpErr.message} | Reintento puerto 587: ${err587.message}`);
        }
      }
      throw smtpErr;
    }
  }

  // Si alguien pegó por error otra clave en el campo "Resend API Key"
  if (resendKey && !hasValidResendKey && !hasValidBrevoKey) {
    throw new Error('La API Key ingresada no corresponde a Resend (re_...) ni a Brevo (xkeysib-...). Nota: Render gratuito bloquea puertos SMTP de Gmail (465/587), por lo que en Render debes usar una API Key HTTPS gratuita de Resend o Brevo.');
  }

  // 3. Sin credenciales configuradas aún -> devuelve modo demostración con PDF generado y listo para descargar
  return {
    delivered: false,
    mode: 'preview_ready',
    message: 'PDF generado y listo. Para envío directo a bandeja de entrada real, configura SMTP (ej. Gmail App Password) o Resend API Key en "Config. Admin / Medios".'
  };
}

module.exports = {
  generateMonthlyReportPdf,
  generateDirectPaymentVoucherPdf,
  sendMonthlyReportEmail,
  formatMonthLabel
};

