const state = {
  readiness: null,
  metrics: null,
  technicians: [],
  incidents: [],
  calls: [],
  selectedCallSid: null,
  selectedEvents: [],
  harnessWs: null,
  harnessCallSid: null,
  activeBrowserCall: null,
};

const MAP_BOUNDS = {
  minLat: 30.22,
  maxLat: 30.42,
  minLng: -97.81,
  maxLng: -97.69,
};

const ZONE_LABELS = [
  { name: 'Domain', lat: 30.4021, lng: -97.7253 },
  { name: 'North Loop', lat: 30.3176, lng: -97.7289 },
  { name: 'Westlake', lat: 30.2913, lng: -97.7924 },
  { name: 'Downtown', lat: 30.2672, lng: -97.7431 },
  { name: 'Eastside', lat: 30.2649, lng: -97.7165 },
  { name: 'SoCo', lat: 30.2442, lng: -97.7521 },
];

const $ = (id) => document.getElementById(id);

function showToast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.hidden = true;
  }, 3200);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function shortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function severityBadgeClass(sev) {
  if (sev === 'critical') return 'badge-crit';
  if (sev === 'high') return 'badge-warn';
  if (sev === 'standard') return 'badge-ok';
  return 'badge-muted';
}

function statusBadgeClass(status) {
  if (status === 'active' || status === 'en_route') return 'badge-sky';
  if (status === 'confirmed' || status === 'completed' || status === 'resolved') return 'badge-ok';
  if (status === 'escalated' || status === 'updated') return 'badge-warn';
  if (status === 'error' || status === 'rejected' || status === 'cancelled') return 'badge-crit';
  return 'badge-muted';
}

function projectCoord(lat, lng) {
  const x = ((lng - MAP_BOUNDS.minLng) / (MAP_BOUNDS.maxLng - MAP_BOUNDS.minLng)) * 290 + 15;
  const y = (1 - (lat - MAP_BOUNDS.minLat) / (MAP_BOUNDS.maxLat - MAP_BOUNDS.minLat)) * 230 + 15;
  return { x: Math.max(12, Math.min(308, x)), y: Math.max(12, Math.min(248, y)) };
}

function renderReadiness() {
  const r = state.readiness;
  if (!r) return;

  const pills = [];
  pills.push(
    r.twilioTelephonyConfigured
      ? '<span class="pill pill-ok">Twilio PSTN Ready</span>'
      : '<span class="pill pill-warn">Twilio PSTN Unconfigured</span>',
  );
  pills.push(
    r.llmConfigured
      ? `<span class="pill pill-ok">LLM: ${escapeHtml(r.llmProvider)}</span>`
      : '<span class="pill pill-warn">LLM: No API Key</span>',
  );
  pills.push(
    r.browserVoiceSdkConfigured
      ? '<span class="pill pill-ok">Voice SDK Ready</span>'
      : '<span class="pill pill-muted">Voice SDK Setup Needed</span>',
  );
  $('readinessPills').innerHTML = pills.join('');

  if (r.phoneNumber) {
    $('phoneNumberText').textContent = r.phoneNumber;
    $('phoneBadge').hidden = false;
  } else {
    $('phoneBadge').hidden = true;
  }

  const rows = [
    ['Twilio PSTN Credentials (SID, Token, Number)', r.twilioTelephonyConfigured],
    ['Twilio Signature Validation (Production)', r.twilioSignatureValidation],
    ['LLM Provider API Key (Gemini / OpenAI / Anthropic)', r.llmConfigured],
    ['Browser Voice SDK (API Key, Secret, TwiML App)', r.browserVoiceSdkConfigured],
    ['SMS Dispatch Confirmations', r.smsConfigured],
    ['Public HTTPS Base URL Configured', r.publicBaseUrlConfigured],
    ['Human Supervisor Escalation Number', r.escalationPhoneConfigured],
  ];
  $('readinessChecklist').innerHTML = rows
    .map(
      ([label, ok]) => `
      <div class="check-row">
        <span>${escapeHtml(label)}</span>
        <span class="badge ${ok ? 'badge-ok' : 'badge-warn'}">${ok ? 'READY' : 'MISSING'}</span>
      </div>`,
    )
    .join('');

  const origin = window.location.origin;
  const wsProto = origin.startsWith('https') ? 'wss' : 'ws';
  const host = window.location.host;
  const endpoints = [
    ['Voice Webhook (POST)', `${origin}/twilio/voice`],
    ['Handoff Action Callback (POST)', `${origin}/twilio/handoff`],
    ['Call Status Callback (POST)', `${origin}/twilio/status`],
    ['ConversationRelay WebSocket', `${wsProto}://${host}/ws/relay`],
    ['Browser Voice Token (POST)', `${origin}/api/voice-token`],
    ['Health Check (GET)', `${origin}/api/health`],
  ];
  $('endpointList').innerHTML = endpoints
    .map(
      ([title, url]) => `
      <div class="endpoint-row">
        <span class="sub-hint">${escapeHtml(title)}</span>
        <code class="mono">${escapeHtml(url)}</code>
      </div>`,
    )
    .join('');
}

function renderMetrics() {
  const m = state.metrics;
  if (!m) return;
  $('mOpenIncidents').textContent = String(m.openIncidents);
  $('mFleetReady').textContent = `${m.availableTechs}/${m.totalTechs}`;
  $('mAvgTtfa').textContent = m.avgTtfaMs !== null ? `${m.avgTtfaMs}ms` : '—';
  $('mInterrupts').textContent = String(m.totalInterruptsRecovered);
  $('tabIncidentCount').textContent = String(state.incidents.length);

  const hasActive = state.calls.some((c) => c.status === 'active');
  $('livePulse').classList.toggle('live', hasActive);
}

function renderCallList() {
  const el = $('callList');
  $('callCountBadge').textContent = String(state.calls.length);
  if (!state.calls.length) {
    el.innerHTML =
      '<div class="empty-state">No calls recorded yet.<br />Dial your Twilio number, use <strong>Call in Browser</strong>, or test wire frames in <strong>Protocol Harness</strong>.</div>';
    return;
  }
  el.innerHTML = state.calls
    .map(
      (c) => `
      <button type="button" class="call-item ${c.callSid === state.selectedCallSid ? 'selected' : ''}" data-sid="${escapeHtml(c.callSid)}">
        <div class="call-item-top">
          <span class="call-item-from mono">${escapeHtml(c.fromNumber)}</span>
          <span class="badge ${statusBadgeClass(c.status)}">${escapeHtml(c.status)}</span>
        </div>
        <div class="call-item-meta">
          <span class="mono">${escapeHtml(c.language)}</span>
          <span>${c.turns} turns</span>
          <span>${c.interrupts} int</span>
          <span>${escapeHtml(c.source === 'protocol_harness' ? 'harness' : 'live')}</span>
          <span>${shortTime(c.startedAt)}</span>
        </div>
      </button>`,
    )
    .join('');

  el.querySelectorAll('.call-item').forEach((btn) => {
    btn.addEventListener('click', () => selectCall(btn.dataset.sid));
  });
}

function renderSelectedCall() {
  const call = state.calls.find((c) => c.callSid === state.selectedCallSid);
  if (!call) {
    $('activeCallSid').textContent = 'Select or start a call';
    $('activeCallSource').textContent = '—';
    $('activeCallStatus').textContent = 'idle';
    $('activeCallStatus').className = 'badge badge-muted';
    $('activeCallLang').textContent = 'en-US';
    $('activeCallSeverity').textContent = 'unclassified';
    $('activeCallSeverity').className = 'badge badge-muted';
    $('activeLatencyHint').textContent = 'TTFT — · TTFA —';
    return;
  }

  $('activeCallSid').textContent = call.callSid;
  $('activeCallSource').textContent = call.source === 'protocol_harness' ? 'protocol harness' : 'live twilio';
  $('activeCallSource').className = `badge ${call.source === 'protocol_harness' ? 'badge-warn' : 'badge-ok'}`;
  $('activeCallStatus').textContent = call.status;
  $('activeCallStatus').className = `badge ${statusBadgeClass(call.status)}`;
  $('activeCallLang').textContent = call.language;
  $('activeCallSeverity').textContent = call.severity ?? 'unclassified';
  $('activeCallSeverity').className = `badge ${severityBadgeClass(call.severity)}`;
  $('activeCallMeta').textContent = `Caller ${call.fromNumber} · ${call.turns} turns · ${call.interrupts} barge-ins · ${call.languageSwitches} language switches${call.incidentCode ? ` · Ticket ${call.incidentCode}` : ''}`;
  $('activeLatencyHint').textContent = `TTFT ${call.avgTtftMs !== null ? `${call.avgTtftMs}ms` : '—'} · TTFA ${call.avgTtfaMs !== null ? `${call.avgTtfaMs}ms` : '—'}`;

  const transcript = [];
  const tools = [];
  for (const e of state.selectedEvents) {
    if (e.kind === 'caller' || e.kind === 'agent' || e.kind === 'interrupt' || e.kind === 'hazard_alert') {
      transcript.push(e);
    } else {
      tools.push(e);
    }
  }

  $('transcriptList').innerHTML = transcript.length
    ? transcript
        .map((e) => {
          const p = e.payload || {};
          if (e.kind === 'caller') {
            return `<div class="bubble bubble-caller"><div class="bubble-head"><span>Caller (${escapeHtml(p.lang || call.language)})</span><span class="mono">${shortTime(e.createdAt)}</span></div><div class="bubble-body">${escapeHtml(p.text)}</div></div>`;
          }
          if (e.kind === 'agent') {
            const flags = [
              p.aborted ? 'interrupted' : '',
              p.unconfigured ? 'no llm key' : '',
              p.ttftMs ? `TTFT ${p.ttftMs}ms` : '',
            ]
              .filter(Boolean)
              .join(' · ');
            return `<div class="bubble bubble-agent"><div class="bubble-head"><span>LineDispatch ${flags ? `· ${escapeHtml(flags)}` : ''}</span><span class="mono">${shortTime(e.createdAt)}</span></div><div class="bubble-body">${escapeHtml(p.text || '(streamed)')}</div></div>`;
          }
          if (e.kind === 'interrupt') {
            return `<div class="bubble bubble-interrupt"><div class="bubble-head"><span>Barge-In Interrupt (${Number(p.durationMs || 0)}ms)</span><span class="mono">${shortTime(e.createdAt)}</span></div><div class="bubble-body">Aborted active stream. Utterance heard: "${escapeHtml(p.utteranceUntilInterrupt || 'n/a')}"</div></div>`;
          }
          return `<div class="bubble bubble-hazard"><div class="bubble-head"><span>Life-Safety Hazard Alert</span><span class="mono">${shortTime(e.createdAt)}</span></div><div class="bubble-body">${escapeHtml(p.instructions || JSON.stringify(p))}</div></div>`;
        })
        .join('')
    : '<div class="empty-state">No transcript turns recorded for this call yet.</div>';

  $('toolTimeline').innerHTML = tools.length
    ? tools
        .map((e) => {
          const p = e.payload || {};
          const title = e.kind === 'tool_call' || e.kind === 'tool_result' ? `${e.kind}: ${p.name}` : e.kind;
          return `<div class="tool-card"><div class="bubble-head"><span>${escapeHtml(title)}</span><span class="mono">${shortTime(e.createdAt)}</span></div><pre class="mono">${escapeHtml(JSON.stringify(p, null, 2))}</pre></div>`;
        })
        .join('')
    : '<div class="empty-state">No tool calls or wire events yet.</div>';
}

function renderTechnicians() {
  $('techCountBadge').textContent = String(state.technicians.length);
  $('techList').innerHTML = state.technicians
    .map(
      (t) => `
      <div class="tech-card">
        <div class="tech-top">
          <span class="tech-name">${escapeHtml(t.name)}</span>
          <span class="badge ${t.status === 'available' ? 'badge-ok' : 'badge-warn'}">${escapeHtml(t.status)}</span>
        </div>
        <div class="tech-meta">
          <span class="mono">${escapeHtml(t.trade)}</span> · ${escapeHtml(t.zone)} · ★ ${t.rating.toFixed(1)}
          ${t.activeIncidentCode ? ` · <span class="mono">${escapeHtml(t.activeIncidentCode)}</span>` : ''}
        </div>
      </div>`,
    )
    .join('');
}

function renderMap() {
  const svg = $('fleetMap');
  const lines = [];
  for (let i = 40; i < 320; i += 40) {
    lines.push(`<line x1="${i}" y1="0" x2="${i}" y2="260" stroke="#182130" stroke-width="1" />`);
  }
  for (let j = 40; j < 260; j += 40) {
    lines.push(`<line x1="0" y1="${j}" x2="320" y2="${j}" stroke="#182130" stroke-width="1" />`);
  }
  const labels = ZONE_LABELS.map((z) => {
    const pt = projectCoord(z.lat, z.lng);
    const dy = z.name === 'North Loop' ? -15 : -10;
    const dx = z.name === 'North Loop' ? -22 : 0;
    return `<text x="${pt.x + dx}" y="${pt.y + dy}" fill="#64748b" font-size="9" text-anchor="middle" font-family="Inter,sans-serif" style="paint-order:stroke;stroke:#0a0d12;stroke-width:3px;stroke-linejoin:round">${escapeHtml(z.name)}</text>`;
  });
  const activeIncidents = state.incidents.filter((i) => !['cancelled', 'resolved'].includes(i.status));
  const links = activeIncidents
    .filter((inc) => inc.technicianId)
    .map((inc) => {
      const tech = state.technicians.find((t) => t.id === inc.technicianId);
      if (!tech) return '';
      const a = projectCoord(tech.lat, tech.lng);
      const b = projectCoord(inc.lat, inc.lng);
      return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="4 3" opacity="0.85" />`;
    });
  const techPins = state.technicians.map((t) => {
    const pt = projectCoord(t.lat, t.lng);
    const fill = t.status === 'available' ? '#10b981' : '#f59e0b';
    return `<g><circle cx="${pt.x}" cy="${pt.y}" r="5.5" fill="${fill}" stroke="#0a0d12" stroke-width="1.5"><title>${escapeHtml(t.name)} (${t.trade}) - ${t.status}</title></circle></g>`;
  });
  const incPins = activeIncidents.map((inc) => {
    const pt = projectCoord(inc.lat, inc.lng);
    return `<g><circle cx="${pt.x}" cy="${pt.y}" r="9" fill="rgba(242,47,70,0.22)" /><circle cx="${pt.x}" cy="${pt.y}" r="4.5" fill="#f22f46" stroke="#fff" stroke-width="1.2"><title>${escapeHtml(inc.code)} (${inc.severity}) - ${escapeHtml(inc.address)}</title></circle></g>`;
  });
  svg.innerHTML = lines.join('') + labels.join('') + links.join('') + techPins.join('') + incPins.join('');
}

function renderIncidents() {
  const body = $('incidentsBody');
  if (!state.incidents.length) {
    body.innerHTML = '<tr><td colspan="9" class="table-empty">No dispatch tickets yet.</td></tr>';
    return;
  }
  const statuses = ['confirmed', 'en_route', 'updated', 'escalated', 'resolved', 'cancelled'];
  body.innerHTML = state.incidents
    .map(
      (inc) => `
      <tr>
        <td class="mono">${escapeHtml(inc.code)}</td>
        <td><span class="badge ${severityBadgeClass(inc.severity)}">${escapeHtml(inc.severity)}</span></td>
        <td class="mono">${escapeHtml(inc.trade)}</td>
        <td><strong>${escapeHtml(inc.address)}</strong><br /><span class="sub-hint">${escapeHtml(inc.summary)}</span></td>
        <td>${escapeHtml(inc.technicianName || 'Unassigned')}</td>
        <td class="mono">${inc.etaMinutes !== null ? `${inc.etaMinutes}m` : '—'}</td>
        <td><span class="badge ${statusBadgeClass(inc.status)}">${escapeHtml(inc.status)}</span></td>
        <td><span class="badge ${inc.source === 'protocol_harness' ? 'badge-warn' : 'badge-ok'}">${inc.source === 'protocol_harness' ? 'harness' : 'live'}</span></td>
        <td>
          <select class="status-select" data-code="${escapeHtml(inc.code)}" aria-label="Update status for ${escapeHtml(inc.code)}">
            ${statuses.map((s) => `<option value="${s}" ${s === inc.status ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </td>
      </tr>`,
    )
    .join('');

  body.querySelectorAll('.status-select').forEach((sel) => {
    sel.addEventListener('change', async (ev) => {
      const code = ev.target.dataset.code;
      const status = ev.target.value;
      const res = await fetch(`/api/incidents/${encodeURIComponent(code)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        showToast('Failed to update ticket status');
        return;
      }
      showToast(`Ticket ${code} marked ${status}`);
    });
  });
}

async function selectCall(callSid) {
  state.selectedCallSid = callSid;
  renderCallList();
  try {
    const res = await fetch(`/api/calls/${encodeURIComponent(callSid)}`);
    if (res.ok) {
      const data = await res.json();
      state.selectedEvents = data.events || [];
      renderSelectedCall();
    }
  } catch {
    showToast('Failed to load call events');
  }
}

async function loadOverview() {
  const res = await fetch('/api/overview');
  const data = await res.json();
  state.readiness = data.readiness;
  state.metrics = data.metrics;
  state.technicians = data.technicians || [];
  state.incidents = data.incidents || [];
  state.calls = data.calls || [];

  renderReadiness();
  renderMetrics();
  renderTechnicians();
  renderMap();
  renderIncidents();
  renderCallList();

  if (!state.selectedCallSid && state.calls.length > 0) {
    await selectCall(state.calls[0].callSid);
  } else {
    renderSelectedCall();
  }
}

function connectDashboardWs() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${window.location.host}/ws/dashboard`);
  ws.addEventListener('open', () => {
    $('wsIndicator').className = 'ws-indicator connected';
    $('wsText').textContent = 'Live';
  });
  ws.addEventListener('close', () => {
    $('wsIndicator').className = 'ws-indicator disconnected';
    $('wsText').textContent = 'Reconnecting';
    setTimeout(connectDashboardWs, 2000);
  });
  ws.addEventListener('message', (msg) => {
    let evt;
    try {
      evt = JSON.parse(msg.data);
    } catch {
      return;
    }
    if (evt.type === 'stats_updated') {
      state.metrics = evt.data;
      renderMetrics();
    } else if (evt.type === 'technicians_updated') {
      state.technicians = evt.data.technicians || [];
      renderTechnicians();
      renderMap();
    } else if (evt.type === 'incident_updated') {
      const inc = evt.data.incident;
      if (inc) {
        const idx = state.incidents.findIndex((i) => i.code === inc.code);
        if (idx >= 0) state.incidents[idx] = inc;
        else state.incidents.unshift(inc);
        renderIncidents();
        renderMap();
        renderMetrics();
      }
    } else if (evt.type === 'call_updated') {
      const c = evt.data.call;
      if (c) {
        const idx = state.calls.findIndex((x) => x.callSid === c.callSid);
        if (idx >= 0) state.calls[idx] = c;
        else state.calls.unshift(c);
        if (!state.selectedCallSid) state.selectedCallSid = c.callSid;
        renderCallList();
        renderSelectedCall();
        renderMetrics();
      }
    } else if (evt.type === 'call_event') {
      const ev = evt.data;
      if (ev.callSid === state.selectedCallSid) {
        state.selectedEvents.push(ev);
        renderSelectedCall();
      }
    }
  });
}

// ── Protocol Test Harness (real WebSocket frames to /ws/relay) ───────────────

function logWire(dir, obj) {
  const el = $('wireLog');
  if (el.textContent.startsWith('Connect to /ws/relay')) el.textContent = '';
  const line = `[${shortTime(new Date().toISOString())}] ${dir} ${JSON.stringify(obj)}\n`;
  el.textContent += line;
  el.scrollTop = el.scrollHeight;
}

function setHarnessUi(connected) {
  $('harnessStatus').textContent = connected ? 'connected' : 'disconnected';
  $('harnessStatus').className = `badge ${connected ? 'badge-ok' : 'badge-muted'}`;
  $('harnessConnectBtn').disabled = connected;
  $('harnessDisconnectBtn').disabled = !connected;
  $('harnessInterruptBtn').disabled = !connected;
  $('harnessSendBtn').disabled = !connected;
  document.querySelectorAll('.dtmf-btn').forEach((b) => {
    b.disabled = !connected;
  });
}

function sendHarnessFrame(obj) {
  if (!state.harnessWs || state.harnessWs.readyState !== 1) return;
  state.harnessWs.send(JSON.stringify(obj));
  logWire('OUT ->', obj);
}

function connectHarness() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${window.location.host}/ws/relay?source=protocol_harness`);
  state.harnessWs = ws;
  state.harnessCallSid = `HARNESS-${Date.now().toString(36).toUpperCase()}`;

  ws.addEventListener('open', () => {
    setHarnessUi(true);
    const setupFrame = {
      type: 'setup',
      sessionId: `VX-${Date.now()}`,
      callSid: state.harnessCallSid,
      from: $('harnessCallerPhone').value.trim() || '+15125550199',
      to: state.readiness?.phoneNumber || 'LineDispatch-Harness',
      direction: 'inbound',
      customParameters: { source: 'protocol_harness' },
    };
    sendHarnessFrame(setupFrame);
    state.selectedCallSid = state.harnessCallSid;
    state.selectedEvents = [];
    showToast(`Harness connected: ${state.harnessCallSid}`);
  });

  ws.addEventListener('message', (msg) => {
    try {
      const parsed = JSON.parse(msg.data);
      logWire('IN  <-', parsed);
    } catch {
      logWire('IN  <-', msg.data);
    }
  });

  ws.addEventListener('close', () => {
    setHarnessUi(false);
    state.harnessWs = null;
  });
}

// ── Tabs & Events ─────────────────────────────────────────────────────────────

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach((t) => {
      const active = t.dataset.tab === target;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-pane').forEach((p) => {
      p.classList.toggle('active', p.id === `pane-${target}`);
    });
  });
});

$('phoneBadge').addEventListener('click', async () => {
  const num = $('phoneNumberText').textContent;
  if (!num) return;
  try {
    await navigator.clipboard.writeText(num);
    showToast(`Copied ${num}`);
  } catch {
    showToast(num);
  }
});

let twilioSdkPromise = null;
let voiceDevice = null;

function loadTwilioVoiceSdk() {
  if (window.Twilio?.Device) return Promise.resolve(window.Twilio);
  if (!twilioSdkPromise) {
    twilioSdkPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/twilio.min.js';
      s.async = true;
      s.onload = () => (window.Twilio?.Device ? resolve(window.Twilio) : reject(new Error('Twilio.Device unavailable')));
      s.onerror = () => reject(new Error('Failed to load /vendor/twilio.min.js'));
      document.head.appendChild(s);
    });
  }
  return twilioSdkPromise;
}

$('browserCallBtn').addEventListener('click', async () => {
  if (state.activeBrowserCall) {
    state.activeBrowserCall.disconnect();
    state.activeBrowserCall = null;
    $('browserCallLabel').textContent = 'Call in Browser';
    return;
  }
  if (!state.readiness?.browserVoiceSdkConfigured) {
    showToast('Browser Voice SDK requires TWILIO_API_KEY, TWILIO_API_SECRET & TWILIO_TWIML_APP_SID.');
    document.querySelector('.tab[data-tab="setup"]')?.click();
    return;
  }
  $('browserCallLabel').textContent = 'Connecting…';
  try {
    const res = await fetch('/api/voice-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok || !data.token) {
      throw new Error(data.error || 'Could not obtain Twilio Voice token');
    }
    const TwilioLib = await loadTwilioVoiceSdk();
    if (voiceDevice) {
      voiceDevice.destroy();
    }
    voiceDevice = new TwilioLib.Device(data.token, { logLevel: 1 });
    const call = await voiceDevice.connect({ params: { source: 'live_twilio' } });
    state.activeBrowserCall = call;
    $('browserCallLabel').textContent = 'Hang Up Call';
    showToast('Browser call connected — speak into your microphone.');

    const resetBtn = () => {
      state.activeBrowserCall = null;
      $('browserCallLabel').textContent = 'Call in Browser';
    };
    call.on('disconnect', () => {
      resetBtn();
      showToast('Browser call ended.');
    });
    call.on('cancel', resetBtn);
    call.on('error', (err) => {
      resetBtn();
      showToast(`Call error: ${err?.message || 'Unknown'}`);
    });
  } catch (err) {
    $('browserCallLabel').textContent = 'Call in Browser';
    showToast(err?.message || 'Browser call failed');
  }
});

$('harnessConnectBtn').addEventListener('click', connectHarness);
$('harnessDisconnectBtn').addEventListener('click', () => {
  if (state.harnessWs) state.harnessWs.close();
});
$('harnessInterruptBtn').addEventListener('click', () => {
  sendHarnessFrame({
    type: 'interrupt',
    utteranceUntilInterrupt: 'Caller interrupted agent mid-sentence',
    durationMs: 420,
  });
});
$('harnessSendBtn').addEventListener('click', () => {
  const input = $('harnessPromptInput');
  const text = input.value.trim();
  if (!text) return;
  sendHarnessFrame({ type: 'prompt', voicePrompt: text, lang: 'en-US', last: true });
  input.value = '';
});
$('harnessPromptInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('harnessSendBtn').click();
});
document.querySelectorAll('.chip[data-prompt]').forEach((chip) => {
  chip.addEventListener('click', () => {
    $('harnessPromptInput').value = chip.dataset.prompt || '';
    if (state.harnessWs && state.harnessWs.readyState === 1) {
      $('harnessSendBtn').click();
    }
  });
});
document.querySelectorAll('.dtmf-btn[data-dtmf]').forEach((btn) => {
  btn.addEventListener('click', () => {
    sendHarnessFrame({ type: 'dtmf', digit: btn.dataset.dtmf });
  });
});
$('clearWireBtn').addEventListener('click', () => {
  $('wireLog').textContent = '';
});
$('resetFleetBtn').addEventListener('click', async () => {
  const res = await fetch('/api/demo/reset', { method: 'POST' });
  if (res.ok) showToast('Technician fleet reset to available');
  else showToast('Fleet reset disabled');
});

loadOverview().then(connectDashboardWs);
