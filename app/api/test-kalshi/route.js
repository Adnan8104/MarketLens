import { NextResponse } from "next/server"

async function k(path) {
  const base = process.env.KALSHI_BASE_URL || "https://api.elections.kalshi.com/trade-api/v2"
  const r = await fetch(base + path, { cache: "no-store" })
  const text = await r.text()
  return { path, status: r.status, text: text.slice(0, 500) }
}

export async function GET() {
  const results = []
  // Try common listing endpoints (one of these usually exists)
  results.push(await k("/markets"))
  results.push(await k("/markets?limit=5"))
  results.push(await k("/markets?cursor=0&limit=5"))
  results.push(await k("/markets?status=open&limit=5"))
  results.push(await k("/markets?search=tennis&limit=5"))
  results.push(await k("/events?limit=5"))
  results.push(await k("/series?limit=5"))

  return NextResponse.json({ base: process.env.KALSHI_BASE_URL, results })
}
