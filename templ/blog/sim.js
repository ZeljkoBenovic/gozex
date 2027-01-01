(function () {
  'use strict';

  // ── WASM Kernel Loader (/assets/cluster.wasm) ─────────────────────────────────
  const kernel = {
    loaded: false,
    bytes: 0,
    iso_x: (u, v, tileW, cx, panX) => cx + panX + ((u - 3.35) - (v - 2.15)) * tileW * 0.92,
    iso_y: (u, v, z, tileW, cy, panY, zoom) => cy + panY + ((u - 3.35) + (v - 2.15)) * (tileW * 0.5) * 0.92 - z * zoom,
    bezier_quad: (p0, p1, p2, t) => { const it = 1 - t; return it * it * p0 + 2 * it * t * p1 + t * t * p2; },
    spring_step: (cur, target, factor) => cur + (target - cur) * factor,
    sample_rps: (isSpike, crashed, wave, jitter) => isSpike ? (4600 + jitter * 380) : ((crashed ? 135 : 182) + wave * 18 + jitter * 16),
    sample_latency: (isSpike, crashed, drifted, syncing, jitter) => (isSpike ? 5.8 : 2.0) + (crashed === 0 ? 0 : crashed === 1 ? 5.2 : 9.4) + (drifted ? 1.4 : 0) + (syncing ? 0.8 : 0) + jitter * 0.45,
    sample_cpu: (isSpike, spawning, syncing, wave, jitter) => Math.max(8, Math.min(96, (isSpike ? 84 : 36) + (spawning ? 16 : 0) + (syncing ? 8 : 0) + wave * 4 + jitter * 3)),
    slo_score: (crashed, drifted) => crashed ? 99.94 : drifted ? 99.98 : 99.99,
    burn_rate: (crashed, drifted) => crashed ? 1.85 : drifted ? 0.42 : 0.04,
    ring_quorum_ok: (az1, az2) => (az1 && az2) ? 0 : 1,
  };

  async function initWasm() {
    try {
      const resp = await fetch('/assets/cluster.wasm');
      if (!resp.ok) return;
      const buf = await resp.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(buf, {});
      const api = instance.exports;
      if (typeof api.__wasm_call_ctors === 'function') api.__wasm_call_ctors();
      ['iso_x', 'iso_y', 'bezier_quad', 'spring_step', 'sample_rps', 'sample_latency', 'sample_cpu', 'slo_score', 'burn_rate', 'ring_quorum_ok']
        .forEach(fn => { if (typeof api[fn] === 'function') kernel[fn] = api[fn]; });
      kernel.loaded = true;
      kernel.bytes = buf.byteLength;
      const kb = (buf.byteLength / 1024).toFixed(1) + ' KB';
      const elRibbon = document.getElementById('wasm-size-ribbon');
      const elStat = document.getElementById('wasm-size-stat');
      if (elRibbon) elRibbon.textContent = kb;
      if (elStat) elStat.textContent = kb;
      if (window.__zexPushLoki) window.__zexPushLoki('ok', 'wasm', 'cluster.wasm instantiated size=' + kb + ' gc_pauses=0');
    } catch (_) {
      // Progressive fallback to identical JS math when cluster.wasm is absent
    }
  }
  initWasm();

  // ── Shared Interactive Project Pods (Home + /projects) ────────────────────────
  const podRestarts = {};
  function updateProjReady(card) {
    const pods = card.querySelectorAll('.pod-hex');
    let ready = 0;
    pods.forEach(p => { if (!p.classList.contains('terminating') && !p.classList.contains('creating')) ready++; });
    const rEl = card.querySelector('.pod-ready-txt');
    const rsEl = card.querySelector('.pod-restarts-txt');
    const id = card.dataset.proj || 'app';
    if (rEl) {
      rEl.textContent = 'Ready ' + ready + '/' + pods.length;
      rEl.style.color = ready === pods.length ? 'var(--green)' : 'var(--amber)';
    }
    if (rsEl) rsEl.textContent = 'restarts: ' + (podRestarts[id] || 0);
  }

  function cyclePod(el) {
    if (!el || el.classList.contains('terminating') || el.classList.contains('creating')) return;
    const card = el.closest('.proj-card');
    const id = card?.dataset.proj || 'app';
    const label = el.dataset.pod || 'p0';
    el.classList.remove('ready-flash');
    el.classList.add('terminating');
    el.textContent = '×';
    podRestarts[id] = (podRestarts[id] || 0) + 1;
    if (card) updateProjReady(card);
    if (window.__zexPushLoki) window.__zexPushLoki('warn', 'kubelet', 'pod/' + id + '-' + label + ' terminated -> ReplicaSet recreating');

    setTimeout(() => {
      el.classList.remove('terminating');
      el.classList.add('creating');
      el.textContent = '…';
    }, 600);
    setTimeout(() => {
      el.classList.remove('creating');
      el.classList.add('ready-flash');
      el.textContent = label;
      if (card) updateProjReady(card);
      if (window.__zexPushLoki) window.__zexPushLoki('ok', 'kubelet', 'pod/' + id + '-' + label + ' Running 1/1 (restarts=' + podRestarts[id] + ')');
    }, 1350);
  }

  function rolloutCard(card) {
    if (!card) return;
    card.classList.remove('rolling');
    void card.offsetWidth;
    card.classList.add('rolling');
    const pods = card.querySelectorAll('.pod-hex');
    pods.forEach((p, idx) => setTimeout(() => cyclePod(p), idx * 320));
  }

  document.addEventListener('click', e => {
    const pod = e.target.closest('.pod-hex');
    if (pod) { cyclePod(pod); return; }
    const rollBtn = e.target.closest('.proj-roll-btn');
    if (rollBtn) { rolloutCard(rollBtn.closest('.proj-card')); return; }
    const descBtn = e.target.closest('.proj-desc-btn');
    if (descBtn) {
      const box = descBtn.closest('.proj-card')?.querySelector('.proj-describe');
      if (box) box.classList.toggle('open');
      return;
    }
    const copyBtn = e.target.closest('.copy-btn');
    if (copyBtn) {
      const txt = copyBtn.dataset.copy || copyBtn.closest('pre')?.querySelector('code')?.textContent || '';
      navigator.clipboard?.writeText(txt);
      const prev = copyBtn.textContent;
      copyBtn.textContent = 'copied ✓';
      setTimeout(() => { copyBtn.textContent = prev; }, 1300);
    }
  });

  const rolloutAllBtn = document.getElementById('btn-rollout-all');
  if (rolloutAllBtn) {
    rolloutAllBtn.addEventListener('click', () => {
      document.querySelectorAll('#proj-grid .proj-card').forEach((card, i) => {
        if (card.style.display !== 'none') setTimeout(() => rolloutCard(card), i * 240);
      });
    });
  }

  // ── 404 Degraded Isometric Pod Canvas ─────────────────────────────────────────
  const c404 = document.getElementById('canvas-404');
  if (c404) {
    const ctx404 = c404.getContext('2d');
    function draw404(now) {
      ctx404.clearRect(0, 0, 280, 170);
      const cx = 140 + Math.sin(now * 0.03) * 1.8, cy = 104 + Math.cos(now * 0.004) * 4, rx = 38, ry = 19, h = 34;
      ctx404.beginPath(); ctx404.ellipse(140, 126, 48 + Math.sin(now * 0.008) * 8, 22, 0, 0, Math.PI * 2);
      ctx404.strokeStyle = 'rgba(255,46,85,0.45)'; ctx404.setLineDash([4, 4]); ctx404.stroke(); ctx404.setLineDash([]);
      ctx404.beginPath(); ctx404.moveTo(cx, cy - h - ry); ctx404.lineTo(cx + rx, cy - h); ctx404.lineTo(cx, cy - h + ry); ctx404.lineTo(cx - rx, cy - h); ctx404.closePath();
      ctx404.fillStyle = '#1b0c12'; ctx404.fill(); ctx404.strokeStyle = '#ff2e55'; ctx404.lineWidth = 1.5; ctx404.stroke();
      ctx404.beginPath(); ctx404.moveTo(cx - rx, cy - h); ctx404.lineTo(cx, cy - h + ry); ctx404.lineTo(cx, cy + ry); ctx404.lineTo(cx - rx, cy); ctx404.closePath();
      ctx404.fillStyle = '#12080c'; ctx404.fill(); ctx404.stroke();
      ctx404.beginPath(); ctx404.moveTo(cx + rx, cy - h); ctx404.lineTo(cx, cy - h + ry); ctx404.lineTo(cx, cy + ry); ctx404.lineTo(cx + rx, cy); ctx404.closePath();
      ctx404.fillStyle = '#0a0406'; ctx404.fill(); ctx404.stroke();
      ctx404.beginPath(); ctx404.arc(cx, cy - h, 4.5, 0, Math.PI * 2);
      ctx404.fillStyle = Math.sin(now * 0.012) > 0 ? '#ff2e55' : '#ffb020'; ctx404.fill();
      requestAnimationFrame(draw404);
    }
    requestAnimationFrame(draw404);
  }

  // ── Home Page Control Plane + Multi-AZ GLTM + Incident + Observability ────────
  const canvasV2 = document.getElementById('canvas-v2');
  if (!canvasV2) return;

  const ctxV2 = canvasV2.getContext('2d');
  const asciiV2 = document.getElementById('ascii-v2');
  const yamlV2 = document.getElementById('yaml-v2');
  const canvasProm = document.getElementById('canvas-prom');
  const ctxProm = canvasProm.getContext('2d');
  const promTip = document.getElementById('prom-tooltip');

  let w2 = 680, h2 = 448, vpMode = 'iso', versionNum = [2, 3, 1], spikeEndV2 = 0;
  let panX = 5, panY = 18, targetPanX = 5, targetPanY = 18, zoom = 0.72, targetZoom = 0.72;
  let isDragging = false, didDrag = false, dragStartX = 0, dragStartY = 0, panStartX = 0, panStartY = 0;

  // Respect prefers-reduced-motion gracefully
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    vpMode = 'yaml';
  }

  const workloads = [
    { id: 'git',          name: 'git / platform-repo',   zone: 'Control · GitHub',         desc: 'Declarative IaC + Helm + Apps-of-Apps manifests',            u: 0.35, v: 0.45, layer: 'git',   color: '#ffb020', state: 'healthy', lift: 0 },
    { id: 'argo',         name: 'argocd / reconciler',   zone: 'Control · GitOps Hub',     desc: 'Continuous drift detection & automated self-heal',            u: 1.45, v: 0.45, layer: 'argo',  color: '#00d9ff', state: 'healthy', lift: 0 },
    { id: 'signer',       name: 'hsm / web3signer',      zone: 'Isolated AWS Vault',       desc: 'HSM-backed protocol signing service',                         u: 2.55, v: 0.45, layer: 'sec',   color: '#a78bfa', state: 'healthy', lift: 0 },
    { id: 'core',         name: 'eks / core-sequencer',  zone: 'AZ-1A · Production EKS',   desc: 'Multi-AZ Execution & Consensus Layer P2P node',               u: 0.35, v: 2.05, layer: 'eks',   color: '#00d9ff', state: 'healthy', lift: 0 },
    { id: 'karp',         name: 'sys / karpenter-spot',  zone: 'AZ-1A/B · Autoscaler',     desc: 'Spot NodePool bin-packing (-60% cloud spend)',                u: 1.45, v: 2.05, layer: 'eks',   color: '#00d9ff', state: 'healthy', lift: 0 },
    { id: 'istio',        name: 'mesh / istio-mtls',     zone: 'AZ-1B · Service Mesh',     desc: 'Zero-trust mTLS & NetworkPolicy enforcement',                 u: 2.55, v: 2.05, layer: 'eks',   color: '#00d9ff', state: 'healthy', lift: 0 },
    { id: 'otel-agent',   name: 'obs / prom-otel-agent', zone: 'EKS DaemonSet · Shipper',  desc: 'Scrapes metrics & tails pod logs → remote_write + OTLP',      u: 2.55, v: 2.95, layer: 'ship',  color: '#ff9f1c', state: 'healthy', lift: 0 },
    { id: 'gombak',       name: 'job / gombak',          zone: 'OSS · Go Tooling',         desc: 'MikroTik router backup fleet automation (★ 14)',              u: 0.15, v: 4.25, layer: 'oss',   color: '#3ddc84', state: 'healthy', lift: 0 },
    { id: 'tsbc',         name: 'deploy / tsbc',         zone: 'OSS · Go / Kamailio',      desc: 'Containerised Teams Direct Routing SBC (★ 13)',               u: 1.10, v: 4.25, layer: 'oss',   color: '#3ddc84', state: 'healthy', lift: 0 },
    { id: 'kmon',         name: 'cli / kmon',            zone: 'OSS · K8s / k9s',          desc: 'PVC debug pod & VolumeSnapshot CLI plugin',                   u: 2.05, v: 4.25, layer: 'oss',   color: '#3ddc84', state: 'healthy', lift: 0 },
    { id: 'tpser',        name: 'tool / tpser',          zone: 'OSS · EVM LoadGen',        desc: 'Sustained TPS & gas utilisation stress-tester',               u: 3.00, v: 4.25, layer: 'oss',   color: '#3ddc84', state: 'healthy', lift: 0 },
    { id: 'mimir-dist',   name: 'mimir / distributor',   zone: 'GLTM · Ingestion Tier',    desc: 'Receives Prometheus remote_write, validates & hashes series', u: 4.55, v: 1.35, layer: 'gltm',  color: '#ff9f1c', state: 'healthy', lift: 0 },
    { id: 'loki-dist',    name: 'loki / distributor',    zone: 'GLTM · Ingestion Tier',    desc: 'Receives OTLP/Promtail log streams & routes to hash ring',    u: 4.55, v: 2.75, layer: 'gltm',  color: '#a78bfa', state: 'healthy', lift: 0 },
    { id: 'ingester-az1', name: 'ring / ingester-az1',   zone: 'GLTM · AZ-1A Hash Ring',   desc: 'Zone-aware Mimir/Loki ingester (RF=3) — active WAL & chunks', u: 5.75, v: 1.15, layer: 'ring',  color: '#ff9f1c', state: 'healthy', lift: 0 },
    { id: 'ingester-az2', name: 'ring / ingester-az2',   zone: 'GLTM · AZ-1B Hash Ring',   desc: 'Zone-aware Mimir/Loki ingester (RF=3) — multi-AZ quorum',     u: 5.75, v: 2.55, layer: 'ring',  color: '#a78bfa', state: 'healthy', lift: 0 },
    { id: 'querier',      name: 'gltm / querier-tempo',  zone: 'GLTM · Query & Traces',    desc: 'PromQL, LogQL & Tempo distributed query fan-out engine',      u: 6.95, v: 1.15, layer: 'gltm',  color: '#00d9ff', state: 'healthy', lift: 0 },
    { id: 's3-blocks',    name: 's3 / tsdb-log-blocks',  zone: 'GLTM · Object Storage',    desc: 'Compacted Mimir TSDB blocks, Loki chunks & Tempo traces',     u: 6.95, v: 2.30, layer: 'store', color: '#3ddc84', state: 'healthy', lift: 0 },
    { id: 'grafana',      name: 'grafana / dashboards',  zone: 'GLTM · Visualization',     desc: 'Unified PromQL/LogQL/Tempo dashboards & alert routing',       u: 6.95, v: 3.40, layer: 'viz',   color: '#ffb020', state: 'healthy', lift: 0 },
  ];

  const linksV2 = [
    [0,1,'git'],[1,2,'sync'],[1,3,'sync'],[1,4,'sync'],[1,5,'sync'],[3,4,'mtls'],[4,5,'mtls'],[2,5,'mtls'],
    [3,6,'rwrite'],[4,6,'rwrite'],[5,6,'logs'],[3,7,'oss'],[4,8,'oss'],[4,9,'oss'],[5,10,'oss'],[3,10,'mtls'],
    [6,11,'rwrite'],[6,12,'logs'],[11,13,'rwrite'],[11,14,'rwrite'],[12,13,'logs'],[12,14,'logs'],[13,14,'ring'],
    [13,15,'rwrite'],[14,15,'logs'],[13,16,'rwrite'],[14,16,'logs'],[16,15,'mtls'],[15,17,'mtls'],
  ];

  let packetsV2 = [], selectedIdx = -1, hoverIdx = -1;

  function resizeV2() {
    const rect = canvasV2.parentElement.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    w2 = Math.max(320, rect.width); h2 = Math.max(320, rect.height);
    canvasV2.width = w2 * dpr; canvasV2.height = h2 * dpr; ctxV2.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resizeV2();

  function isoProject(u, v, z = 0) {
    const tileW = Math.min(w2 * 0.132, 86) * zoom;
    return {
      x: kernel.iso_x(u, v, tileW, w2 * 0.45, panX),
      y: kernel.iso_y(u, v, z, tileW, h2 * 0.34, panY, zoom),
    };
  }

  function setCameraPreset(preset) {
    document.querySelectorAll('.cam-btn').forEach(b => b.classList.toggle('active', b.dataset.cam === preset));
    if (preset === 'eks') { targetZoom = 1.02; targetPanX = 165; targetPanY = 48; }
    else if (preset === 'gltm') { targetZoom = 1.06; targetPanX = -195; targetPanY = -68; }
    else { targetZoom = 0.72; targetPanX = 5; targetPanY = 18; }
  }
  document.querySelectorAll('.cam-btn').forEach(b => b.addEventListener('click', () => setCameraPreset(b.dataset.cam)));

  function findIsoNode(cx, cy) {
    const r = canvasV2.getBoundingClientRect(), mx = cx - r.left, my = cy - r.top;
    let best = -1, bd = 36 * zoom;
    workloads.forEach((n, i) => {
      const p = isoProject(n.u, n.v, 16 + n.lift), d = Math.hypot(mx - p.x, my - p.y);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  canvasV2.addEventListener('mousedown', e => {
    isDragging = true; didDrag = false;
    dragStartX = e.clientX; dragStartY = e.clientY;
    panStartX = targetPanX; panStartY = targetPanY;
    canvasV2.classList.add('panning');
  });
  window.addEventListener('mousemove', e => {
    if (isDragging) {
      const dx = e.clientX - dragStartX, dy = e.clientY - dragStartY;
      if (Math.hypot(dx, dy) > 4) didDrag = true;
      targetPanX = Math.max(-520, Math.min(520, panStartX + dx));
      targetPanY = Math.max(-340, Math.min(340, panStartY + dy));
    } else if (vpMode === 'iso') {
      hoverIdx = findIsoNode(e.clientX, e.clientY);
    }
  });
  window.addEventListener('mouseup', e => {
    if (!isDragging) return;
    isDragging = false;
    canvasV2.classList.remove('panning');
    if (!didDrag) {
      const idx = findIsoNode(e.clientX, e.clientY);
      selectedIdx = (idx >= 0 && selectedIdx !== idx) ? idx : -1;
      updateTelemetryV2();
    }
  });
  canvasV2.addEventListener('mouseleave', () => { if (!isDragging) hoverIdx = -1; });
  canvasV2.addEventListener('wheel', e => {
    e.preventDefault();
    targetZoom = Math.max(0.52, Math.min(1.65, targetZoom + (e.deltaY < 0 ? 0.08 : -0.08)));
  }, { passive: false });
  document.getElementById('btn-zoom-in')?.addEventListener('click', () => { targetZoom = Math.min(1.65, targetZoom + 0.14); });
  document.getElementById('btn-zoom-out')?.addEventListener('click', () => { targetZoom = Math.max(0.52, targetZoom - 0.14); });

  function setV2Log(html) { const el = document.getElementById('v2-log'); if (el) el.innerHTML = html; }
  function setSyncBadge(t, c) { const el = document.getElementById('sync-badge'); if (el) { el.textContent = t; el.style.color = c; } }

  function updateTelemetryV2() {
    if (selectedIdx < 0) {
      document.getElementById('tel-name').textContent = 'all workloads (overview)';
      document.getElementById('tel-zone').textContent = 'Consensys EKS + GLTM';
      document.getElementById('tel-desc').textContent = 'Click any block to highlight live connections & packet paths';
      const st = document.getElementById('tel-state');
      st.textContent = workloads.filter(w => w.state === 'healthy').length + '/' + workloads.length + ' Ready';
      st.style.color = 'var(--green)';
      return;
    }
    const n = workloads[selectedIdx];
    document.getElementById('tel-name').textContent = n.name;
    document.getElementById('tel-zone').textContent = n.zone;
    document.getElementById('tel-desc').textContent = n.desc;
    const st = document.getElementById('tel-state');
    if (n.state === 'crash') { st.textContent = 'CrashLoopBackOff · Healing'; st.style.color = 'var(--crimson)'; }
    else if (n.state === 'drift') { st.textContent = 'OutOfSync · Drift'; st.style.color = 'var(--amber)'; }
    else if (n.state === 'syncing') { st.textContent = 'Syncing · RollingUpdate'; st.style.color = 'var(--cyan)'; }
    else if (n.state === 'spawning') { st.textContent = 'Karpenter Provisioning'; st.style.color = 'var(--amber)'; }
    else { st.textContent = 'Synced · Ready 1/1'; st.style.color = 'var(--green)'; }
  }

  function setVpMode(mode) {
    vpMode = mode;
    document.querySelectorAll('.vptab').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    canvasV2.style.display = mode === 'iso' ? 'block' : 'none';
    asciiV2.style.display = mode === 'ascii' ? 'block' : 'none';
    yamlV2.style.display = mode === 'yaml' ? 'block' : 'none';
    document.getElementById('v2-hud-top').style.display = mode === 'yaml' ? 'none' : 'flex';
    document.getElementById('v2-hud-bot').style.display = mode === 'yaml' ? 'none' : 'flex';
    if (mode === 'iso') resizeV2();
  }
  document.querySelectorAll('.vptab').forEach(b => b.addEventListener('click', () => setVpMode(b.dataset.mode)));
  setVpMode(vpMode);

  // ── Loki Structured Log Stream ────────────────────────────────────────────────
  const lokiLogs = [];
  let lokiFilter = 'all';
  function pushLoki(lvl, app, msg) {
    lokiLogs.unshift({ ts: new Date().toTimeString().slice(0, 8), lvl, app, msg });
    if (lokiLogs.length > 45) lokiLogs.pop();
    renderLoki();
  }
  window.__zexPushLoki = pushLoki;

  function renderLoki() {
    const el = document.getElementById('loki-stream');
    if (!el) return;
    const rows = lokiLogs.filter(l => lokiFilter === 'all' ? true : lokiFilter === 'warn' ? (l.lvl === 'warn' || l.lvl === 'err') : l.app === lokiFilter);
    el.innerHTML = rows.slice(0, 14).map(l => {
      const cls = l.lvl === 'err' ? 'lvl-err' : l.lvl === 'warn' ? 'lvl-warn' : l.lvl === 'ok' ? 'lvl-ok' : 'lvl-info';
      const tag = l.lvl === 'err' ? 'ERR' : l.lvl === 'warn' ? 'WRN' : l.lvl === 'ok' ? 'OK ' : 'INF';
      return '<div class="loki-line"><span class="loki-ts">' + l.ts + '</span><span class="loki-lvl ' + cls + '">' + tag + '</span><span class="loki-app">' + l.app + '</span><span style="color:var(--text-muted)">' + l.msg + '</span></div>';
    }).join('');
  }
  document.querySelectorAll('.loki-flt').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.loki-flt').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    lokiFilter = b.dataset.flt;
    renderLoki();
  }));

  pushLoki('ok', 'argocd', 'reconciliation complete app=consensys-prod rev=v2.3.1 status=Synced');
  pushLoki('info', 'mimir', 'remote_write active 18.4k series/s -> distributor -> ingester-az1/az2 (RF=3)');
  pushLoki('info', 'karpenter', 'consolidated 2 underutilized spot nodes savings_pct=60.4%');
  pushLoki('info', 'istio', 'mTLS cert rotation complete spiffe://cluster.local/ns/consensys');

  // ── Incident Commander ────────────────────────────────────────────────────────
  let incCounter = 41, activeIncident = null;
  let incHistory = [
    { id: 'INC-041', title: 'Game Day: EKS AZ-1B Chaos Failover', mttr: 'MTTR 42s' },
    { id: 'INC-040', title: 'Spot NodePool Rebalance Stress Test', mttr: '0% Drop' },
  ];
  const incForm = document.getElementById('inc-declare-form');
  function toggleIncForm(force) {
    const open = force !== undefined ? force : !incForm.classList.contains('open');
    incForm.classList.toggle('open', open);
    if (open) {
      document.getElementById('inc-deck')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      document.getElementById('inc-custom')?.focus();
    }
  }
  document.getElementById('act-inc-toggle')?.addEventListener('click', () => toggleIncForm(true));
  document.getElementById('btn-open-declare')?.addEventListener('click', () => toggleIncForm());
  document.getElementById('btn-cancel-inc')?.addEventListener('click', () => toggleIncForm(false));

  function declareIncident(sev, title, opts = {}) {
    incCounter++;
    const id = 'INC-0' + incCounter;
    const affected = opts.affected || (sev === 'SEV-1' ? [3, 5] : [4]);
    affected.forEach(i => workloads[i].state = sev === 'SEV-1' ? 'crash' : 'drift');
    selectedIdx = affected[0];
    updateTelemetryV2();
    const ts = new Date().toTimeString().slice(0, 8);
    activeIncident = {
      id, sev, title, status: 'INVESTIGATING', startedAt: Date.now(), affected,
      isAZOutage: !!opts.isAZOutage,
      timeline: opts.timeline || [ts + ' — ' + sev + ' declared by IC · affected: ' + affected.map(i => workloads[i].id).join(', ')],
    };
    toggleIncForm(false);
    const customInput = document.getElementById('inc-custom');
    if (customInput) customInput.value = '';
    setSyncBadge(opts.isAZOutage ? 'AZ-1A OUTAGE' : (sev + ' ACTIVE'), 'var(--crimson)');
    addPromAnnotation(opts.annotation || (id + ' ' + sev), '#ff2e55');
    pushLoki('err', 'incident', id + ' declared severity=' + sev + ' summary="' + title + '"');
    setV2Log('<span style="color:var(--crimson)">[' + id + ']</span> ' + sev + ' declared: ' + title);
    renderIncidentUI();
  }

  function triggerAZFailure() {
    if (activeIncident && activeIncident.isAZOutage) {
      document.getElementById('inc-deck')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const ts = new Date().toTimeString().slice(0, 8);
    workloads[4].state = 'syncing';
    setTimeout(() => { if (workloads[4].state === 'syncing') workloads[4].state = 'healthy'; }, 2400);
    const quorum = kernel.ring_quorum_ok(1, 0) ? 'holding quorum via ingester-az2 (AZ-1B)' : 'quorum degraded';
    declareIncident('SEV-1', 'AWS eu-west-1a Availability Zone Outage (EKS + Mimir AZ-1A)', {
      affected: [3, 13], isAZOutage: true, annotation: 'AZ-1A DOWN',
      timeline: [
        ts + ' — Alertmanager fired AZ1AOutage (eks/core-sequencer, ring/ingester-az1 unreachable)',
        ts + ' — Auto-declared SEV-1 · Paged IC · Istio draining AZ-1A endpoints',
        ts + ' — Mimir/Loki RF=3 hash ring ' + quorum + ' · zero metric loss',
      ],
    });
    pushLoki('err', 'istio', 'az=eu-west-1a failed — circuit-breaking to eu-west-1b');
    pushLoki('warn', 'mimir', 'ingester-az1 UNHEALTHY — remote_write serving via ingester-az2');
    setCameraPreset('all');
  }

  function mitigateIncident() {
    if (!activeIncident || activeIncident.status !== 'INVESTIGATING') return;
    activeIncident.status = 'MITIGATING';
    activeIncident.affected.forEach(i => workloads[i].state = 'spawning');
    updateTelemetryV2();
    activeIncident.timeline.push(new Date().toTimeString().slice(0, 8) + ' — Istio failover to AZ-1B + Karpenter Spot replacement triggered');
    addPromAnnotation('mitigating', '#ffb020');
    pushLoki('warn', 'incident', activeIncident.id + ' status=MITIGATING');
    renderIncidentUI();
  }

  function resolveIncident(silent = false) {
    if (!activeIncident) return;
    const secs = Math.max(1, Math.round((Date.now() - activeIncident.startedAt) / 1000));
    const res = activeIncident;
    res.affected.forEach(i => workloads[i].state = 'healthy');
    activeIncident = null;
    updateTelemetryV2();
    setSyncBadge('SYNCED', 'var(--green)');
    incHistory.unshift({ id: res.id, title: res.title, mttr: 'MTTR ' + secs + 's' });
    if (!silent) {
      addPromAnnotation('resolved ' + res.id, '#3ddc84');
      pushLoki('ok', 'incident', res.id + ' RESOLVED mttr=' + secs + 's');
      setV2Log('<span style="color:var(--green)">[' + res.id + ']</span> resolved in ' + secs + 's · blameless RCA filed');
    }
    renderIncidentUI();
  }

  function renderIncidentUI() {
    const deck = document.getElementById('inc-deck'), dot = document.getElementById('inc-dot');
    const chip = document.getElementById('inc-status-chip'), pane = document.getElementById('inc-active-pane');
    const hist = document.getElementById('inc-history-list');
    if (hist) {
      hist.innerHTML = incHistory.slice(0, 4).map(h =>
        '<div class="inc-hist-item"><div><span style="color:var(--green)">' + h.id + '</span> · ' + h.title + '</div><span class="chip chip-green">' + h.mttr + '</span></div>'
      ).join('');
    }
    if (!activeIncident) {
      deck?.classList.remove('active-inc');
      if (dot) dot.className = 'pulse';
      if (chip) { chip.className = 'chip chip-green'; chip.textContent = 'ALL SYSTEMS OPERATIONAL'; }
      if (pane) pane.innerHTML = '<div style="font-family:var(--font-mono);font-size:11.5px;color:var(--text-dim);padding:8px 0;">No active incidents. Trigger <strong style="color:var(--crimson)">🔥 AZ-1A Fail</strong> or <strong style="color:var(--crimson)">🚨 Incident</strong> above to test live failover, Prometheus alerting, and MTTR tracking.</div>';
      return;
    }
    const isMit = activeIncident.status === 'MITIGATING';
    const elapsed = Math.floor((Date.now() - activeIncident.startedAt) / 1000);
    deck?.classList.add('active-inc');
    if (dot) dot.className = isMit ? 'pulse-amber' : 'pulse-red';
    if (chip) { chip.className = isMit ? 'chip chip-amber' : 'chip chip-crimson'; chip.textContent = activeIncident.id + ' · ' + activeIncident.sev + ' · ' + activeIncident.status; }
    if (pane) {
      pane.innerHTML = '<div class="inc-card-live ' + (isMit ? 'mitigating' : '') + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">' +
        '<div><div style="font-family:var(--font-mono);font-size:10.5px;color:' + (isMit ? 'var(--amber)' : 'var(--crimson)') + ';margin-bottom:3px;">' + activeIncident.id + ' · ' + activeIncident.sev + ' · ELAPSED <span id="inc-timer">' + elapsed + 's</span></div>' +
        '<div style="color:var(--text);font-size:14px;font-weight:600;">' + activeIncident.title + '</div></div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
        (!isMit ? '<button class="btn btn-amber" id="btn-inc-mitigate">→ Mitigate (Failover AZ)</button>' : '') +
        '<button class="btn btn-green" id="btn-inc-resolve">✓ Resolve &amp; File RCA</button></div></div>' +
        '<div class="inc-timeline">' + activeIncident.timeline.map(l => '<div>› ' + l + '</div>').join('') + '</div></div>';
      document.getElementById('btn-inc-mitigate')?.addEventListener('click', mitigateIncident);
      document.getElementById('btn-inc-resolve')?.addEventListener('click', () => resolveIncident(false));
    }
  }
  document.getElementById('btn-submit-inc')?.addEventListener('click', () => {
    const sev = document.getElementById('inc-sev').value;
    const title = document.getElementById('inc-custom').value.trim() || document.getElementById('inc-preset').value;
    declareIncident(sev, title);
  });
  setInterval(() => {
    if (activeIncident) {
      const el = document.getElementById('inc-timer');
      if (el) el.textContent = Math.floor((Date.now() - activeIncident.startedAt) / 1000) + 's';
    }
  }, 1000);

  // ── Simulation Triggers ───────────────────────────────────────────────────────
  function triggerGitPush() {
    versionNum[2]++;
    const ver = 'v' + versionNum.join('.');
    const revEl = document.getElementById('rev-tag');
    if (revEl) revEl.textContent = ver;
    setSyncBadge('SYNCING', 'var(--cyan)');
    addPromAnnotation('rollout ' + ver, '#00d9ff');
    pushLoki('info', 'argocd', 'webhook commit=' + ver + ' sync=starting');
    workloads[0].state = 'syncing'; workloads[1].state = 'syncing';
    setV2Log('<span style="color:var(--amber)">[git push]</span> ' + ver + ' → ArgoCD webhook');
    for (let k = 0; k < 5; k++) packetsV2.push({ from: 0, to: 1, t: k * 0.14, speed: 0.024, kind: 'git' });
    setTimeout(() => {
      workloads[0].state = 'healthy';
      [3, 4, 5].forEach((idx, j) => setTimeout(() => {
        workloads[idx].state = 'syncing';
        packetsV2.push({ from: 1, to: idx, t: 0, speed: 0.022, kind: 'sync' });
        setTimeout(() => {
          workloads[idx].state = 'healthy';
          if (j === 2) {
            workloads[1].state = 'healthy';
            setSyncBadge('SYNCED', 'var(--green)');
            pushLoki('ok', 'argocd', 'rollout ' + ver + ' complete');
            setV2Log('<span style="color:var(--green)">[argocd]</span> rollout ' + ver + ' complete');
          }
        }, 850);
      }, j * 420));
    }, 600);
  }

  function triggerDrift() {
    const idx = [3, 4, 5][Math.floor(Math.random() * 3)];
    workloads[idx].state = 'drift'; selectedIdx = idx; updateTelemetryV2();
    setSyncBadge('OUT OF SYNC', 'var(--amber)');
    addPromAnnotation('drift!', '#ffb020');
    pushLoki('warn', 'argocd', 'OutOfSync on ' + workloads[idx].id + ' → self-heal');
    setV2Log('<span style="color:var(--amber)">[drift]</span> manual edit on ' + workloads[idx].name + ' → ArgoCD self-healing');
    setTimeout(() => { workloads[idx].state = 'syncing'; updateTelemetryV2(); }, 1300);
    setTimeout(() => { workloads[idx].state = 'healthy'; updateTelemetryV2(); setSyncBadge('SYNCED', 'var(--green)'); pushLoki('ok', 'argocd', 'drift resolved on ' + workloads[idx].id); }, 2700);
  }

  function triggerChaos() {
    const pool = [3, 5, 7, 8, 9, 10, 13, 14].filter(i => workloads[i].state === 'healthy');
    if (!pool.length) return;
    const idx = pool[Math.floor(Math.random() * pool.length)];
    workloads[idx].state = 'crash'; selectedIdx = idx; updateTelemetryV2();
    setSyncBadge('DEGRADED', 'var(--crimson)');
    addPromAnnotation('chaos kill', '#ff2e55');
    pushLoki('err', idx >= 13 ? 'mimir' : 'kubelet', workloads[idx].id + ' killed → healing');
    setTimeout(() => { if (workloads[idx].state === 'crash') { workloads[idx].state = 'spawning'; updateTelemetryV2(); } }, 1400);
    setTimeout(() => {
      if (activeIncident && activeIncident.affected.includes(idx)) return;
      workloads[idx].state = 'healthy'; updateTelemetryV2();
      setSyncBadge('SYNCED', 'var(--green)');
      pushLoki('ok', 'karpenter', workloads[idx].id + ' Ready 1/1');
    }, 3100);
  }

  function triggerSpike() {
    spikeEndV2 = performance.now() + 4800;
    addPromAnnotation('tpser 4.8k', '#3ddc84');
    pushLoki('info', 'tpser', '4800 TPS load spike → Mimir remote_write burst');
    setV2Log('<span style="color:var(--green)">[tpser]</span> 4,800 TPS load surging across EKS &amp; Mimir');
  }

  function resetV2() {
    workloads.forEach(w => w.state = 'healthy');
    spikeEndV2 = 0; selectedIdx = -1; setCameraPreset('all');
    if (activeIncident) resolveIncident(true);
    setSyncBadge('SYNCED', 'var(--green)');
    updateTelemetryV2();
  }

  document.getElementById('act-push')?.addEventListener('click', triggerGitPush);
  document.getElementById('act-drift')?.addEventListener('click', triggerDrift);
  document.getElementById('act-chaos')?.addEventListener('click', triggerChaos);
  document.getElementById('act-az-fail')?.addEventListener('click', triggerAZFailure);
  document.getElementById('act-spike')?.addEventListener('click', triggerSpike);
  document.getElementById('act-reset')?.addEventListener('click', resetV2);

  // Expose sim hooks for ⌘K command palette
  window.__zexSim = { triggerAZFailure, triggerGitPush, triggerDrift, triggerChaos, triggerSpike, setCameraPreset, setVpMode, resetV2 };

  // ── Isometric Renderer ────────────────────────────────────────────────────────
  function drawIsoBlock(x, y, rx, ry, h, topCol, leftCol, rightCol, strokeCol, glowCol) {
    ctxV2.save();
    if (glowCol) { ctxV2.shadowColor = glowCol; ctxV2.shadowBlur = 16; }
    ctxV2.beginPath(); ctxV2.moveTo(x, y - h - ry); ctxV2.lineTo(x + rx, y - h); ctxV2.lineTo(x, y - h + ry); ctxV2.lineTo(x - rx, y - h); ctxV2.closePath();
    ctxV2.fillStyle = topCol; ctxV2.fill(); ctxV2.strokeStyle = strokeCol; ctxV2.lineWidth = 1.25; ctxV2.stroke(); ctxV2.shadowBlur = 0;
    ctxV2.beginPath(); ctxV2.moveTo(x - rx, y - h); ctxV2.lineTo(x, y - h + ry); ctxV2.lineTo(x, y + ry); ctxV2.lineTo(x - rx, y); ctxV2.closePath();
    ctxV2.fillStyle = leftCol; ctxV2.fill(); ctxV2.strokeStyle = strokeCol; ctxV2.lineWidth = 1; ctxV2.stroke();
    ctxV2.beginPath(); ctxV2.moveTo(x + rx, y - h); ctxV2.lineTo(x, y - h + ry); ctxV2.lineTo(x, y + ry); ctxV2.lineTo(x + rx, y); ctxV2.closePath();
    ctxV2.fillStyle = rightCol; ctxV2.fill(); ctxV2.strokeStyle = strokeCol; ctxV2.lineWidth = 1; ctxV2.stroke();
    ctxV2.restore();
  }

  function drawIsoZonePlate(u1, v1, u2, v2, label, strokeCol, fillCol, anchor) {
    const p1 = isoProject(u1, v1, -3), p2 = isoProject(u2, v1, -3), p3 = isoProject(u2, v2, -3), p4 = isoProject(u1, v2, -3);
    ctxV2.beginPath(); ctxV2.moveTo(p1.x, p1.y); ctxV2.lineTo(p2.x, p2.y); ctxV2.lineTo(p3.x, p3.y); ctxV2.lineTo(p4.x, p4.y); ctxV2.closePath();
    ctxV2.fillStyle = fillCol; ctxV2.fill(); ctxV2.strokeStyle = strokeCol; ctxV2.setLineDash([4, 4]); ctxV2.lineWidth = 1.1; ctxV2.stroke(); ctxV2.setLineDash([]);
    const fs = Math.max(8.5, Math.round(9.5 * zoom)); ctxV2.font = '600 ' + fs + 'px "JetBrains Mono", monospace';
    const tw = ctxV2.measureText(label).width, padX = 7, boxH = fs + 8; let bx, by, ax, ay;
    if (anchor === 'top') { ax = p1.x; ay = p1.y; bx = p1.x - tw * 0.5 - padX; by = p1.y - boxH - 12 * zoom; }
    else if (anchor === 'left') { ax = p4.x; ay = p4.y; bx = p4.x - tw - padX * 2 - 14 * zoom; by = p4.y - boxH * 0.5; }
    else if (anchor === 'bottom') { ax = p3.x; ay = p3.y; bx = p3.x - tw * 0.5 - padX; by = p3.y + 12 * zoom; }
    else { ax = (p1.x + p2.x) * 0.5; ay = (p1.y + p2.y) * 0.5; bx = ax + 8 * zoom; by = ay - boxH - 14 * zoom; }
    ctxV2.beginPath(); ctxV2.moveTo(ax, ay);
    ctxV2.lineTo(bx + (anchor === 'left' ? tw + padX * 2 : anchor === 'top-right' ? 0 : tw * 0.5 + padX), by + (anchor === 'top' || anchor === 'top-right' ? boxH : anchor === 'bottom' ? 0 : boxH * 0.5));
    ctxV2.strokeStyle = strokeCol; ctxV2.lineWidth = 1; ctxV2.stroke();
    ctxV2.fillStyle = 'rgba(4,6,9,0.92)'; ctxV2.fillRect(bx, by, tw + padX * 2, boxH); ctxV2.strokeRect(bx, by, tw + padX * 2, boxH);
    ctxV2.fillStyle = 'rgba(232,236,241,0.84)'; ctxV2.textAlign = 'left'; ctxV2.fillText(label, bx + padX, by + boxH - 5);
  }

  function stateColor(n) { return n.state === 'crash' ? '#ff2e55' : (n.state === 'drift' || n.state === 'spawning') ? '#ffb020' : n.state === 'syncing' ? '#00d9ff' : n.color; }

  function drawV2(now) {
    const isSpike = now < spikeEndV2;
    panX = kernel.spring_step(panX, targetPanX, 0.18);
    panY = kernel.spring_step(panY, targetPanY, 0.18);
    zoom = kernel.spring_step(zoom, targetZoom, 0.16);

    if (Math.random() < (isSpike ? 0.65 : 0.28) && packetsV2.length < (isSpike ? 95 : 42)) {
      const [a, b, kind] = linksV2[Math.floor(Math.random() * linksV2.length)];
      if (workloads[a].state !== 'crash' && workloads[b].state !== 'crash') {
        packetsV2.push({ from: a, to: b, t: 0, speed: (isSpike ? 0.028 : 0.013) + Math.random() * 0.01, kind: isSpike && (kind === 'mtls' || kind === 'rwrite') && Math.random() > 0.45 ? 'spike' : kind });
      }
    }
    for (let i = packetsV2.length - 1; i >= 0; i--) { packetsV2[i].t += packetsV2[i].speed; if (packetsV2[i].t >= 1) packetsV2.splice(i, 1); }
    workloads.forEach((n, i) => { n.lift = kernel.spring_step(n.lift, (i === hoverIdx || i === selectedIdx) ? 10 : (n.state === 'syncing' ? 7 : 0), 0.15); });

    if (vpMode === 'iso') {
      ctxV2.clearRect(0, 0, w2, h2);
      ctxV2.strokeStyle = 'rgba(255,255,255,0.028)'; ctxV2.lineWidth = 1;
      for (let g = -1; g <= 8; g++) {
        const a = isoProject(g, -0.8, -5), b = isoProject(g, 5.2, -5); ctxV2.beginPath(); ctxV2.moveTo(a.x, a.y); ctxV2.lineTo(b.x, b.y); ctxV2.stroke();
        const c = isoProject(-1, g * 0.72, -5), d = isoProject(8.2, g * 0.72, -5); ctxV2.beginPath(); ctxV2.moveTo(c.x, c.y); ctxV2.lineTo(d.x, d.y); ctxV2.stroke();
      }
      drawIsoZonePlate(-0.25, -0.15, 3.15, 1.05, 'CONTROL PLANE // GITOPS', 'rgba(255,176,32,0.34)', 'rgba(255,176,32,0.025)', 'top');
      drawIsoZonePlate(-0.25, 1.45, 3.25, 3.45, 'CONSENSYS // MULTI-AZ EKS', 'rgba(0,217,255,0.34)', 'rgba(0,217,255,0.028)', 'left');
      drawIsoZonePlate(-0.45, 3.70, 3.55, 4.95, 'OSS WORKLOADS // GO', 'rgba(61,220,132,0.34)', 'rgba(61,220,132,0.025)', 'bottom');
      drawIsoZonePlate(3.95, 0.45, 7.65, 3.95, 'OBSERVABILITY // MULTI-AZ GLTM', 'rgba(255,159,28,0.40)', 'rgba(255,159,28,0.03)', 'top-right');

      const focusIdx = selectedIdx >= 0 ? selectedIdx : hoverIdx, hasFocus = focusIdx >= 0, linkedNodes = new Set();
      if (hasFocus) { linkedNodes.add(focusIdx); linksV2.forEach(([a, b]) => { if (a === focusIdx) linkedNodes.add(b); if (b === focusIdx) linkedNodes.add(a); }); }

      linksV2.forEach(([a, b, kind]) => {
        const na = workloads[a], nb = workloads[b], pa = isoProject(na.u, na.v, 10 + na.lift), pb = isoProject(nb.u, nb.v, 10 + nb.lift);
        const down = na.state === 'crash' || nb.state === 'crash', isHi = hasFocus && (a === focusIdx || b === focusIdx);
        const mx = (pa.x + pb.x) * 0.5, my = (pa.y + pb.y) * 0.5 - ((a === 6 && (b === 11 || b === 12)) ? 34 : 20) * zoom;
        const brightCol = kind === 'rwrite' ? '#ff9f1c' : (kind === 'logs' || kind === 'ring') ? '#a78bfa' : kind === 'git' ? '#ffb020' : kind === 'oss' ? '#3ddc84' : '#00d9ff';
        ctxV2.save(); ctxV2.beginPath(); ctxV2.moveTo(pa.x, pa.y); ctxV2.quadraticCurveTo(mx, my, pb.x, pb.y);
        if (isHi) { ctxV2.strokeStyle = down ? '#ff2e55' : brightCol; ctxV2.lineWidth = 2.4; ctxV2.shadowColor = down ? '#ff2e55' : brightCol; ctxV2.shadowBlur = 12; if (down) ctxV2.setLineDash([5, 4]); }
        else { ctxV2.strokeStyle = down ? ('rgba(255,46,85,' + (hasFocus ? 0.18 : 0.36) + ')') : kind === 'rwrite' ? ('rgba(255,159,28,' + (hasFocus ? 0.11 : 0.34) + ')') : (kind === 'logs' || kind === 'ring') ? ('rgba(167,139,250,' + (hasFocus ? 0.11 : 0.38) + ')') : ('rgba(0,217,255,' + (hasFocus ? 0.08 : 0.22) + ')'); ctxV2.lineWidth = 1.1; if (down || kind === 'ring') ctxV2.setLineDash([4, 4]); }
        ctxV2.stroke();
        if (isHi && !down) {
          ctxV2.beginPath(); ctxV2.moveTo(pa.x, pa.y); ctxV2.quadraticCurveTo(mx, my, pb.x, pb.y);
          ctxV2.strokeStyle = '#fff'; ctxV2.globalAlpha = 0.45; ctxV2.lineWidth = 1.2; ctxV2.setLineDash([6, 14]); ctxV2.lineDashOffset = -(now * 0.045); ctxV2.stroke(); ctxV2.setLineDash([]); ctxV2.globalAlpha = 1;
          const midX = kernel.bezier_quad(pa.x, mx, pb.x, 0.5), midY = kernel.bezier_quad(pa.y, my, pb.y, 0.5), ang = Math.atan2(pb.y - pa.y, pb.x - pa.x), sz = 5.5 * zoom;
          ctxV2.fillStyle = brightCol; ctxV2.beginPath(); ctxV2.moveTo(midX + Math.cos(ang) * sz, midY + Math.sin(ang) * sz); ctxV2.lineTo(midX + Math.cos(ang + 2.45) * sz, midY + Math.sin(ang + 2.45) * sz); ctxV2.lineTo(midX + Math.cos(ang - 2.45) * sz, midY + Math.sin(ang - 2.45) * sz); ctxV2.closePath(); ctxV2.fill();
        }
        ctxV2.restore();
        if (a === 6 && b === 11) { ctxV2.font = '600 ' + Math.max(8, Math.round(9 * zoom)) + 'px "JetBrains Mono", monospace'; ctxV2.fillStyle = (!hasFocus || isHi) ? '#ff9f1c' : 'rgba(255,159,28,0.32)'; ctxV2.textAlign = 'center'; ctxV2.fillText('remote_write →', mx, my - 4); }
        if (a === 6 && b === 12) { ctxV2.font = '600 ' + Math.max(8, Math.round(9 * zoom)) + 'px "JetBrains Mono", monospace'; ctxV2.fillStyle = (!hasFocus || isHi) ? '#a78bfa' : 'rgba(167,139,250,0.32)'; ctxV2.textAlign = 'center'; ctxV2.fillText('otlp/logs →', mx, my + 12); }
      });

      workloads.map((_, i) => i).sort((a, b) => (workloads[a].u + workloads[a].v) - (workloads[b].u + workloads[b].v)).forEach(i => {
        const n = workloads[i], bob = Math.sin(now * 0.0028 + i) * 1.6, p = isoProject(n.u, n.v, n.lift + bob), col = stateColor(n);
        const isFocus = (i === selectedIdx || i === hoverIdx), isLinked = hasFocus && linkedNodes.has(i), isDim = hasFocus && !isLinked && n.state === 'healthy';
        const rx = (isFocus ? 28 : 24) * zoom, ry = rx * 0.5, bh = (n.state === 'spawning' ? 8 + (Math.sin(now * 0.015) * 0.5 + 0.5) * 14 : (n.layer === 'eks' || n.layer === 'ring' ? 22 : 16)) * zoom;
        ctxV2.save(); if (isDim) ctxV2.globalAlpha = 0.42;
        const sp = isoProject(n.u, n.v, -2); ctxV2.beginPath(); ctxV2.ellipse(sp.x, sp.y + 4 * zoom, rx * 0.85, ry * 0.85, 0, 0, Math.PI * 2); ctxV2.fillStyle = 'rgba(0,0,0,0.45)'; ctxV2.fill();
        if (isLinked && !isFocus) { ctxV2.beginPath(); ctxV2.ellipse(sp.x, sp.y + 2 * zoom, rx * 1.15, ry * 1.15, 0, 0, Math.PI * 2); ctxV2.strokeStyle = col + '66'; ctxV2.lineWidth = 1.2; ctxV2.stroke(); }
        drawIsoBlock(p.x, p.y, rx, ry, bh, isFocus ? '#162130' : isLinked ? '#111824' : '#0d121a', '#090d13', '#06080c', col, isFocus || n.state !== 'healthy' ? col : null);
        if (activeIncident && activeIncident.isAZOutage && activeIncident.affected.includes(i) && n.state === 'crash') {
          const rr = (32 + Math.sin(now * 0.008) * 6) * zoom; ctxV2.beginPath(); ctxV2.ellipse(p.x, p.y - bh * 0.3, rr, rr * 0.5, 0, 0, Math.PI * 2); ctxV2.strokeStyle = 'rgba(255,46,85,0.72)'; ctxV2.setLineDash([3, 3]); ctxV2.stroke(); ctxV2.setLineDash([]);
          ctxV2.font = '600 ' + Math.max(7.5, Math.round(8.5 * zoom)) + 'px "JetBrains Mono", monospace'; ctxV2.fillStyle = '#ff2e55'; ctxV2.textAlign = 'center'; ctxV2.fillText('AZ-1A DOWN', p.x, p.y - bh - ry - 7 * zoom);
        }
        ctxV2.beginPath(); ctxV2.arc(p.x, p.y - bh, 3 * zoom, 0, Math.PI * 2); ctxV2.fillStyle = col; ctxV2.fill();
        ctxV2.font = (isFocus || isLinked ? '600 ' : '500 ') + Math.max(8, Math.round(9.8 * zoom)) + 'px "JetBrains Mono", monospace'; ctxV2.textAlign = 'center'; ctxV2.fillStyle = isFocus ? '#fff' : isLinked ? '#e8ecf1' : 'rgba(232,236,241,0.75)';
        ctxV2.fillText(n.id, p.x, p.y + ry + 13 * zoom); ctxV2.restore();
      });

      packetsV2.forEach(pk => {
        const na = workloads[pk.from], nb = workloads[pk.to], pa = isoProject(na.u, na.v, 10 + na.lift), pb = isoProject(nb.u, nb.v, 10 + nb.lift);
        const mx = (pa.x + pb.x) * 0.5, my = (pa.y + pb.y) * 0.5 - ((pk.from === 6 && (pk.to === 11 || pk.to === 12)) ? 34 : 20) * zoom;
        const isHi = hasFocus && (pk.from === focusIdx || pk.to === focusIdx);
        const pcol = pk.kind === 'spike' || pk.kind === 'drift' ? '#ff2e55' : (pk.kind === 'rwrite' || pk.kind === 'git') ? '#ff9f1c' : (pk.kind === 'logs' || pk.kind === 'ring') ? '#a78bfa' : '#00d9ff';
        ctxV2.save(); if (hasFocus && !isHi) ctxV2.globalAlpha = 0.22;
        if (isHi) {
          for (let tr = 3; tr >= 1; tr--) {
            const tt = Math.max(0, pk.t - tr * 0.045);
            ctxV2.beginPath(); ctxV2.arc(kernel.bezier_quad(pa.x, mx, pb.x, tt), kernel.bezier_quad(pa.y, my, pb.y, tt), (2.8 - tr * 0.55) * zoom, 0, Math.PI * 2);
            ctxV2.fillStyle = pcol; ctxV2.globalAlpha = 0.55 - tr * 0.14; ctxV2.fill();
          }
          ctxV2.globalAlpha = 1;
        }
        ctxV2.beginPath(); ctxV2.arc(kernel.bezier_quad(pa.x, mx, pb.x, pk.t), kernel.bezier_quad(pa.y, my, pb.y, pk.t), (isHi ? 3.5 : 2.3) * zoom, 0, Math.PI * 2);
        ctxV2.fillStyle = isHi ? '#fff' : pcol; ctxV2.shadowColor = pcol; ctxV2.shadowBlur = isHi ? 16 : 10; ctxV2.fill(); ctxV2.restore();
      });
    } else if (vpMode === 'ascii' && Math.floor(now / 120) % 2 === 0) {
      const st = i => workloads[i].state === 'crash' ? 'ERR' : workloads[i].state === 'drift' ? 'DRF' : workloads[i].state === 'spawning' ? 'SPT' : workloads[i].state === 'syncing' ? 'SYN' : 'OK ';
      asciiV2.textContent =
        '+==============================================================================+\n' +
        '| ZEX.WASM // LIVE ASCII PROJECTION (CONSENSYS EKS + MULTI-AZ GLTM STACK)      |\n' +
        '+==============================================================================+\n\n' +
        '  [GITOPS] git(' + st(0).trim() + ') ──> argocd(' + st(1).trim() + ') ──> hsm/web3signer(' + st(2).trim() + ')\n' +
        '                             |\n' +
        '  [CONSENSYS EKS]            v                    [MULTI-AZ GLTM]\n' +
        '  core(' + st(3).trim() + ') <-> karp(' + st(4).trim() + ') <-> istio(' + st(5).trim() + ')   ┌─> mimir-dist(' + st(11).trim() + ') ─> ingester-az1(' + st(13).trim() + ') ─┐\n' +
        '                                |     remote_write│                                 ├─> querier(' + st(15).trim() + ') -> grafana(' + st(17).trim() + ')\n' +
        '                           otel-agent(' + st(6).trim() + ') ────────┤                       RF=3 ring │\n' +
        '                                      otlp/logs   └─> loki-dist (' + st(12).trim() + ') ─> ingester-az2(' + st(14).trim() + ') ─┴─> s3-blocks(' + st(16).trim() + ')\n\n' +
        '  [OSS GO] gombak(' + st(7).trim() + ') · tsbc(' + st(8).trim() + ') · kmon(' + st(9).trim() + ') · tpser(' + st(10).trim() + ')';
    }
    if (Math.floor(now / 260) % 2 === 0) {
      const ppsEl = document.getElementById('v2-pps');
      if (ppsEl) ppsEl.textContent = (isSpike ? 4812 : 242 + Math.floor(Math.sin(now * 0.002) * 22)) + ' pkt/s';
    }
  }

  // ── Prometheus / Grafana Time-Series Chart ────────────────────────────────────
  let wProm = 600, hProm = 186, activeMetric = 'rps', sampleIntervalMs = 200, lastSampleAt = 0, promHoverX = -1;
  const MAX_SAMPLES = 90;
  const series = {
    rps: Array.from({ length: MAX_SAMPLES }, (_, i) => 175 + Math.sin(i * 0.25) * 18 + Math.random() * 14),
    latency: Array.from({ length: MAX_SAMPLES }, (_, i) => 2.0 + Math.cos(i * 0.2) * 0.25 + Math.random() * 0.2),
    cpu: Array.from({ length: MAX_SAMPLES }, (_, i) => 36 + Math.sin(i * 0.18) * 4 + Math.random() * 2.5),
  };
  let promAnnotations = [];
  const metricMeta = {
    rps:     { title: 'Consensys RPC & P2P Throughput (req/s)', expr: 'sum(rate(consensys_rpc_requests_total{cluster="eks-prod"}[1m]))', color: '#00d9ff', unit: 'req/s' },
    latency: { title: 'Istio mTLS Mesh p99 Latency (ms)',       expr: 'histogram_quantile(0.99, sum(rate(istio_request_duration_ms_bucket[1m])) by (le))', color: '#ffb020', unit: 'ms' },
    cpu:     { title: 'Karpenter Spot NodePool CPU (%)',        expr: 'avg(1 - rate(node_cpu_seconds_total{mode="idle",capacity="spot"}[2m])) * 100', color: '#3ddc84', unit: '%' },
  };
  function addPromAnnotation(label, color) { promAnnotations.push({ idx: MAX_SAMPLES - 1, label, color }); }
  function selectMetric(m) {
    activeMetric = m;
    document.querySelectorAll('.pill[data-metric]').forEach(b => b.classList.toggle('active', b.dataset.metric === m));
    document.getElementById('prom-panel-title').textContent = metricMeta[m].title;
    document.getElementById('promql-expr').textContent = metricMeta[m].expr;
  }
  document.querySelectorAll('.pill[data-metric]').forEach(b => b.addEventListener('click', () => selectMetric(b.dataset.metric)));
  document.querySelectorAll('.obs-win').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.obs-win').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    sampleIntervalMs = b.dataset.win === '5m' ? 180 : b.dataset.win === '15m' ? 320 : 520;
  }));

  function resizeProm() {
    const r = canvasProm.parentElement.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    wProm = Math.max(260, r.width); hProm = Math.max(150, r.height);
    canvasProm.width = wProm * dpr; canvasProm.height = hProm * dpr; ctxProm.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resizeProm();
  canvasProm.addEventListener('mousemove', e => { promHoverX = e.clientX - canvasProm.getBoundingClientRect().left; });
  canvasProm.addEventListener('mouseleave', () => { promHoverX = -1; promTip.style.display = 'none'; });

  function sampleAndDrawProm(now) {
    const isSpike = now < spikeEndV2 ? 1 : 0;
    const crashed = workloads.filter(w => w.state === 'crash').length;
    const drifted = workloads.filter(w => w.state === 'drift').length;
    const spawning = workloads.filter(w => w.state === 'spawning').length;
    const syncing = workloads.filter(w => w.state === 'syncing').length;

    if (now - lastSampleAt >= sampleIntervalMs) {
      lastSampleAt = now;
      const baseRps = kernel.sample_rps(isSpike, crashed, Math.sin(now * 0.002), Math.random());
      const baseLat = kernel.sample_latency(isSpike, crashed, drifted, syncing, Math.random());
      const baseCpu = kernel.sample_cpu(isSpike, spawning, syncing, Math.sin(now * 0.0015), Math.random());
      series.rps.shift(); series.rps.push(baseRps);
      series.latency.shift(); series.latency.push(baseLat);
      series.cpu.shift(); series.cpu.push(baseCpu);
      promAnnotations.forEach(a => a.idx--);
      promAnnotations = promAnnotations.filter(a => a.idx >= 0);

      document.getElementById('obs-pods-ready').textContent = (workloads.length - crashed - spawning) + '/' + workloads.length + ' Pods Ready';
      const alertEl = document.getElementById('prom-alert-badge');
      if (activeIncident) { alertEl.className = activeIncident.status === 'MITIGATING' ? 'obs-alert-badge warn' : 'obs-alert-badge crit'; alertEl.textContent = activeIncident.isAZOutage ? 'ALERTS: 2 FIRING (AZ1AOutage)' : ('ALERTS: 1 FIRING (' + activeIncident.id + ')'); }
      else if (crashed > 0) { alertEl.className = 'obs-alert-badge crit'; alertEl.textContent = 'ALERTS: ' + crashed + ' FIRING'; }
      else if (drifted > 0) { alertEl.className = 'obs-alert-badge warn'; alertEl.textContent = 'ALERTS: 1 FIRING (OutOfSync)'; }
      else { alertEl.className = 'obs-alert-badge'; alertEl.textContent = 'ALERTS: 0 FIRING'; }

      const slo = kernel.slo_score(crashed, drifted);
      document.getElementById('gauge-slo-val').textContent = slo.toFixed(2) + '%';
      document.getElementById('gauge-slo-arc').setAttribute('stroke', crashed ? '#ff2e55' : '#3ddc84');
      document.getElementById('gauge-slo-arc').setAttribute('stroke-dashoffset', crashed ? '18' : '2');
      const cpuInt = Math.round(baseCpu), cpuCol = cpuInt > 75 ? '#ff2e55' : cpuInt > 58 ? '#ffb020' : '#00d9ff';
      document.getElementById('gauge-cpu-val').textContent = cpuInt + '%';
      document.getElementById('gauge-cpu-val').style.color = cpuCol;
      document.getElementById('gauge-cpu-arc').setAttribute('stroke', cpuCol);
      document.getElementById('gauge-cpu-arc').setAttribute('stroke-dashoffset', String(Math.round(126 * (1 - cpuInt / 100))));
      document.getElementById('bar-lat-val').textContent = baseLat.toFixed(1) + ' ms';
      document.getElementById('bar-lat-fill').style.width = Math.min(100, (baseLat / 12) * 100) + '%';
      const burn = kernel.burn_rate(crashed, drifted);
      document.getElementById('bar-burn-val').textContent = burn.toFixed(2) + 'x';
      document.getElementById('bar-burn-fill').style.width = Math.min(100, burn * 42) + '%';
    }

    const vals = series[activeMetric], meta = metricMeta[activeMetric], padL = 44, padR = 12, padT = 14, padB = 22, cw = wProm - padL - padR, ch = hProm - padT - padB;
    const yMax = Math.max(activeMetric === 'rps' ? 320 : activeMetric === 'latency' ? 8 : 100, Math.max(...vals) * 1.18);
    ctxProm.clearRect(0, 0, wProm, hProm); ctxProm.font = '500 9.5px "JetBrains Mono", monospace'; ctxProm.textAlign = 'right';
    for (let i = 0; i <= 3; i++) {
      const f = i / 3, y = padT + ch * f;
      ctxProm.beginPath(); ctxProm.moveTo(padL, y); ctxProm.lineTo(wProm - padR, y); ctxProm.strokeStyle = 'rgba(255,255,255,0.06)'; ctxProm.stroke();
      const lv = yMax * (1 - f);
      ctxProm.fillStyle = 'rgba(232,236,241,0.38)';
      ctxProm.fillText(lv >= 1000 ? (lv / 1000).toFixed(1) + 'k' : activeMetric === 'latency' ? lv.toFixed(1) : Math.round(lv), padL - 6, y + 3);
    }
    const grad = ctxProm.createLinearGradient(0, padT, 0, padT + ch); grad.addColorStop(0, meta.color + '44'); grad.addColorStop(1, meta.color + '02');
    ctxProm.beginPath();
    vals.forEach((v, i) => { const x = padL + (i / (MAX_SAMPLES - 1)) * cw, y = padT + ch * (1 - Math.min(1, v / yMax)); i === 0 ? ctxProm.moveTo(x, y) : ctxProm.lineTo(x, y); });
    ctxProm.strokeStyle = meta.color; ctxProm.lineWidth = 1.8; ctxProm.stroke();
    ctxProm.lineTo(padL + cw, padT + ch); ctxProm.lineTo(padL, padT + ch); ctxProm.closePath(); ctxProm.fillStyle = grad; ctxProm.fill();
    promAnnotations.forEach(a => {
      const x = padL + (a.idx / (MAX_SAMPLES - 1)) * cw;
      ctxProm.save(); ctxProm.beginPath(); ctxProm.setLineDash([3, 3]); ctxProm.moveTo(x, padT); ctxProm.lineTo(x, padT + ch); ctxProm.strokeStyle = a.color; ctxProm.stroke(); ctxProm.setLineDash([]);
      ctxProm.fillStyle = a.color; ctxProm.font = '600 9px "JetBrains Mono", monospace'; ctxProm.textAlign = 'center'; ctxProm.fillText('▼ ' + a.label, x, padT + ch + 13); ctxProm.restore();
    });
    if (promHoverX >= padL && promHoverX <= wProm - padR) {
      const idx = Math.max(0, Math.min(MAX_SAMPLES - 1, Math.round(((promHoverX - padL) / cw) * (MAX_SAMPLES - 1))));
      const x = padL + (idx / (MAX_SAMPLES - 1)) * cw, v = vals[idx], y = padT + ch * (1 - Math.min(1, v / yMax));
      ctxProm.beginPath(); ctxProm.moveTo(x, padT); ctxProm.lineTo(x, padT + ch); ctxProm.strokeStyle = 'rgba(255,255,255,0.28)'; ctxProm.stroke();
      ctxProm.beginPath(); ctxProm.arc(x, y, 3.5, 0, Math.PI * 2); ctxProm.fillStyle = meta.color; ctxProm.fill();
      promTip.style.display = 'block';
      promTip.innerHTML = '<span style="color:var(--text-dim)">-' + Math.round((MAX_SAMPLES - 1 - idx) * (sampleIntervalMs / 1000)) + 's</span> · <strong style="color:' + meta.color + '">' + (activeMetric === 'latency' ? v.toFixed(2) : Math.round(v)) + ' ' + meta.unit + '</strong>';
    }
  }

  renderIncidentUI();
  updateTelemetryV2();

  function frame(now) {
    drawV2(now);
    sampleAndDrawProm(now);
    requestAnimationFrame(frame);
  }
  window.addEventListener('resize', () => { resizeV2(); resizeProm(); });
  requestAnimationFrame(frame);
})();
