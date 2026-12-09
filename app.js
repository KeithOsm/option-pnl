/*
 * Option P&L screen logic.
 *
 * Connects the page (index.html) to the calculations in core.js:
 *   - lets the user pick screenshots and reads them with Tesseract.js (text recognition
 *     that runs inside the browser, with nothing sent over the network);
 *   - fills an editable form with what was read;
 *   - recalculates the results every time any field changes;
 *   - registers the service worker (sw.js) so the app works offline.
 */
(function () {
  'use strict';
  var C = window.OptionCore;
  var $ = function (id) { return document.getElementById(id); };
  // State: the chosen screenshot files, the stock move unit ($ or %), the shared text-reader worker,
  // and the delta printed on the screenshots (used for the cross-check).
  var shots = [];
  var unit = '$';
  var workerPromise = null;
  var shotDelta;

  // ---------- helpers ----------
  // Reads a number from an input box. Returns undefined when the box is empty or not a number.
  function n(id) {
    var v = parseFloat(String($(id).value).replace(/,/g, ''));
    return isFinite(v) ? v : undefined;
  }
  // Writes a number into an input box (rounded to at most 5 decimals); leaves it blank if there is no value.
  function setv(id, v) { $(id).value = (v === undefined || v === null || !isFinite(v)) ? '' : String(Math.round(v * 100000) / 100000); }
  // Formats a dollar amount with a sign, for example +$12.30 or -$5. Small amounts show cents.
  function money(x, forceDec) {
    var a = Math.abs(x), dec = forceDec !== undefined ? forceDec : (a < 10 ? 2 : 0);
    var s = a.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    return (x < 0 ? '-$' : '+$') + s;
  }
  // Formats a number with a fixed number of decimals and thousands separators.
  function plain(x, dec) { return x.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }); }
  // Formats a percent with a sign and one decimal.
  function pct(x) { return (x < 0 ? '-' : '+') + Math.abs(x).toFixed(1) + '%'; }
  // Picks the color class for a profit (green) or loss (red). Values near zero get no color.
  function cls(x) { return x > 0.0049 ? 'pos' : (x < -0.0049 ? 'neg' : ''); }
  // Makes text safe to place inside HTML.
  function esc(s) { return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }

  // ---------- theme (white by default, dark on request) ----------
  function applyTheme(t) {
    if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    $('theme').textContent = t === 'dark' ? 'Light mode' : 'Dark mode';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0f1720' : '#ffffff');
  }
  function currentTheme() { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }

  // ---------- status chip and offline ----------
  // Updates the small label at the top right (for example 'Ready for offline use').
  function setStatus(text, kind) {
    var el = $('status'); el.textContent = text; el.className = 'chip' + (kind ? ' ' + kind : '');
  }
  // Registers the service worker. The label changes to 'Ready for offline use' once all files
  // (including the text reader) are saved on the device.
  function initOffline() {
    if (!('serviceWorker' in navigator)) { setStatus('Works online only', 'warn'); return; }
    setStatus('Saving for offline use');
    navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; })
      .then(function () { setStatus('Ready for offline use', 'ok'); })
      .catch(function () { setStatus(navigator.onLine ? 'Offline setup failed' : 'Open once online first', 'warn'); });
  }

  // ---------- OCR ----------
  // Creates the text-reading worker once and reuses it. All paths point at files shipped with the
  // app, so no internet connection is needed. The worker is created on first use because it is
  // a large download to load into memory.
  function getWorker() {
    if (!workerPromise) {
      workerPromise = Tesseract.createWorker('eng', 1, {
        workerPath: 'worker.min.js',
        corePath: '.',
        langPath: '.',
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

  // Shrinks very large photos (longest side over 2800 pixels) so the phone does not run out of memory. Normal screenshots pass through unchanged.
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

  // Reads each chosen screenshot in turn, parses the text, merges the results and fills the form.
  // If anything fails, a message explains it and the form can still be filled in by hand.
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

  // Puts the values read from the screenshots into the form, notes where the entry price came from, and recalculates.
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
  // Collects the current form values into one object (blank boxes become undefined).
  function formState() {
    return {
      type: $('type').value, S: n('S'), K: n('K'), T: n('days'), iv: n('iv'),
      mid: n('mid'), bid: n('bid'), ask: n('ask'), entry: n('entry'),
      contracts: Math.max(1, Math.round(n('qty') || 1))
    };
  }

  // Builds the volatility rule from the model boxes. Stickiness is turned from percent into a 0 to 1 weight.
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

  // Short description of the chosen volatility rule, shown under the results.
  function volText(vm) {
    var t;
    if (vm.model === 'move') t = 'IV moves ' + plain(vm.move, 2) + ' points for each +1% in the stock';
    else if (vm.model === 'smile') t = 'smile slope ' + plain(vm.slope, 2) + ', curvature ' + plain(vm.curv, 2) + ', stickiness ' + plain(vm.weight * 100, 0) + '%';
    else t = 'IV held flat';
    if (vm.drift) t += ', drifting ' + plain(vm.drift, 2) + ' points per day';
    return t;
  }

  // Recalculates and redraws everything: warnings, the two result cards, the break-even price and
  // the grid. Runs whenever any input changes. Does nothing (apart from a hint) until the
  // required values are present.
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
    // The stock move in dollars: either the amount typed, or the percent of the current price.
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

  // Label for the size of the move, for example '$1.00' or '2.5%'.
  function moveText(dS, x) { return unit === '%' ? plain(x, 2) + '%' : '$' + plain(dS, dS < 1 ? 3 : 2); }

  // Draws one result card (up or down scenario): stock price, profit or loss at mid, the same if sold at the bid, option value and IV used.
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

  // Draws the table of profit or loss at mid: seven stock prices (three steps either side of the
  // current price) against 'now', half of the chosen time, the chosen time, and expiry.
  // Cell colors scale with the size of the gain or loss.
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
  // Shows small previews of the chosen screenshots and enables or hides the buttons.
  function refreshThumbs() {
    var box = $('thumbs'); box.innerHTML = '';
    shots.forEach(function (f) {
      var img = document.createElement('img'); img.alt = 'screenshot';
      img.src = URL.createObjectURL(f); box.appendChild(img);
    });
    $('read').disabled = !shots.length; $('clear').hidden = !shots.length;
  }

  // Event wiring: picking and clearing screenshots, reading them, editing any field, switching the unit, and fitting the smile.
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

  // 'Fit smile' button: reads lines of 'strike IV%' from the box, adds the current option, fits a line or
  // curve (see fitSmile in core.js) and switches the model to the smile with the fitted values.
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

  $('theme').addEventListener('click', function () {
    var next = currentTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem('optpnl-theme', next); } catch (e) { /* storage may be blocked; the choice then lasts until reload */ }
  });
  applyTheme(currentTheme());

  initOffline();
  recompute();
  window.__app = { fillForm: fillForm, recompute: recompute };
})();
