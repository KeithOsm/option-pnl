(function () {
  'use strict';
  var C = window.OptionCore;
  var $ = function (id) { return document.getElementById(id); };
  var shots = [];
  var unit = '$';
  var workerPromise = null;
  var shotDelta;

  // ---------- helpers ----------
  function n(id) {
    var v = parseFloat(String($(id).value).replace(/,/g, ''));
    return isFinite(v) ? v : undefined;
  }
  function setv(id, v) { $(id).value = (v === undefined || v === null || !isFinite(v)) ? '' : String(Math.round(v * 100000) / 100000); }
  function money(x, forceDec) {
    var a = Math.abs(x), dec = forceDec !== undefined ? forceDec : (a < 10 ? 2 : 0);
    var s = a.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    return (x < 0 ? '-$' : '+$') + s;
  }
  function plain(x, dec) { return x.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }); }
  function pct(x) { return (x < 0 ? '-' : '+') + Math.abs(x).toFixed(1) + '%'; }
  function cls(x) { return x > 0.0049 ? 'pos' : (x < -0.0049 ? 'neg' : ''); }
  function esc(s) { return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }

  // ---------- status chip and offline ----------
  function setStatus(text, kind) {
    var el = $('status'); el.textContent = text; el.className = 'chip' + (kind ? ' ' + kind : '');
  }
  function initOffline() {
    if (!('serviceWorker' in navigator)) { setStatus('Works online only', 'warn'); return; }
    setStatus('Saving for offline use');
    navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; })
      .then(function () { setStatus('Ready for offline use', 'ok'); })
      .catch(function () { setStatus(navigator.onLine ? 'Offline setup failed' : 'Open once online first', 'warn'); });
  }

  // ---------- OCR ----------
  function getWorker() {
    if (!workerPromise) {
      workerPromise = Tesseract.createWorker('eng', 1, {
        workerPath: 'vendor/worker.min.js',
        corePath: 'vendor/core',
        langPath: 'vendor/lang',
        gzip: true,
        cacheMethod: 'none',
        workerBlobURL: false,
        logger: function (m) {
          if (m && m.status === 'recognizing text') { $('prog').value = m.progress; }
        }
      }).catch(function (e) { workerPromise = null; throw e; });
    }
    return workerPromise;
  }

  function prepImage(file) {
    return createImageBitmap(file).then(function (bmp) {
      var max = Math.max(bmp.width, bmp.height), limit = 2800;
      if (max <= limit) return file;
      var k = limit / max, c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return new Promise(function (res) { c.toBlob(function (b) { res(b || file); }, 'image/png'); });
    }).catch(function () { return file; });
  }

  function readShots() {
    if (!shots.length) return;
    $('read').disabled = true; $('prog').hidden = false; $('prog').value = 0;
    $('readmsg').textContent = 'Loading the text reader';
    var texts = [];
    getWorker().then(function (w) {
      var chain = Promise.resolve();
      shots.forEach(function (f, i) {
        chain = chain.then(function () {
          $('readmsg').textContent = 'Reading screenshot ' + (i + 1) + ' of ' + shots.length;
          $('prog').value = 0;
          return prepImage(f).then(function (img) { return w.recognize(img); }).then(function (r) { texts.push(r.data.text); });
        });
      });
      return chain;
    }).then(function () {
      $('raw').textContent = texts.map(function (t, i) { return '--- screenshot ' + (i + 1) + ' ---\n' + t; }).join('\n');
      var merged = C.mergeScreens(texts.map(C.parseScreen));
      fillForm(C.toForm(merged, new Date()));
      $('readmsg').textContent = 'Done. Please check the values in step 2.';
    }).catch(function (e) {
      $('readmsg').textContent = 'Could not read the screenshots (' + (e && e.message ? e.message : 'error') + '). You can still type the values in step 2.';
    }).then(function () { $('prog').hidden = true; $('read').disabled = !shots.length; });
  }

  function fillForm(f) {
    shotDelta = f.deltaAbs;
    $('type').value = f.type || 'call';
    $('ticker').value = f.ticker || '';
    setv('K', f.strike); setv('days', f.days); setv('S', f.underlying); setv('iv', f.iv);
    setv('bid', f.bid); setv('ask', f.ask); setv('mid', f.mid); setv('qty', f.contracts || 1);
    setv('entry', f.entry);
    $('expnote').textContent = f.expiry ? 'Expiry ' + f.expiry : '';
    var src = { ask: 'Set to the ask, which is what buying right now costs.', holdings: 'Set to your average price from the Holdings section.', mid: 'Ask was not visible, so this is the mid. Type your real price.' };
    $('entrynote').textContent = src[f.entrySource] || '';
    recompute();
  }

  // ---------- results ----------
  function formState() {
    return {
      type: $('type').value, S: n('S'), K: n('K'), T: n('days'), iv: n('iv'),
      mid: n('mid'), bid: n('bid'), ask: n('ask'), entry: n('entry'),
      contracts: Math.max(1, Math.round(n('qty') || 1))
    };
  }

  function volModel() {
    var m = $('vmodel').value;
    return {
      model: m,
      drift: n('dr') || 0,
      move: n('mv') || 0,
      slope: n('sl') || 0,
      curv: n('cu') || 0,
      weight: Math.min(Math.max((n('st') === undefined ? 100 : n('st')) / 100, 0), 1)
    };
  }

  function volText(vm) {
    var t;
    if (vm.model === 'move') t = 'IV moves ' + plain(vm.move, 2) + ' points for each +1% in the stock';
    else if (vm.model === 'smile') t = 'smile slope ' + plain(vm.slope, 2) + ', curvature ' + plain(vm.curv, 2) + ', stickiness ' + plain(vm.weight * 100, 0) + '%';
    else t = 'IV held flat';
    if (vm.drift) t += ', drifting ' + plain(vm.drift, 2) + ' points per day';
    return t;
  }

  function recompute() {
    var f = formState();
    var x = n('x'), y = n('y'), ivs = n('ivs') || 0, vm = volModel();
    $('gmove').hidden = vm.model !== 'move'; $('gsmile').hidden = vm.model !== 'smile';
    var w = C.check({ type: f.type, strike: f.K, underlying: f.S, iv: f.iv, days: f.T, mid: f.mid, entry: f.entry, bid: f.bid, ask: f.ask, deltaAbs: shotDelta });
    var anyInput = [f.S, f.K, f.T, f.iv, f.mid, f.entry].some(function (v) { return v !== undefined; });
    var ok = f.S > 0 && f.K > 0 && f.T >= 0 && f.iv > 0 && f.mid > 0 && f.entry > 0 && x !== undefined && y !== undefined && y >= 0;
    var warnHtml = '';
    if (anyInput && w.length) warnHtml = '<div class="warnbox"><ul>' + w.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>';
    $('warn').innerHTML = warnHtml;
    if (!ok) { $('resbody').innerHTML = '<p class="hint">Fill in the option details and the scenario to see the result.</p>'; return; }

    var o = { type: f.type, S: f.S, K: f.K, T: f.T, iv: f.iv, mid: f.mid, bid: (f.bid > 0 || f.bid === 0) ? f.bid : undefined, entry: f.entry, contracts: f.contracts };
    var dS = unit === '%' ? f.S * x / 100 : x;
    var up = C.pnl(o, f.S + dS, y, ivs, vm);
    var dn = C.pnl(o, Math.max(f.S - dS, 0.01), y, ivs, vm);
    var be = C.breakeven(o, y, ivs, vm);
    var tl = Math.max(f.T - y, 0);
    var qtxt = f.contracts + ' contract' + (f.contracts > 1 ? 's' : '');
    var h = '';
    h += '<p class="hint">Estimated result for ' + qtxt + ' after ' + plain(y, y % 1 ? 2 : 0) + ' day' + (y === 1 ? '' : 's') + ', with ' + plain(tl, tl % 1 ? 2 : 0) + ' day' + (tl === 1 ? '' : 's') + ' left to expiry.</p>';
    h += '<div class="two">' + card('Stock up ' + moveText(dS, x), up, f) + card('Stock down ' + moveText(dS, x), dn, f) + '</div>';
    if (be !== null) {
      var bp = (be / f.S - 1) * 100;
      h += '<p class="hint" style="margin-top:12px">Break-even stock price after ' + plain(y, y % 1 ? 2 : 0) + ' day' + (y === 1 ? '' : 's') + ' is about $' + plain(be, be < 10 ? 3 : 2) + ' (' + pct(bp) + ' from now), valued at mid.</p>';
    } else {
      h += '<p class="hint" style="margin-top:12px">No break-even price was found for that time frame.</p>';
    }
    h += '<p class="hint" style="margin-top:12px">Volatility rule used: ' + esc(volText(vm)) + '.</p>';
    h += grid(o, dS, y, ivs, f, vm);
    $('resbody').innerHTML = h;
  }

  function moveText(dS, x) { return unit === '%' ? plain(x, 2) + '%' : '$' + plain(dS, dS < 1 ? 3 : 2); }

  function card(title, r, f) {
    var s = '<div class="res"><div class="lab">' + esc(title) + '</div>';
    s += '<div class="lab">Stock at $' + plain(r.S, r.S < 10 ? 3 : 2) + '</div>';
    s += '<div class="big ' + cls(r.pnlMid) + '">' + money(r.pnlMid) + '</div>';
    s += '<div class="sub ' + cls(r.pnlMid) + '">' + pct(r.pctMid) + ' at mid</div>';
    s += '<div class="sub">Option worth $' + plain(r.mid, 4) + ' per share</div>';
    if (r.T1 > 0) s += '<div class="sub">IV used ' + plain(r.ivNew, 1) + '%</div>';
    if (r.pnlBid !== null) s += '<div class="sub">If sold at the bid ' + '<span class="' + cls(r.pnlBid) + '">' + money(r.pnlBid) + ' (' + pct(r.pctBid) + ')</span></div>';
    return s + '</div>';
  }

  function grid(o, dS, y, ivs, f, vm) {
    var cols = [0];
    if (y > 0) { if (y >= 2) cols.push(Math.round(y / 2 * 100) / 100); cols.push(y); }
    if (o.T > y && cols.indexOf(o.T) < 0) cols.push(o.T);
    var rows = [3, 2, 1, 0, -1, -2, -3], cells = [], maxAbs = 0, i, j;
    rows.forEach(function (k) {
      var S = f.S + k * dS; if (S <= 0) return;
      var row = { S: S, k: k, v: [] };
      cols.forEach(function (d) { var r = C.pnl(o, S, d, ivs, vm); row.v.push(r.pnlMid); maxAbs = Math.max(maxAbs, Math.abs(r.pnlMid)); });
      cells.push(row);
    });
    var t = '<h2 style="margin-top:18px">Profit or loss at mid</h2><div class="scroll"><table><thead><tr><th>Stock price</th>';
    cols.forEach(function (d) {
      var lab = d === 0 ? 'Now' : (d === o.T && d !== y ? 'Expiry' : plain(d, d % 1 ? 2 : 0) + 'd');
      t += '<th>' + lab + '</th>';
    });
    t += '</tr></thead><tbody>';
    cells.forEach(function (row) {
      t += '<tr><td>$' + plain(row.S, row.S < 10 ? 2 : 2) + (row.k === 0 ? ' (now)' : '') + '</td>';
      row.v.forEach(function (v) {
        var a = maxAbs > 0 ? Math.min(Math.abs(v) / maxAbs, 1) : 0;
        var bg = v >= 0 ? 'rgba(34,160,90,' + (0.08 + a * 0.4).toFixed(2) + ')' : 'rgba(214,64,64,' + (0.08 + a * 0.4).toFixed(2) + ')';
        t += '<td style="background:' + bg + '">' + money(v) + '</td>';
      });
      t += '</tr>';
    });
    return t + '</tbody></table></div>';
  }

  // ---------- events ----------
  function refreshThumbs() {
    var box = $('thumbs'); box.innerHTML = '';
    shots.forEach(function (f) {
      var img = document.createElement('img'); img.alt = 'screenshot';
      img.src = URL.createObjectURL(f); box.appendChild(img);
    });
    $('read').disabled = !shots.length; $('clear').hidden = !shots.length;
  }

  $('pick').addEventListener('click', function () { $('files').click(); });
  $('files').addEventListener('change', function (e) {
    Array.prototype.forEach.call(e.target.files, function (f) {
      var dup = shots.some(function (g) { return g.name === f.name && g.size === f.size; });
      if (!dup) shots.push(f);
    });
    if (shots.length > 4) shots = shots.slice(-4);
    e.target.value = '';
    refreshThumbs();
    $('readmsg').textContent = shots.length === 1 ? 'Add the second screenshot too, or read this one on its own.' : '';
  });
  $('clear').addEventListener('click', function () { shotDelta = undefined; shots = []; refreshThumbs(); $('readmsg').textContent = ''; });
  $('read').addEventListener('click', readShots);
  ['type', 'ticker', 'K', 'days', 'S', 'iv', 'bid', 'ask', 'mid', 'qty', 'entry', 'x', 'y', 'ivs', 'vmodel', 'dr', 'mv', 'sl', 'cu', 'st'].forEach(function (id) {
    $(id).addEventListener('input', recompute); $(id).addEventListener('change', recompute);
  });
  $('unit').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    unit = b.getAttribute('data-u');
    Array.prototype.forEach.call($('unit').children, function (c) { c.classList.toggle('on', c === b); });
    recompute();
  });

  $('fit').addEventListener('click', function () {
    var f = formState(), pts = [], lines = $('pts').value.split(/\n/);
    lines.forEach(function (ln) {
      var m = ln.replace(/,/g, ' ').match(/(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)/);
      if (m) pts.push({ K: parseFloat(m[1]), iv: parseFloat(m[2]) });
    });
    if (!(f.S > 0) || !(f.K > 0) || !(f.iv > 0)) { $('fitnote').textContent = 'Fill in the option details first.'; return; }
    pts.push({ K: f.K, iv: f.iv });
    var r = C.fitSmile(pts, f.S);
    if (!r) { $('fitnote').textContent = 'Could not fit. Add at least one other strike with a different strike price.'; return; }
    setv('sl', r.slope); setv('cu', r.curv); setv('st', 100);
    $('vmodel').value = 'smile';
    $('fitnote').textContent = 'Fitted from ' + r.n + ' strikes. At the money IV: ' + plain(r.atm, 1) + '%; slope ' + plain(r.slope, 2) + '; curvature ' + plain(r.curv, 2) + (r.quadratic ? '' : ' (two strikes, so a straight line)') + '. Average fit error: ' + plain(r.rmse, 2) + ' points.';
    recompute();
  });

  initOffline();
  recompute();
  window.__app = { fillForm: fillForm, recompute: recompute };
})();
