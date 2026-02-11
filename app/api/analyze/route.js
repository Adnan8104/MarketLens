import { NextResponse } from "next/server"

function cleanBaseUrl(x) {
  const s = (x || "").trim()
  if (!s) return ""
  return s.endsWith("/") ? s.slice(0, -1) : s
}

function isLikelyTicker(s) {
  const x = (s || "").trim().toUpperCase()
  if (!x) return false
  return /^[A-Z0-9-]{4,}$/.test(x)
}

function normalizeForMatch(s) {
  return (s || "")
    .toUpperCase()
    .replaceAll("-", "")
    .replaceAll("_", "")
    .replaceAll(" ", "")
}

function extractFromInput(input) {
  const raw = (input || "").trim()
  if (!raw) return { raw: "", slug: "", candidates: [] }

  try {
    const u = new URL(raw)
    const parts = u.pathname.split("/").filter(Boolean)

    const candidates = []
    for (const part of [...parts].reverse()) {
      if (part && part !== "markets" && part !== "events") {
        candidates.push(part)
      }
    }

    const marketsIdx = parts.indexOf("markets")
    if (marketsIdx !== -1 && parts[marketsIdx + 1]) {
      const eventSlug = parts[marketsIdx + 1]
      if (!candidates.includes(eventSlug)) {
        candidates.push(eventSlug)
      }
    }

    return { raw, slug: parts[parts.length - 1] || "", candidates }
  } catch {}

  if (raw.includes("/")) {
    const parts = raw.split("/").filter(Boolean)
    const candidates = [...parts].reverse().filter(p => p && p !== "markets" && p !== "events")
    return { raw, slug: parts[parts.length - 1] || "", candidates }
  }

  return { raw, slug: raw, candidates: [raw] }
}

async function safeReadText(res) {
  try {
    return await res.text()
  } catch {
    return ""
  }
}

async function kalshiGet(path) {
  const base = cleanBaseUrl(process.env.KALSHI_BASE_URL)
  if (!base) {
    return { ok: false, status: 500, data: null, text: "Missing KALSHI_BASE_URL in .env.local" }
  }

  const url = `${base}${path.startsWith("/") ? "" : "/"}${path}`
  const headers = {}

  const key = (process.env.KALSHI_API_KEY || "").trim()
  if (key) headers["Authorization"] = `Bearer ${key}`

  let res
  try {
    res = await fetch(url, { cache: "no-store", headers })
  } catch (e) {
    return { ok: false, status: 500, data: null, text: `Fetch failed for ${url}: ${String(e?.message || e)}` }
  }

  const contentType = res.headers.get("content-type") || ""
  const txt = await safeReadText(res)

  if (!res.ok) {
    return { ok: false, status: res.status, data: null, text: txt || `${res.status} ${res.statusText}` }
  }

  if (contentType.includes("application/json")) {
    try {
      return { ok: true, status: res.status, data: JSON.parse(txt), text: txt }
    } catch {
      return { ok: false, status: 500, data: null, text: "Failed to parse JSON from Kalshi" }
    }
  }

  return { ok: true, status: res.status, data: txt, text: txt }
}

async function fetchMarketByTicker(ticker) {
  const t = (ticker || "").trim()
  if (!t) return null
  const r = await kalshiGet(`/markets/${encodeURIComponent(t)}`)
  if (!r.ok) {
    return { __error: true, ticker: t, status: r.status, text: r.text?.slice(0, 200) }
  }
  const obj = r.data
  return obj?.market || obj
}

async function fetchMarketsByEvent(eventTicker) {
  const t = (eventTicker || "").trim()
  if (!t) return []

  let r = await kalshiGet(`/markets?event_ticker=${encodeURIComponent(t)}&limit=50`)
  if (r.ok && r.data?.markets?.length) {
    return r.data.markets
  }

  r = await kalshiGet(`/markets?series_ticker=${encodeURIComponent(t)}&limit=50`)
  if (r.ok && r.data?.markets?.length) {
    return r.data.markets
  }

  return []
}

async function resolveTickerByScanning(query) {
  const q = (query || "").trim()
  if (!q) return null

  const qN = normalizeForMatch(q)
  let cursor = null
  const maxPages = 6
  const limit = 200
  const all = []

  for (let i = 0; i < maxPages; i++) {
    const path = cursor
      ? `/markets?limit=${limit}&cursor=${encodeURIComponent(cursor)}`
      : `/markets?limit=${limit}`

    const r = await kalshiGet(path)
    if (!r.ok) break

    const markets = r.data?.markets || []
    for (const m of markets) all.push(m)

    cursor = r.data?.cursor || null
    if (!cursor) break
  }

  if (!all.length) return null

  let best = null
  let bestScore = -1

  for (const m of all) {
    const ticker = normalizeForMatch(m.ticker || "")
    const title = normalizeForMatch(m.title || "")
    const subtitle = normalizeForMatch(m.subtitle || "")
    const series = normalizeForMatch(m.series_ticker || "")
    const event = normalizeForMatch(m.event_ticker || "")

    let score = 0

    if (ticker === qN) score += 100
    else if (ticker.includes(qN)) score += 20

    if (event === qN) score += 50
    else if (event.includes(qN)) score += 15

    if (series === qN) score += 40
    else if (series.includes(qN)) score += 12

    if (title.includes(qN)) score += 10
    if (subtitle.includes(qN)) score += 8

    if (typeof m.volume === "number") score += Math.min(5, Math.log10(m.volume + 1))
    if (m.status === "active") score += 3

    if (score > bestScore) {
      bestScore = score
      best = m
    }
  }

  if (!best || bestScore < 5) return null
  return best.ticker || null
}

async function resolveTicker(input) {
  const { raw, candidates } = extractFromInput(input)
  const debugInfo = { raw, candidates, attempts: [] }

  if (isLikelyTicker(raw)) {
    const direct = raw.toUpperCase()
    const m = await fetchMarketByTicker(direct)
    debugInfo.attempts.push({ type: "raw", ticker: direct, found: !!m })
    if (m) return direct
  }

  for (const c of candidates) {
    const cand = (c || "").trim()
    if (!cand) continue

    const asTicker = cand.toUpperCase()
    if (isLikelyTicker(asTicker)) {
      const m = await fetchMarketByTicker(asTicker)
      debugInfo.attempts.push({ type: "candidate", ticker: asTicker, found: !!m, response: m?.__error ? m : null })
      if (m && !m.__error) return asTicker
    }
  }

  for (const c of candidates) {
    const cand = (c || "").trim()
    if (!cand) continue

    const markets = await fetchMarketsByEvent(cand.toUpperCase())
    if (markets.length) {
      const active = markets.filter(m => m.status === "active")
      const pool = active.length ? active : markets

      pool.sort((a, b) => {
        const volA = typeof a.volume === "number" ? a.volume : 0
        const volB = typeof b.volume === "number" ? b.volume : 0
        return volB - volA
      })

      if (pool[0]?.ticker) return pool[0].ticker
    }
  }

  for (const c of candidates) {
    const cand = (c || "").trim()
    if (!cand) continue
    const found = await resolveTickerByScanning(cand)
    if (found) return found
  }

  const fallback = await resolveTickerByScanning(raw)
  if (fallback) return fallback

  return { __debug: debugInfo }
}

async function fetchOrderbook(ticker) {
  const r = await kalshiGet(`/markets/${encodeURIComponent(ticker)}/orderbook`)
  if (!r.ok) return null
  const ob = r.data?.orderbook || r.data
  return ob
}

function parseOrderbook(ob) {
  if (!ob) return { yesBids: [], noBids: [], bestYes: null, bestNo: null, spread: null }

  const yesBidsRaw = ob.yes || ob.yes_bids || []
  const noBidsRaw = ob.no || ob.no_bids || []

  const yesBids = yesBidsRaw.map(item => {
    if (Array.isArray(item)) return { price: item[0], size: item[1] }
    return { price: item.price || item.p, size: item.size || item.s || item.quantity }
  }).filter(x => typeof x.price === "number")

  const noBids = noBidsRaw.map(item => {
    if (Array.isArray(item)) return { price: item[0], size: item[1] }
    return { price: item.price || item.p, size: item.size || item.s || item.quantity }
  }).filter(x => typeof x.price === "number")

  const bestYes = yesBids.length ? Math.max(...yesBids.map(x => x.price)) : null
  const bestNo = noBids.length ? Math.max(...noBids.map(x => x.price)) : null

  const spread = bestYes !== null && bestNo !== null
    ? (100 - bestNo) - bestYes
    : null

  return { yesBids, noBids, bestYes, bestNo, spread }
}

async function fetchCandles(ticker, seriesTicker) {
  const end = Math.floor(Date.now() / 1000)
  const start = end - 60 * 60 * 24 * 30

  if (seriesTicker) {
    const path = `/series/${encodeURIComponent(seriesTicker)}/markets/${encodeURIComponent(ticker)}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=1440`
    const r = await kalshiGet(path)
    if (r.ok && r.data?.candlesticks?.length) {
      return r.data.candlesticks
    }
  }

  let r = await kalshiGet(
    `/markets/${encodeURIComponent(ticker)}/candlesticks?start_ts=${start}&end_ts=${end}&period_interval=1440`
  )
  if (r.ok) {
    const candles = r.data?.candlesticks || r.data || []
    if (candles.length) return candles
  }

  r = await kalshiGet(
    `/markets/${encodeURIComponent(ticker)}/candles?start_ts=${start}&end_ts=${end}&period_interval=1440`
  )
  if (r.ok) {
    return r.data?.candles || r.data || []
  }

  return []
}

function parseCandles(candles) {
  if (!candles || !Array.isArray(candles)) return []

  return candles.map(c => {
    const ts = c.end_period_ts || c.end_ts || c.ts || 0

    let closePrice = null

    if (typeof c.close === "number") {
      closePrice = c.close
    } else if (c.price?.close !== undefined) {
      closePrice = c.price.close
    } else if (c.yes_bid?.close !== undefined) {
      closePrice = c.yes_bid.close
    }

    if (closePrice !== null && closePrice <= 1) {
      closePrice = closePrice * 100
    }

    const volume = c.volume ?? c.volume_fp ?? 0

    return {
      end_ts: ts,
      ts: ts,
      close: closePrice,
      volume: typeof volume === "string" ? parseFloat(volume) : volume,
      open: c.open ?? c.price?.open ?? null,
      high: c.high ?? c.price?.max ?? null,
      low: c.low ?? c.price?.min ?? null,
    }
  }).filter(c => c.ts > 0)
}

function pctChange(a, b) {
  if (a === 0 || a === null || b === null) return null
  return (b - a) / a
}

function stdev(xs) {
  if (!xs.length) return 0
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length
  const v = xs.reduce((s, x) => s + (x - mean) * (x - mean), 0) / xs.length
  return Math.sqrt(v)
}

function fmtPct(x) {
  if (x === null || x === undefined) return "N/A"
  return `${(x * 100).toFixed(1)}%`
}

function isMultiOutcome(market, relatedMarkets = []) {
  if (relatedMarkets.length > 1) return true
  if (market.market_type === "multiple_choice") return true
  if (market.cap_strike !== undefined) return false
  return false
}

function calculateConfidence(params) {
  const { hasOrderbook, hasCandles, candleCount, spread, volume, openInterest } = params

  let score = 0

  if (hasOrderbook) {
    score += 10
    if (spread !== null) {
      if (spread < 3) score += 10
      else if (spread < 5) score += 8
      else if (spread < 10) score += 6
      else if (spread < 20) score += 3
    }
  }

  if (hasCandles) {
    if (candleCount >= 25) score += 25
    else if (candleCount >= 20) score += 20
    else if (candleCount >= 14) score += 15
    else if (candleCount >= 7) score += 10
    else score += 5
  }

  if (volume !== null && volume > 0) {
    if (volume >= 50000) score += 25
    else if (volume >= 10000) score += 20
    else if (volume >= 5000) score += 16
    else if (volume >= 1000) score += 12
    else if (volume >= 500) score += 8
    else if (volume >= 100) score += 5
    else score += 2
  }

  if (openInterest !== null && openInterest > 0) {
    if (openInterest >= 5000) score += 20
    else if (openInterest >= 1000) score += 16
    else if (openInterest >= 500) score += 12
    else if (openInterest >= 100) score += 8
    else if (openInterest >= 10) score += 4
    else score += 2
  }

  if (hasOrderbook && hasCandles && candleCount >= 7) score += 10

  return Math.min(100, Math.max(0, score))
}

function narrativeFromSignals(params) {
  const {
    title, bestYes, bestNo, impliedMid, spread, prices, vol,
    volume, openInterest, isMulti, marketStatus, confidence,
  } = params

  const last = prices.length ? prices[prices.length - 1] : null
  const first = prices.length ? prices[0] : null
  const trend = first !== null && last !== null ? pctChange(first, last) : null

  const keySignals = []

  if (impliedMid !== null) {
    keySignals.push(`Implied probability: ${impliedMid.toFixed(1)}%`)
  } else if (last !== null) {
    keySignals.push(`Last traded price: ${last.toFixed(1)}%`)
  }

  if (trend !== null) {
    const direction = trend >= 0 ? "up" : "down"
    keySignals.push(`30-day trend: ${direction} ${fmtPct(Math.abs(trend))}`)
  }

  if (vol > 0.001) {
    keySignals.push(`Daily volatility: ${(vol * 100).toFixed(2)}%`)
  }

  if (spread !== null) {
    const spreadQuality = spread < 5 ? "tight" : spread < 15 ? "moderate" : "wide"
    keySignals.push(`Bid-ask spread: ${spread.toFixed(1)} pts (${spreadQuality})`)
  }

  if (bestYes !== null && bestNo !== null) {
    const impliedAsk = 100 - bestNo
    keySignals.push(`Best YES bid: ${bestYes}\u00a2, implied ask: ${impliedAsk}\u00a2`)
  }

  if (volume !== null && volume > 0) {
    keySignals.push(`Volume: ${volume.toLocaleString()} contracts`)
  }
  if (openInterest !== null && openInterest > 0) {
    keySignals.push(`Open interest: ${openInterest.toLocaleString()}`)
  }

  if (marketStatus && marketStatus !== "active") {
    keySignals.push(`Market status: ${marketStatus}`)
  }

  const headline = `${title || "Market"} \u2014 Context Dashboard`

  let whatMarketSays
  if (isMulti) {
    whatMarketSays = `This is a multi-outcome market. The displayed data represents one outcome. `
    if (impliedMid !== null) {
      whatMarketSays += `Current implied probability for this outcome is ${impliedMid.toFixed(1)}%.`
    } else if (last !== null) {
      whatMarketSays += `Last price for this outcome was ${last.toFixed(1)}%.`
    }
  } else if (impliedMid !== null) {
    const trendDesc = trend === null ? "flat" : trend >= 0 ? "bullish" : "bearish"
    whatMarketSays = `Market-implied probability is ${impliedMid.toFixed(1)}%. Recent 30-day movement shows a ${trendDesc} drift.`
  } else if (last !== null) {
    whatMarketSays = `Last traded at ${last.toFixed(1)}%. Orderbook data unavailable for precise probability estimate.`
  } else {
    whatMarketSays = `Limited data available for this market. Liquidity may be thin or market may be inactive.`
  }

  const bullTriggers = []
  const bearTriggers = []

  if (spread !== null) {
    bullTriggers.push("Spread tightens while price holds (improving liquidity)")
    bearTriggers.push("Spread widens significantly (deteriorating liquidity)")
  }

  if (volume !== null) {
    bullTriggers.push("Volume increases on price upticks (conviction buying)")
    bearTriggers.push("Sharp price drop on elevated volume (capitulation)")
  }

  if (vol > 0) {
    bullTriggers.push("Volatility contracts while trend continues up")
    bearTriggers.push("Volatility spikes without price follow-through")
  }

  if (!bullTriggers.length) {
    bullTriggers.push("Increased trading activity and narrower spreads")
  }
  if (!bearTriggers.length) {
    bearTriggers.push("Decreased liquidity and wider spreads")
  }

  return {
    headline,
    what_market_says: whatMarketSays,
    confidence_score: confidence,
    key_signals: keySignals.slice(0, 8),
    bull_triggers: bullTriggers,
    bear_triggers: bearTriggers,
    watch_next: [
      "Large volume + price move in same direction (breakout)",
      "Orderbook depth changes near current price",
      trend !== null
        ? trend >= 0
          ? "Whether uptrend continues (higher highs) or reverses"
          : "Whether downtrend continues (lower lows) or bounces"
        : "Price direction establishment",
    ],
    disclaimers: [
      "Analysis based on market microstructure signals, not a prediction or financial advice.",
    ],
  }
}

async function generateResearchAnalysis(market, signals, relatedMarkets) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim()
  if (!apiKey) return null

  let multiOutcomeContext = ""
  if (relatedMarkets && relatedMarkets.length > 1) {
    const outcomes = relatedMarkets
      .sort((a, b) => (b.yes_price || 0) - (a.yes_price || 0))
      .slice(0, 10)
      .map(m => `- ${m.title || m.subtitle}: ${m.yes_price || 'N/A'}%`)
      .join("\n")
    multiOutcomeContext = `\n\nOther outcomes in this market:\n${outcomes}`
  }

  const prompt = `You are an expert prediction market analyst. Use Google Search to research the latest information about this market and provide a data-driven analysis.

MARKET: ${market.title || market.ticker}
${market.subtitle ? `SUBTITLE: ${market.subtitle}` : ""}
${market.rules_primary ? `RULES: ${market.rules_primary.slice(0, 500)}` : ""}

CURRENT DATA:
- Current probability: ${signals.impliedMid !== null ? signals.impliedMid.toFixed(1) + "%" : "N/A"}
- Trading volume: ${signals.volume ? signals.volume.toLocaleString() + " contracts" : "N/A"}
- Open interest: ${signals.openInterest ? signals.openInterest.toLocaleString() : "N/A"}
- Bid-ask spread: ${signals.spread !== null ? signals.spread.toFixed(1) + " cents" : "N/A"}
${multiOutcomeContext}

SEARCH for the latest news, statistics, and data about this topic. Then provide a comprehensive analysis.

You MUST respond with ONLY valid JSON (no markdown, no code blocks, no extra text) in exactly this format:
{
  "summary": "2-3 sentences explaining WHY the probability is at this level. Reference specific CURRENT facts, recent news, or data you found from searching.",
  "key_factors": [
    "First major factor with specific current data (names, dates, numbers from your search)",
    "Second major factor with real statistics or recent events",
    "Third major factor if relevant"
  ],
  "bull_case": {
    "title": "Specific scenario title",
    "description": "2-3 sentences with specific details on what would push YES higher. Reference real upcoming events or data.",
    "probability_if_true": "e.g., 40-50%"
  },
  "bear_case": {
    "title": "Specific scenario title",
    "description": "2-3 sentences with specific details on what would push NO higher. Reference real risks or events.",
    "probability_if_true": "e.g., 5-10%"
  },
  "charts_suggested": [
    {
      "title": "A chart title relevant to THIS specific market",
      "type": "bar",
      "description": "What this data represents",
      "data_points": [
        {"label": "Category 1", "value": 50},
        {"label": "Category 2", "value": 65},
        {"label": "Category 3", "value": 72}
      ]
    },
    {
      "title": "Second chart with different relevant data",
      "type": "line",
      "description": "What trend this shows",
      "data_points": [
        {"label": "Period 1", "value": 30},
        {"label": "Period 2", "value": 45},
        {"label": "Period 3", "value": 25}
      ]
    }
  ],
  "watch_list": [
    "Specific upcoming event or date that could move this market",
    "Another concrete thing to watch with a date if possible"
  ]
}

CRITICAL RULES:
- SEARCH the web and use REAL current data - do not make up statistics
- Charts must contain REAL numbers from your research (standings, polls, stats, forecasts)
- If sports: include current records, standings, recent results
- If politics: include recent polling, approval ratings, relevant legislation
- If weather: include forecast data
- Every point must be SPECIFIC to this market with real names, numbers, dates
- Respond with ONLY the JSON object, nothing else`

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 1.0, maxOutputTokens: 4000 }
      }),
    })

    if (response.ok) {
      const data = await response.json()

      const parts = data.candidates?.[0]?.content?.parts || []
      const allText = parts.filter(p => p.text).map(p => p.text).join("").trim()

      const groundingMeta = data.candidates?.[0]?.groundingMetadata
      const sources = []
      const seen = new Set()

      if (groundingMeta?.groundingChunks) {
        for (const chunk of groundingMeta.groundingChunks) {
          const web = chunk.web
          if (web?.uri && !seen.has(web.uri)) {
            seen.add(web.uri)
            sources.push({ title: web.title || new URL(web.uri).hostname, url: web.uri })
          }
        }
      }

      if (groundingMeta?.groundingSupports) {
        for (const support of groundingMeta.groundingSupports) {
          if (support.segment?.uri && !seen.has(support.segment.uri)) {
            seen.add(support.segment.uri)
            sources.push({
              title: support.segment.text?.slice(0, 80) || new URL(support.segment.uri).hostname,
              url: support.segment.uri,
            })
          }
        }
      }

      const searchQueries = groundingMeta?.webSearchQueries || []
      const searchQuery = groundingMeta?.searchEntryPoint?.renderedContent || null

      if (allText) {
        const attachSources = (analysis) => {
          analysis.sources = sources.length > 0 ? sources : []
          analysis.searchQueries = searchQueries
          analysis.searchQuery = searchQuery
          return analysis
        }

        const repairJson = (str) => {
          str = str.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim()
          const firstBrace = str.indexOf('{')
          if (firstBrace === -1) return str
          let depth = 0, lastBrace = -1
          for (let i = firstBrace; i < str.length; i++) {
            if (str[i] === '{') depth++
            else if (str[i] === '}') { depth--; if (depth === 0) { lastBrace = i; break } }
          }
          if (lastBrace === -1) lastBrace = str.lastIndexOf('}')
          if (lastBrace === -1) return str
          str = str.slice(firstBrace, lastBrace + 1)

          const lines = str.split('\n')
          const fixed = lines.map(line => {
            let out = ''
            for (let i = 0; i < line.length; i++) {
              const code = line.charCodeAt(i)
              if (code < 32 && code !== 10) {
                if (code === 9) out += '\\t'
                else if (code === 13) out += ''
                else out += ' '
              } else {
                out += line[i]
              }
            }
            return out
          })
          str = fixed.join('\n')
          str = str.replace(/,\s*([\]}])/g, '$1')
          return str
        }

        const tryParse = (raw) => {
          let cleaned = raw.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim()
          const firstB = cleaned.indexOf('{'), lastB = cleaned.lastIndexOf('}')
          if (firstB !== -1 && lastB > firstB) cleaned = cleaned.slice(firstB, lastB + 1)
          try { return JSON.parse(cleaned) } catch {}

          const repaired = repairJson(raw)
          try { return JSON.parse(repaired) } catch {}

          let collapsed = repaired.replace(/"([^"]*)"/gs, (match) => {
            return match.replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')
          })
          try { return JSON.parse(collapsed) } catch {}

          collapsed = repaired.replace(
            /:\s*"((?:[^"\\]|\\.)*)"/gs,
            (match, val) => {
              const fixed = val
                .replace(/\\/g, '\\\\')
                .replace(/"/g, '\\"')
                .replace(/\n/g, '\\n')
                .replace(/\r/g, '\\r')
                .replace(/\t/g, '\\t')
              return ': "' + fixed
                .replace(/\\\\\\\\/g, '\\\\')
                .replace(/\\\\"/g, '\\"')
                .replace(/\\\\n/g, '\\n')
                .replace(/\\\\r/g, '\\r')
                .replace(/\\\\t/g, '\\t')
                + '"'
            }
          )
          try { return JSON.parse(collapsed) } catch {}

          return null
        }

        try {
          const analysis = tryParse(allText)
          if (analysis) return attachSources(analysis)
        } catch {}

        console.error("All JSON parse strategies failed, using regex extraction")
        console.error("Raw content (first 500):", allText.slice(0, 500))

        const extractString = (key) => {
          const re = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.|\\n)*?)"`, 's')
          const m = allText.match(re)
          return m ? m[1].replace(/\\n/g, ' ').replace(/\\"/g, '"').replace(/\*\*/g, '') : null
        }
        const extractArray = (key) => {
          const re = new RegExp(`"${key}"\\s*:\\s*\\[([\\s\\S]*?)\\]`)
          const m = allText.match(re)
          if (!m) return []
          const items = []
          const itemRe = /"((?:[^"\\]|\\.|[\n\r])*?)"/gs
          let im
          while ((im = itemRe.exec(m[1])) !== null) {
            items.push(im[1].replace(/\\n/g, ' ').replace(/\\"/g, '"').replace(/\*\*/g, ''))
          }
          return items
        }
        const extractObject = (key) => {
          const re = new RegExp(`"${key}"\\s*:\\s*\\{([\\s\\S]*?)\\}`)
          const m = allText.match(re)
          if (!m) return null
          const title = m[1].match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/)
          const desc = m[1].match(/"description"\s*:\s*"((?:[^"\\]|\\.)*)"/)
          const prob = m[1].match(/"probability_if_true"\s*:\s*"((?:[^"\\]|\\.)*)"/)
          if (!title && !desc) return null
          return {
            title: title?.[1]?.replace(/\*\*/g, '') || '',
            description: desc?.[1]?.replace(/\\n/g, ' ').replace(/\*\*/g, '') || '',
            probability_if_true: prob?.[1] || null
          }
        }
        const extractCharts = () => {
          const charts = []
          const re = /\{[^{}]*"title"\s*:\s*"([^"]*)"[^{}]*"type"\s*:\s*"([^"]*)"[^{}]*"description"\s*:\s*"([^"]*)"[^{}]*"data_points"\s*:\s*\[([\s\S]*?)\][^{}]*\}/g
          let cm
          while ((cm = re.exec(allText)) !== null) {
            const dataPoints = []
            const dpRe = /\{\s*"label"\s*:\s*"([^"]*)"\s*,\s*"value"\s*:\s*([0-9.]+)\s*\}/g
            let dp
            while ((dp = dpRe.exec(cm[4])) !== null) {
              dataPoints.push({ label: dp[1], value: parseFloat(dp[2]) })
            }
            if (dataPoints.length > 0) {
              charts.push({ title: cm[1], type: cm[2], description: cm[3], data_points: dataPoints })
            }
          }
          return charts
        }

        const regexAnalysis = {
          summary: extractString('summary') || 'AI analysis could not be fully parsed.',
          key_factors: extractArray('key_factors'),
          bull_case: extractObject('bull_case'),
          bear_case: extractObject('bear_case'),
          charts_suggested: extractCharts(),
          watch_list: extractArray('watch_list'),
        }
        return attachSources(regexAnalysis)
      }
    } else {
      const errText = await response.text()
      console.error("Gemini API error:", response.status, errText)
    }
  } catch (e) {
    console.error("Gemini request failed:", e.message)
  }

  return null
}

export async function POST(req) {
  let body
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const input = body?.input
  if (!input || !String(input).trim()) {
    return NextResponse.json(
      { error: "Missing input. Paste a Kalshi market URL or ticker." },
      { status: 400 }
    )
  }

  const tickerResult = await resolveTicker(input)
  const ticker = typeof tickerResult === "string" ? tickerResult : null
  if (!ticker) {
    return NextResponse.json(
      { error: "Could not resolve a market ticker from that input. Try pasting the full URL or exact ticker.", debug: tickerResult?.__debug },
      { status: 404 }
    )
  }

  const market = await fetchMarketByTicker(ticker)
  if (!market) {
    return NextResponse.json(
      { error: `Resolved ticker "${ticker}" but could not fetch market details.` },
      { status: 404 }
    )
  }

  let relatedMarkets = []
  if (market.event_ticker) {
    relatedMarkets = await fetchMarketsByEvent(market.event_ticker)
  }
  const isMulti = isMultiOutcome(market, relatedMarkets)

  const [rawOrderbook, rawCandles] = await Promise.all([
    fetchOrderbook(ticker),
    fetchCandles(ticker, market.series_ticker),
  ])

  const { yesBids, noBids, bestYes, bestNo, spread } = parseOrderbook(rawOrderbook)
  const candles = parseCandles(rawCandles)

  const prices = candles.map((c) => c?.close).filter((x) => typeof x === "number")

  const returns = []
  for (let i = 1; i < prices.length; i++) {
    const pc = pctChange(prices[i - 1], prices[i])
    if (pc !== null) returns.push(pc)
  }
  const vol = stdev(returns)

  let impliedMid = null
  if (bestYes !== null && bestNo !== null) {
    impliedMid = (bestYes + (100 - bestNo)) / 2
  }

  if (impliedMid === null) {
    const fallback =
      (typeof market.yes_price === "number" && market.yes_price) ||
      (typeof market.close_price === "number" && market.close_price) ||
      (typeof market.last_price === "number" && market.last_price) ||
      null
    if (fallback !== null) {
      impliedMid = fallback <= 1 ? fallback * 100 : fallback
    }
  }

  const trend = prices.length >= 2
    ? pctChange(prices[0], prices[prices.length - 1])
    : null

  const confidence = calculateConfidence({
    hasOrderbook: rawOrderbook !== null && (yesBids.length > 0 || noBids.length > 0),
    hasCandles: candles.length > 0,
    candleCount: candles.length,
    spread,
    volume: typeof market.volume === "number" ? market.volume : null,
    openInterest: typeof market.open_interest === "number" ? market.open_interest : null,
  })

  let narrative = narrativeFromSignals({
    title: market.title || market.subtitle || ticker,
    bestYes, bestNo, impliedMid, spread, prices, vol,
    volume: typeof market.volume === "number" ? market.volume : null,
    openInterest: typeof market.open_interest === "number" ? market.open_interest : null,
    isMulti, marketStatus: market.status, confidence,
  })

  const aiAnalysis = await generateResearchAnalysis(market, {
    impliedMid, trend, vol, spread,
    volume: typeof market.volume === "number" ? market.volume : null,
    openInterest: typeof market.open_interest === "number" ? market.open_interest : null,
  }, relatedMarkets)

  if (aiAnalysis) {
    narrative = {
      ...narrative,
      what_market_says: aiAnalysis.summary || narrative.what_market_says,
      key_signals: aiAnalysis.key_factors?.length ? aiAnalysis.key_factors : narrative.key_signals,
      bull_triggers: aiAnalysis.bull_case ? [
        `**${aiAnalysis.bull_case.title}**: ${aiAnalysis.bull_case.description}`,
        aiAnalysis.bull_case.probability_if_true ? `Target: ${aiAnalysis.bull_case.probability_if_true}` : null
      ].filter(Boolean) : narrative.bull_triggers,
      bear_triggers: aiAnalysis.bear_case ? [
        `**${aiAnalysis.bear_case.title}**: ${aiAnalysis.bear_case.description}`,
        aiAnalysis.bear_case.probability_if_true ? `Target: ${aiAnalysis.bear_case.probability_if_true}` : null
      ].filter(Boolean) : narrative.bear_triggers,
      watch_next: aiAnalysis.watch_list?.length ? aiAnalysis.watch_list : narrative.watch_next,
    }
  }

  let multiOutcomeInfo = null
  if (isMulti && relatedMarkets.length > 1) {
    multiOutcomeInfo = {
      isMultiOutcome: true,
      outcomeCount: relatedMarkets.length,
      outcomes: relatedMarkets
        .sort((a, b) => (b.yes_price ?? b.last_price ?? 0) - (a.yes_price ?? a.last_price ?? 0))
        .slice(0, 10).map(m => ({
        ticker: m.ticker,
        title: m.title || m.subtitle || m.ticker,
        yesPrice: m.yes_price ?? m.last_price ?? null,
        volume: m.volume,
      })),
    }
  }

  return NextResponse.json({
    ticker,
    market,
    candles,
    orderbook: rawOrderbook,
    narrative,
    multiOutcomeInfo,
    aiAnalysis,
    debug: {
      resolvedFrom: input,
      hasCandleData: candles.length > 0,
      hasOrderbookData: rawOrderbook !== null,
      pricePoints: prices.length,
      hasAiAnalysis: aiAnalysis !== null,
    },
  })
}
