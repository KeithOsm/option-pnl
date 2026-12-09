/*
 * Option P&L core logic.
 *
 * This file has no screen code. It holds three things:
 *   1. Parsing: turning the text read from the screenshots into option details.
 *   2. Pricing: Black-Scholes prices used to estimate how an option changes in value.
 *   3. Scenarios: profit or loss for a stock move, a number of days and a volatility rule.
 *
 * It works in the browser (as window.OptionCore) and in Node.js (through module.exports),
 * so the same code can be tested outside the app.
 *
 * Units used throughout:
 *   - Option prices are per share. One contract covers 100 shares.
 *   - Time is measured in calendar days; a year is taken as 365 days.
 *   - Implied volatility (IV) is in percent in the forms (129 means 129%) and as a
 *     decimal inside the pricing formulas (1.29).
 */
(function (root) {
  'use strict';

  var MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var MINUS = /[\u2212\u2013\u2014]/g;

  // Turns text such as '1,399.50' into the number 1399.5.
  function num(s) { return parseFloat(String(s).replace(/,/g, '')); }
  // True for a price written with exactly two decimals, such as 0.85 (the format used for bid and ask).
  function isPrice(s) { return /^\d+\.\d{2}$/.test(s); }

  // ---------- Normal CDF (Hart / West double precision) ----------
  // Standard normal cumulative distribution: the chance that a standard normal variable is below x.
  // Uses Hart's algorithm as published by West (2005), accurate to around 15 digits, so no math library is needed.
  function cnd(x) {
    var xabs = Math.abs(x), c;
    if (xabs > 37) { c = 0; }
    else {
      var e = Math.exp(-xabs * xabs / 2);
      if (xabs < 7.07106781186547) {
        var b = 0.0352624965998911 * xabs + 0.700383064443688;
        b = b * xabs + 6.37396220353165;
        b = b * xabs + 33.912866078383;
        b = b * xabs + 112.079291497871;
        b = b * xabs + 221.213596169931;
        b = b * xabs + 220.206867912376;
        c = e * b;
        var d = 0.0883883476483184 * xabs + 1.75566716318264;
        d = d * xabs + 16.064177579207;
        d = d * xabs + 86.7807322029461;
        d = d * xabs + 296.564248779674;
        d = d * xabs + 637.333633378831;
        d = d * xabs + 793.826512519948;
        d = d * xabs + 440.413735824752;
        c = c / d;
      } else {
        var f = xabs + 0.65;
        f = xabs + 4 / f; f = xabs + 3 / f; f = xabs + 2 / f; f = xabs + 1 / f;
        c = e / f / 2.506628274631;
      }
    }
    return x > 0 ? 1 - c : c;
  }

  // ---------- Black-Scholes (r = 0, q = 0, days/365) ----------
  // Value if the option were exercised right now: stock minus strike for a call, strike minus stock
  // for a put, and never below zero.
  function intrinsic(type, S, K) {
    return type === 'put' ? Math.max(K - S, 0) : Math.max(S - K, 0);
  }

  // Black-Scholes price of a European option, per share.
  //   type    'call' or 'put'
  //   S, K    stock price and strike
  //   Tdays   days left until expiry
  //   sigma   implied volatility as a decimal (1.29 means 129%)
  // The interest rate and dividends are taken as zero. With no time left (or bad inputs) the
  // function returns the intrinsic value.
  function bsPrice(type, S, K, Tdays, sigma) {
    if (!(Tdays > 0) || !(sigma > 0) || !(S > 0)) return intrinsic(type, S, K);
    var T = Tdays / 365, sd = sigma * Math.sqrt(T);
    var d1 = (Math.log(S / K) + 0.5 * sigma * sigma * T) / sd, d2 = d1 - sd;
    return type === 'put' ? K * cnd(-d2) - S * cnd(-d1) : S * cnd(d1) - K * cnd(d2);
  }

  // Black-Scholes delta (price change per $1 stock move): positive for calls, negative for puts.
  function bsDelta(type, S, K, Tdays, sigma) {
    if (!(Tdays > 0) || !(sigma > 0)) {
      if (type === 'put') return S < K ? -1 : 0;
      return S > K ? 1 : 0;
    }
    var T = Tdays / 365, sd = sigma * Math.sqrt(T);
    var d1 = (Math.log(S / K) + 0.5 * sigma * sigma * T) / sd;
    return type === 'put' ? cnd(d1) - 1 : cnd(d1);
  }

  // ---------- Screenshot text parsing ----------
  // Reads a bid or ask line such as 'Bid 19 x $0.85' and returns { size, price }.
  // Text readers often turn the dollar sign into a 5 or an S ('19x50.85'), so every plausible
  // reading is tried and the one closest to ref (the current mid price) is kept.
  // Prices that are cut off or hidden (for example '$0.') give null instead of a guess.
  function pickQuote(text, label, ref) {
    var re = new RegExp(label + '\\s*([\\d,]+)\\s*[xX\\u00d7]\\s*(\\S+)', 'i');
    var m = text.match(re);
    if (!m) return null;
    var tok = m[2].replace(/[^\dA-Za-z$.]/g, '');
    var cands = [];
    if (/^\$/.test(tok)) cands.push(tok.slice(1));
    else if (/^[Ss]/.test(tok)) cands.push(tok.slice(1));
    else if (/^\d/.test(tok)) { cands.push(tok); cands.push(tok.slice(1)); }
    cands = cands.filter(isPrice).map(num);
    if (!cands.length) return null;
    if (cands.length === 1 || !(ref > 0)) return { size: num(m[1]), price: cands[cands.length - 1] };
    cands.sort(function (a, b) { return Math.abs(Math.log((a + 0.005) / ref)) - Math.abs(Math.log((b + 0.005) / ref)); });
    return { size: num(m[1]), price: cands[0] };
  }

  // Finds the number after a label such as 'Delta' or 'Vega' and returns its absolute value.
  // The sign is not kept here; it follows from whether the option is a call or a put.
  function greek(text, label) {
    var m = text.match(new RegExp(label + '\\s*-?\\s*(\\d*\\.\\d+)', 'i'));
    return m ? Math.abs(parseFloat(m[1])) : null;
  }

  // Reads the text of ONE screenshot and returns whatever it can find as an object.
  // Missing items are simply left out; nothing is guessed. The object also gets a count of how
  // many items were found (_n), which mergeScreens uses to decide which screenshot to trust.
  function parseScreen(raw) {
    var text = String(raw || '').replace(MINUS, '-');
    var o = {};
    // Title line, for example 'ABCD Dec 18 $40 Call': ticker, expiry month and day, strike, call or put.
    // Spaces are optional because text readers sometimes drop them ('ABCDDec18').
    var t = text.match(/(?:^|[^A-Za-z])([A-Za-z]{1,6})\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s*(\d{1,2})\s*[$S]?\s*(\d+(?:\.\d+)?)\s*(Call|Put)/i);
    if (t) {
      o.ticker = t[1].toUpperCase();
      o.expMonth = MONTHS.indexOf(t[2].toLowerCase());
      o.expDay = parseInt(t[3], 10);
      o.strike = parseFloat(t[4]);
      o.type = t[5].toLowerCase();
    }
    // Days-left tag next to the title, such as '9d'. The pattern needs a lowercase d on the same line as Call or Put, so tab labels like '1D' are not mistaken for it.
    var tg = text.match(/(?:[Cc]all|[Pp]ut)[ \t]*(\d{1,3})d\b/);
    if (tg) o.daysTag = parseInt(tg[1], 10);
    // Large headline price with four decimals (for example $0.9000); used as the precise mid price.
    var hl = text.match(/\$\s*(\d+\.\d{4})/);
    if (hl) o.midHeadline = parseFloat(hl[1]);
    // Mid price as printed in the details list (rounded to cents).
    var ml = text.match(/Mid\s*[$S]?\s*(\d+\.\d{2})/i);
    if (ml) o.midLabel = parseFloat(ml[1]);
    // Last traded price.
    var ll = text.match(/Last\s*[$S]?\s*(\d+\.\d{2})/i);
    if (ll) o.last = parseFloat(ll[1]);
    // Reference price used to settle ambiguous bid and ask readings.
    var ref = o.midHeadline || o.midLabel || o.last;
    var bid = pickQuote(text, 'Bid', ref), ask = pickQuote(text, 'Ask', ref);
    if (bid) { o.bid = bid.price; o.bidSize = bid.size; }
    if (ask) { o.ask = ask.price; o.askSize = ask.size; }
    // Underlying stock price. The label is often split across two lines ('Underlyi' and 'ng'), so only the start of the word is matched.
    var ul = text.match(/Underlyi\w*\s*[$S]?\s*(\d[\d,]*\.\d{2})/i);
    if (ul) o.underlying = num(ul[1]);
    // Implied volatility, written like '129.04%'.
    var iv = text.match(/Imp\.?\s*Vol\s*(\d+(?:\.\d+)?)\s*%/i);
    if (iv) o.iv = parseFloat(iv[1]);
    // Greeks. Only delta is used (as a cross-check); the others are read but not needed for the math.
    var d = greek(text, 'Delta'); if (d !== null) o.deltaAbs = d;
    var dm = text.match(/Delta\s*(-?)\s*\d*\.\d+/i); if (dm) o.deltaNeg = dm[1] === '-';
    var g = greek(text, 'Gamma'); if (g !== null) o.gamma = g;
    var th = greek(text, 'Theta'); if (th !== null) o.thetaAbs = th;
    var vg = greek(text, 'Vega'); if (vg !== null) o.vega = vg;
    // Optional Holdings section: number of contracts and the average price paid per contract.
    var h1 = text.match(/(\d+)\s*contracts?\s*\$\s*([\d,]+\.\d{2})/i);
    if (h1) o.holdContracts = parseInt(h1[1], 10);
    var h2 = text.match(/Average\s*price\s*\$?\s*([\d,]+\.\d{2})/i);
    if (h2) o.holdAvgPerContract = num(h2[1]);
    var n = 0; for (var k in o) { if (Object.prototype.hasOwnProperty.call(o, k)) n++; }
    o._n = n;
    return o;
  }

  // Combines the results from several screenshots into one object.
  // The screenshot with the most items found is trusted first; gaps are filled from the others.
  function mergeScreens(list) {
    var arr = list.slice().sort(function (a, b) { return b._n - a._n; });
    var out = {};
    arr.forEach(function (p) {
      for (var k in p) {
        if (Object.prototype.hasOwnProperty.call(p, k) && k !== '_n' && out[k] === undefined) out[k] = p[k];
      }
    });
    return out;
  }

  // Calendar days from today to the expiry date. The year is taken as this year, or next year
  // when the date is clearly in the past (for example a January expiry read in December).
  function daysUntil(month, day, now) {
    now = now || new Date();
    var y = now.getFullYear();
    var today = new Date(y, now.getMonth(), now.getDate());
    var exp = new Date(y, month, day);
    if (exp < today && (today - exp) > 30 * 86400000) exp = new Date(y + 1, month, day);
    return Math.round((exp - today) / 86400000);
  }

  // Turns a merged screenshot result into the values shown in the app's form.
  // The entry price defaults to the Holdings average price if one was read, otherwise to the ask
  // (what buying right now costs), otherwise to the mid.
  function toForm(p, now) {
    var f = {};
    f.type = p.type || (p.deltaNeg ? 'put' : 'call');
    f.ticker = p.ticker || '';
    f.strike = p.strike;
    if (p.expMonth !== undefined && p.expMonth >= 0) f.expiry = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][p.expMonth] + ' ' + p.expDay;
    f.days = p.daysTag !== undefined ? p.daysTag : (p.expMonth !== undefined && p.expMonth >= 0 ? daysUntil(p.expMonth, p.expDay, now) : undefined);
    f.underlying = p.underlying;
    f.bid = p.bid;
    f.ask = p.ask;
    var mid = p.midHeadline;
    if (mid === undefined && p.bid !== undefined && p.ask !== undefined) mid = (p.bid + p.ask) / 2;
    if (mid === undefined) mid = p.midLabel !== undefined ? p.midLabel : p.last;
    f.mid = mid === undefined ? mid : Math.round(mid * 100000) / 100000;
    f.iv = p.iv;
    f.deltaAbs = p.deltaAbs;
    f.contracts = p.holdContracts || 1;
    if (p.holdAvgPerContract) { f.entry = p.holdAvgPerContract / 100; f.entrySource = 'holdings'; }
    else if (p.ask !== undefined) { f.entry = p.ask; f.entrySource = 'ask'; }
    else if (mid !== undefined) { f.entry = mid; f.entrySource = 'mid'; }
    return f;
  }

  // ---------- Volatility rules ----------
  // vm = { model: 'flat' | 'move' | 'smile', move, slope, curv, weight, drift }
  //   move   IV points change for each +1 percent move in the stock
  //   slope  IV points change per +0.1 in k = ln(K / S)
  //   curv   IV points change per 0.01 in k squared
  //   weight 0 to 1, how much of the smile reaction to apply (0 is sticky strike, 1 is sticky delta)
  //   drift  IV points per day
  // Total change in implied volatility (in IV points) for a scenario, based on the chosen
  // volatility rule. A positive number means IV is higher than it is now.
  function volShift(o, Snew, ydays, vm) {
    if (!vm) return 0;
    var s = (vm.drift || 0) * ydays;
    if (vm.model === 'move') {
      s += (vm.move || 0) * ((Snew / o.S - 1) * 100);
    } else if (vm.model === 'smile') {
      var k0 = Math.log(o.K / o.S), k1 = Math.log(o.K / Snew);
      var w = vm.weight === undefined ? 1 : vm.weight;
      s += w * ((vm.slope || 0) * (k1 - k0) / 0.1 + (vm.curv || 0) * (k1 * k1 - k0 * k0) / 0.01);
    }
    return s;
  }

  // Least squares quadratic (or straight line with two points) of IV against k = ln(K / S).
  // points = [{ K, iv }] in IV percent, S = stock price. Returns slope per 0.1 and curvature per 0.01.
  //
  function fitSmile(points, S) {
    var pts = points.filter(function (p) { return p.K > 0 && p.iv > 0; });
    var n = pts.length;
    if (n < 2) return null;
    // Three or more points give a curve (slope and curvature); two points give a straight line.
    var deg = n >= 3 ? 2 : 1;
    var m = deg + 1, A = [], b = [], i, j, r;
    for (i = 0; i < m; i++) { A.push(new Array(m).fill(0)); b.push(0); }
    pts.forEach(function (p) {
      var k = Math.log(p.K / S), pow = [1, k, k * k];
      for (i = 0; i < m; i++) { b[i] += pow[i] * p.iv; for (j = 0; j < m; j++) A[i][j] += pow[i] * pow[j]; }
    });
    // Solve the normal equations of the least squares fit by Gaussian elimination with row swaps.
    for (i = 0; i < m; i++) {
      var piv = i;
      for (r = i + 1; r < m; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
      if (Math.abs(A[piv][i]) < 1e-12) return null;
      var t = A[i]; A[i] = A[piv]; A[piv] = t; var tb = b[i]; b[i] = b[piv]; b[piv] = tb;
      for (r = i + 1; r < m; r++) {
        var f = A[r][i] / A[i][i];
        for (j = i; j < m; j++) A[r][j] -= f * A[i][j];
        b[r] -= f * b[i];
      }
    }
    var x = new Array(m).fill(0);
    for (i = m - 1; i >= 0; i--) {
      var sum = b[i];
      for (j = i + 1; j < m; j++) sum -= A[i][j] * x[j];
      x[i] = sum / A[i][i];
    }
    var sse = 0;
    pts.forEach(function (p) { var k = Math.log(p.K / S), fit = x[0] + x[1] * k + (deg === 2 ? x[2] * k * k : 0); sse += (fit - p.iv) * (fit - p.iv); });
    return { atm: x[0], slope: x[1] * 0.1, curv: deg === 2 ? x[2] * 0.01 : 0, n: n, quadratic: deg === 2, rmse: Math.sqrt(sse / n) };
  }

  // ---------- Scenarios ----------
  // o = { type, S, K, T (days), iv (percent), mid, bid, entry, contracts }
  // Estimated option value (mid and bid) after the stock moves to Snew and ydays days pass.
  // Method: price the option with Black-Scholes today and again in the scenario, then add the
  // difference to the real mid price. This keeps the starting point equal to the real market
  // price even when the model price is slightly different.
  //   - At expiry (no time left) the value is exactly the intrinsic value.
  //   - The value is never allowed below intrinsic value.
  //   - The bid assumes the gap between mid and bid stays the same as it is now.
  function valueAt(o, Snew, ydays, ivShift, vm) {
    var sig0 = o.iv / 100;
    var total = (ivShift || 0) + volShift(o, Snew, ydays, vm);
    var sig1 = Math.max((o.iv + total) / 100, 0.01);
    var T1 = Math.max(o.T - ydays, 0);
    var intr = intrinsic(o.type, Snew, o.K);
    if (T1 === 0) return { mid: intr, bid: intr, T1: 0, ivNew: sig1 * 100 };
    var m0 = bsPrice(o.type, o.S, o.K, o.T, sig0);
    var m1 = bsPrice(o.type, Snew, o.K, T1, sig1);
    var mid1 = Math.max(o.mid + (m1 - m0), intr);
    var hs = (o.bid !== undefined && o.bid !== null && o.bid <= o.mid) ? (o.mid - o.bid) : null;
    var bid1 = hs === null ? null : Math.max(mid1 - hs, intr > 0 ? intr * 0.98 : 0);
    return { mid: mid1, bid: bid1, T1: T1, ivNew: sig1 * 100 };
  }

  // Profit or loss for one scenario, in dollars and percent, valued at mid and at the bid.
  // Dollars cover all contracts: (new value minus entry price) x 100 shares x contracts.
  function pnl(o, Snew, ydays, ivShift, vm) {
    var v = valueAt(o, Snew, ydays, ivShift, vm);
    var mult = 100 * (o.contracts || 1);
    return {
      S: Snew, T1: v.T1, mid: v.mid, bid: v.bid, ivNew: v.ivNew,
      pnlMid: (v.mid - o.entry) * mult,
      pctMid: (v.mid - o.entry) / o.entry * 100,
      pnlBid: v.bid === null ? null : (v.bid - o.entry) * mult,
      pctBid: v.bid === null ? null : (v.bid - o.entry) / o.entry * 100
    };
  }

  // Finds the stock price at which the option's value equals the entry price after ydays days,
  // by repeatedly halving a search range. Returns null if no such price exists.
  function breakeven(o, ydays, ivShift, vm) {
    var f = function (S) { return valueAt(o, S, ydays, ivShift, vm).mid - o.entry; };
    var lo = 0.0001, hi = o.S * 20, flo = f(lo), fhi = f(hi);
    if (flo * fhi > 0) return null;
    for (var i = 0; i < 80; i++) {
      var m = (lo + hi) / 2, fm = f(m);
      if ((fm > 0) === (flo > 0)) { lo = m; flo = fm; } else { hi = m; fhi = fm; }
    }
    return (lo + hi) / 2;
  }

  // Returns a list of plain-language warnings when values look wrong or inconsistent,
  // for example a bid above the ask, or a delta that does not match the other numbers.
  function check(f) {
    var w = [];
    ['strike', 'underlying', 'iv', 'days', 'mid', 'entry'].forEach(function (k) {
      if (!(f[k] > 0) && !(k === 'days' && f[k] === 0)) w.push('Missing value for ' + k + '; please fill it in.');
    });
    if (f.bid === undefined || f.ask === undefined) w.push('Bid or ask was not fully visible in the screenshots. Type them in if you want the sell at bid line and a realistic entry price.');
    if (f.bid !== undefined && f.ask !== undefined && f.bid > f.ask) w.push('Bid is above ask; one of them was probably misread.');
    if (f.mid > 0 && f.bid > 0 && f.ask > 0 && (f.mid < f.bid - 0.006 || f.mid > f.ask + 0.006)) w.push('Mid is outside the bid and ask range. Check those three values.');
    if (f.strike > 0 && f.underlying > 0 && (f.underlying / f.strike > 3 || f.underlying / f.strike < 0.33)) w.push('Stock price and strike are very far apart. One may be misread.');
    if (f.strike > 0 && f.underlying > 0 && f.iv > 0 && f.days > 0 && f.deltaAbs !== undefined) {
      // Compare the delta printed on the screenshot with the delta these numbers imply. A big gap usually means something was misread.
      var d = Math.abs(bsDelta(f.type, f.underlying, f.strike, f.days, f.iv / 100));
      if (Math.abs(d - f.deltaAbs) > 0.12) w.push('The delta on the screenshot (' + f.deltaAbs.toFixed(4) + ') does not match the numbers above (model gives ' + d.toFixed(4) + '). Check strike, stock price, IV and days. If you changed the numbers on purpose, you can ignore this.');
    }
    return w;
  }

  var api = {
    cnd: cnd, bsPrice: bsPrice, bsDelta: bsDelta, intrinsic: intrinsic,
    parseScreen: parseScreen, mergeScreens: mergeScreens, toForm: toForm, daysUntil: daysUntil,
    valueAt: valueAt, pnl: pnl, breakeven: breakeven, check: check, volShift: volShift, fitSmile: fitSmile
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OptionCore = api;
})(typeof self !== 'undefined' ? self : this);
