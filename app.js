// Declassified demonstration. Everything runs in this browser on a seeded
// simulation of fictional markets: no server, no market data, no trading.
// Money is kept in whole cents (integers) throughout.
"use strict";

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- setup

const LEGS = ["Under 60°F", "60 to 69°F", "70°F or above"];
const SIZE = 25;          // contracts per leg per basket
const EDGE = 2;           // cents per contract the strategy demands
const TICKS = 480;        // one tick = 30 simulated seconds, 4 hours total
const TICK_SECONDS = 30;
const START_SECONDS = 14 * 3600;
const ANIM_MS = 7000;

// Shown in the code panel. [[...]] marks redacted text.
const CODE = `strategy "[[Springfield basket]]"

params {
    edge: Price = 0.02
    size: Int = 25
}

markets {
    // Exactly one of these outcomes will happen.
    legs = group("Springfield high temperature, Friday")
}

on book(m in legs) {
    let asks = legs.map(x => x.book.best_ask(Yes))
    let all_in = asks.sum()? + fees(asks, size)? / size
    if all_in < 1.00 - edge {
        // Every leg fills, or none of them do.
        group "basket" {
            for x in legs {
                buy x Yes size at x.book.best_ask(Yes)? ioc
            }
        }
    }
}

risk {
    [[max_position_per_market 500]]
    [[max_daily_loss 50.00]]
    [[kill_on_disconnect]]
}`;

function renderCode() {
  const kw = /\b(strategy|params|markets|on|let|if|group|for|in|buy|at|ioc|risk|Yes)\b/g;
  const html = CODE.split("\n").map((line) => {
    const parts = line.split(/(\[\[.*?\]\])/);
    return parts.map((p) => {
      if (p.startsWith("[[")) return `<span class="x" aria-label="redacted">${esc(p.slice(2, -2))}</span>`;
      const ci = p.indexOf("//");
      const body = ci >= 0 ? p.slice(0, ci) : p;
      const comment = ci >= 0 ? `<span class="c">${esc(p.slice(ci))}</span>` : "";
      return esc(body)
        .replace(/("[^"]*")/g, '<span class="s">$1</span>')
        .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="n">$1</span>')
        .replace(kw, '<span class="k">$1</span>') + comment;
    }).join("");
  }).join("\n");
  $("code").innerHTML = html;
}

// ---------------------------------------------------------------- utils

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Small seeded generator so a given day replays identically.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function money(cents, signed) {
  const sign = cents < 0 ? "-" : signed && cents > 0 ? "+" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100).toLocaleString("en-US")}.${String(abs % 100).padStart(2, "0")}`;
}

function px(cents) {
  return `$0.${String(cents).padStart(2, "0")}`;
}

function dollars(cents) {
  return `$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

function clock(tick) {
  const s = START_SECONDS + tick * TICK_SECONDS;
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

// Exchange-style trading fee: 7% of C x P x (1 - P), rounded up to the cent.
function feeCents(priceCents, contracts) {
  const num = 7 * contracts * priceCents * (100 - priceCents);
  return Math.floor((num + 9999) / 10000);
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------- simulation

function simulate(seed) {
  const r = rng(seed);
  const fair = [28, 41, 31];
  const ask = fair.map((p) => p + 1);
  const series = [];
  const events = [];
  let net = 0, fees = 0, filled = 0, missed = 0;

  for (let i = 0; i < TICKS; i++) {
    for (let k = 0; k < 3; k++) {
      const pull = fair[k] + 1 - ask[k];
      let step = r() < 0.3 ? (r() < 0.5 ? -1 : 1) : 0;
      if (pull > 0 && r() < 0.25) step += 1;
      if (pull < 0 && r() < 0.25) step -= 1;
      ask[k] = clamp(ask[k] + step, 3, 96);
    }
    // Now and then a large seller sweeps one leg.
    if (r() < 0.02) {
      const k = Math.floor(r() * 3);
      ask[k] = clamp(ask[k] - (5 + Math.floor(r() * 7)), 3, 96);
    }

    const sum = ask[0] + ask[1] + ask[2];
    const legFees = ask.map((p) => feeCents(p, SIZE));
    const feeTotal = legFees[0] + legFees[1] + legFees[2];
    const allIn = sum * SIZE + feeTotal;            // cents for SIZE baskets
    let mark = null;

    if (allIn < (100 - EDGE) * SIZE) {
      if (r() < 0.2) {
        // Someone else lifts a leg first: the IOC misses and the group rolls back.
        const k = Math.floor(r() * 3);
        events.push({ i, kind: "miss", leg: k, px: ask[k] });
        ask[k] = clamp(ask[k] + 4 + Math.floor(r() * 3), 3, 96);
        missed++;
        mark = "miss";
      } else {
        const profit = 100 * SIZE - allIn;
        events.push({ i, kind: "fill", asks: ask.slice(), allIn, profit, feeTotal });
        net += profit;
        fees += feeTotal;
        filled++;
        mark = "fill";
        // Our orders took the cheap liquidity; asks return toward fair.
        for (let k = 0; k < 3; k++) ask[k] = Math.max(ask[k], fair[k] + 1);
      }
    }
    series.push({ i, allIn, mark });
  }
  const winner = Math.floor(r() * 3);
  return { series, events, net, fees, filled, missed, winner };
}

// ---------------------------------------------------------------- chart

const W = 640, H = 300, PL = 46, PR = 10, PT = 10, PB = 24;
const LO = 86, HI = 118; // cents per contract shown on the axis

function xAt(i) { return PL + (i / (TICKS - 1)) * (W - PL - PR); }
function yAt(centsPer) { return PT + (1 - (clamp(centsPer, LO, HI) - LO) / (HI - LO)) * (H - PT - PB); }

function drawChart(res, upto) {
  const svg = $("chart");
  let out = "";
  for (const v of [90, 95, 100, 105, 110, 115]) {
    out += `<line class="grid-line" x1="${PL}" x2="${W - PR}" y1="${yAt(v)}" y2="${yAt(v)}"/>`;
    out += `<text class="axis" x="${PL - 8}" y="${yAt(v) + 3.5}" text-anchor="end">${dollars(v)}</text>`;
  }
  for (let h = 0; h <= 4; h++) {
    const i = Math.min(TICKS - 1, h * 120);
    out += `<text class="axis" x="${xAt(i)}" y="${H - 6}" text-anchor="${h === 0 ? "start" : h === 4 ? "end" : "middle"}">${clock(h * 120).slice(0, 5)}</text>`;
  }
  out += `<line class="pay" x1="${PL}" x2="${W - PR}" y1="${yAt(100)}" y2="${yAt(100)}"/>`;
  out += `<line class="trig" x1="${PL}" x2="${W - PR}" y1="${yAt(100 - EDGE)}" y2="${yAt(100 - EDGE)}"/>`;
  let d = "";
  let marks = "";
  for (let j = 0; j <= upto && j < res.series.length; j++) {
    const p = res.series[j];
    const y = yAt(p.allIn / SIZE);
    d += `${j ? "L" : "M"}${xAt(j).toFixed(1)},${y.toFixed(1)}`;
    if (p.mark === "fill") marks += `<circle class="fill" cx="${xAt(j)}" cy="${y}" r="4"/>`;
    if (p.mark === "miss") marks += `<circle class="miss" cx="${xAt(j)}" cy="${y}" r="4"/>`;
  }
  out += `<path class="series" d="${d}"/>${marks}`;
  svg.innerHTML = out;
}

// ---------------------------------------------------------------- log

function log(kind, time, text) {
  const li = document.createElement("li");
  li.innerHTML = `<span class="t">${time}</span><span class="msg ${kind}">${text}</span>`;
  const ol = $("log");
  ol.appendChild(li);
  ol.scrollTop = ol.scrollHeight;
}

function logEvent(e) {
  const t = clock(e.i);
  if (e.kind === "fill") {
    const legs = e.asks.map(px).join(" + ");
    const per = (e.allIn / SIZE / 100).toFixed(3);
    log("ok", t, `filled 3 x ${SIZE} at ${legs}, all in $${per}, locks ${money(e.profit, true)}`);
  } else {
    log("bad", t, `leg "${esc(LEGS[e.leg])}" moved before the fill at ${px(e.px)}. Basket rolled back, nothing traded.`);
  }
}

// ---------------------------------------------------------------- run

let day = 0;
let running = false;

function setStats(net, filled, missed, fees) {
  const n = $("s-net");
  n.textContent = money(net, true);
  n.className = `value${net > 0 ? " pos" : ""}`;
  $("s-fill").textContent = String(filled);
  $("s-miss").textContent = String(missed);
  $("s-fees").textContent = money(fees, false);
}

function finish(res) {
  const t = clock(TICKS - 1);
  if (res.filled === 0) {
    log("sys", t, "replay complete. No basket met the edge today: no trades, no fees.");
  } else {
    log("sys", t, "replay complete. Holding baskets until settlement.");
  }
  if (res.filled > 0) log("sys", "Fri 23:59", `settled: "${esc(LEGS[res.winner])}". Each basket pays ${money(100 * SIZE, false)}, whichever outcome wins.`);
  if (res.filled > 0) log("ok", "Fri 23:59", `net ${money(res.net, true)} after ${money(res.fees, false)} in fees.`);
  setStats(res.net, res.filled, res.missed, res.fees);
  $("simclock").textContent = "settled";
  $("again").disabled = false;
  running = false;
}

function start() {
  if (running) return;
  running = true;
  $("again").disabled = true;
  const seed = 9100 + day * 7919;
  const res = simulate(seed);
  $("log").innerHTML = "";
  setStats(0, 0, 0, 0);
  log("sys", clock(0), `day ${day + 1}. Loading strategy... verified.`);
  log("sys", clock(0), `watching 3 fictional markets, ${SIZE} contracts per leg, edge ${px(EDGE)}.`);

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) {
    drawChart(res, TICKS - 1);
    res.events.forEach(logEvent);
    finish(res);
    return;
  }

  const t0 = performance.now();
  let shown = 0;
  let ev = 0;
  let net = 0, fees = 0, filled = 0, missed = 0;
  const frame = (now) => {
    const upto = Math.min(TICKS - 1, Math.floor(((now - t0) / ANIM_MS) * TICKS));
    if (upto !== shown || upto === 0) {
      drawChart(res, upto);
      $("simclock").textContent = clock(upto);
      while (ev < res.events.length && res.events[ev].i <= upto) {
        const e = res.events[ev++];
        logEvent(e);
        if (e.kind === "fill") { net += e.profit; fees += e.feeTotal; filled++; } else { missed++; }
        setStats(net, filled, missed, fees);
      }
      shown = upto;
    }
    if (upto < TICKS - 1) requestAnimationFrame(frame);
    else finish(res);
  };
  requestAnimationFrame(frame);
}

$("run").addEventListener("click", () => {
  $("demo").hidden = false;
  $("demo").scrollIntoView({ behavior: "smooth", block: "start" });
  start();
});

$("again").addEventListener("click", () => {
  day++;
  start();
});

// Tap to reveal on touch screens.
document.querySelectorAll(".redact").forEach((el) => {
  el.addEventListener("click", () => el.classList.toggle("open"));
});

function tickUtc() {
  $("utc").textContent = `UTC ${new Date().toISOString().slice(11, 19)}`;
}
tickUtc();
setInterval(tickUtc, 1000);

renderCode();
