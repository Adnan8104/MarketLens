"use client"

import { useState } from "react"
import {
  LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid,
  BarChart, Bar, ResponsiveContainer, Cell,
} from "recharts"

function cleanMarkdown(text) {
  if (!text) return text
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/_(.+?)_/g, '$1')
}

function toSeries(candles) {
  return (candles || [])
    .map((c) => ({
      t: new Date(((c.end_ts || c.ts || 0) * 1000)).toLocaleDateString(),
      p: c.close,
      v: c.volume ?? 0,
    }))
    .filter((x) => typeof x.p === "number")
}

function ConfidenceBadge({ score }) {
  if (typeof score !== "number") return null
  const color = score >= 70 ? "#22c55e" : score >= 40 ? "#eab308" : "#ef4444"
  const label = score >= 70 ? "High" : score >= 40 ? "Medium" : "Low"
  return (
    <span style={{
      display: "inline-block",
      padding: "4px 10px",
      borderRadius: 8,
      background: color + "22",
      color: color,
      fontWeight: 600,
      fontSize: 13,
      marginLeft: 8,
    }}>
      {label} confidence ({score}/100)
    </span>
  )
}

function AIChart({ chart }) {
  if (!chart || !chart.data_points?.length) return null

  const COLORS = ["#22c55e", "#3b82f6", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899"]
  const data = chart.data_points.map((d, i) => ({
    name: d.label,
    value: typeof d.value === "number" ? d.value : parseFloat(d.value) || 0,
    fill: COLORS[i % COLORS.length]
  }))

  const chartStyle = {
    padding: 18,
    background: "rgba(255,255,255,0.06)",
    border: "1px solid rgba(255,255,255,0.1)",
    borderRadius: 16
  }

  const tooltipStyle = {
    background: "#1a3a2a",
    border: "1px solid rgba(255,255,255,0.2)",
    borderRadius: 8,
    color: "#fff"
  }

  if (chart.type === "bar" || chart.type === "comparison") {
    return (
      <div style={chartStyle}>
        <div style={{ fontWeight: 600, marginBottom: 8, fontSize: 14 }}>{chart.title}</div>
        <div style={{ fontSize: 12, opacity: 0.6, marginBottom: 12 }}>{chart.description}</div>
        <div style={{ width: "100%", height: 200 }}>
          <ResponsiveContainer>
            <BarChart data={data} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
              <XAxis type="number" stroke="rgba(255,255,255,0.3)" fontSize={11} />
              <YAxis dataKey="name" type="category" stroke="rgba(255,255,255,0.3)" fontSize={11} width={80} />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="value" radius={[0, 4, 4, 0]}>
                {data.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    )
  }

  return (
    <div style={chartStyle}>
      <div style={{ fontWeight: 600, marginBottom: 8, fontSize: 14 }}>{chart.title}</div>
      <div style={{ fontSize: 12, opacity: 0.6, marginBottom: 12 }}>{chart.description}</div>
      <div style={{ width: "100%", height: 200 }}>
        <ResponsiveContainer>
          <LineChart data={data}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
            <XAxis dataKey="name" stroke="rgba(255,255,255,0.3)" fontSize={11} />
            <YAxis stroke="rgba(255,255,255,0.3)" fontSize={11} />
            <Tooltip contentStyle={tooltipStyle} />
            <Line type="monotone" dataKey="value" stroke="#22c55e" strokeWidth={2} dot={{ fill: "#22c55e" }} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

function ScenarioCard({ scenario, type }) {
  if (!scenario) return null
  const isBull = type === "bull"
  const color = isBull ? "#22c55e" : "#ef4444"
  const bgColor = isBull ? "rgba(34,197,94,0.1)" : "rgba(239,68,68,0.1)"
  const borderColor = isBull ? "rgba(34,197,94,0.3)" : "rgba(239,68,68,0.3)"

  return (
    <div style={{
      padding: 16,
      background: bgColor,
      border: `1px solid ${borderColor}`,
      borderRadius: 12,
      flex: 1
    }}>
      <div style={{ fontWeight: 600, fontSize: 15, color, marginBottom: 8 }}>
        {isBull ? "\u{1F4C8}" : "\u{1F4C9}"} {scenario.title}
      </div>
      <div style={{ fontSize: 14, opacity: 0.85, lineHeight: 1.6 }}>
        {scenario.description}
      </div>
      {scenario.probability_if_true && (
        <div style={{ marginTop: 10, fontSize: 13, opacity: 0.7 }}>
          Target probability: {scenario.probability_if_true}
        </div>
      )}
    </div>
  )
}

export default function Home() {
  const [input, setInput] = useState("")
  const [data, setData] = useState(null)
  const [err, setErr] = useState(null)
  const [loading, setLoading] = useState(false)
  const [showAllOutcomes, setShowAllOutcomes] = useState(false)

  async function run() {
    setErr(null)
    setLoading(true)
    setData(null)
    setShowAllOutcomes(false)

    try {
      const r = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input }),
      })

      const text = await r.text()
      let j
      try {
        j = JSON.parse(text)
      } catch {
        throw new Error(text ? text.slice(0, 300) : `Empty response (status ${r.status})`)
      }

      if (!r.ok) throw new Error(j.error || `Request failed (status ${r.status})`)
      setData(j)
    } catch (e) {
      setErr(e.message)
    } finally {
      setLoading(false)
    }
  }

  const series = data ? toSeries(data.candles) : []
  const aiCharts = data?.aiAnalysis?.charts_suggested || []
  const hasAI = data?.aiAnalysis !== null && data?.aiAnalysis !== undefined

  return (
    <div style={{
      minHeight: "100vh",
      background: "linear-gradient(135deg, #0d1f0d 0%, #1a3a2a 50%, #0f2318 100%)",
      fontFamily: "system-ui",
      color: "#fff"
    }}>
      <div style={{ maxWidth: 800, margin: "0 auto", padding: "60px 20px" }}>
        <div style={{ textAlign: "center", marginBottom: 40 }}>
          <h1 style={{ fontSize: 42, fontWeight: 700, marginBottom: 12, letterSpacing: "-0.5px" }}>
            MarketLens
          </h1>
          <p style={{ fontSize: 16, opacity: 0.7, maxWidth: 480, margin: "0 auto", lineHeight: 1.5 }}>
            AI-powered prediction market analysis. Get research-backed insights on any Kalshi market.
          </p>
        </div>

        <div style={{ display: "flex", gap: 12, justifyContent: "center", marginBottom: 16 }}>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && run()}
            placeholder="Paste a market URL or ticker..."
            style={{
              width: "100%", maxWidth: 520, padding: "14px 18px", borderRadius: 12,
              border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.08)",
              color: "#fff", fontSize: 15, outline: "none",
            }}
          />
          <button
            onClick={run}
            disabled={loading}
            style={{
              padding: "14px 28px", borderRadius: 12, border: "none", background: "#fff",
              color: "#0d1f0d", fontSize: 15, fontWeight: 600,
              cursor: loading ? "wait" : "pointer", opacity: loading ? 0.7 : 1,
              transition: "opacity 0.2s"
            }}
          >
            {loading ? "Analyzing..." : "Go"}
          </button>
        </div>

        {loading && (
          <div style={{ textAlign: "center", marginTop: 32, opacity: 0.7 }}>
            <div style={{ fontSize: 14 }}>{"\uD83D\uDD0D"} Researching market and generating insights...</div>
          </div>
        )}

        {err && (
          <div style={{
            textAlign: "center", marginTop: 16, padding: "12px 16px",
            background: "rgba(239,68,68,0.15)", borderRadius: 8, color: "#fca5a5", fontSize: 14
          }}>
            {err}
          </div>
        )}

        {data && (
          <div style={{ marginTop: 32, display: "grid", gap: 16 }}>
            <div style={{
              padding: 24, background: "rgba(255,255,255,0.06)",
              border: "1px solid rgba(255,255,255,0.1)", borderRadius: 16
            }}>
              <div style={{ fontSize: 20, fontWeight: 600, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
                {cleanMarkdown(data.narrative.headline.replace(" \u2014 Context Dashboard", ""))}
              </div>
              <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
                <ConfidenceBadge score={data.narrative.confidence_score} />
                {hasAI && (
                  <span style={{
                    padding: "4px 10px", borderRadius: 8,
                    background: "rgba(59,130,246,0.2)", color: "#60a5fa",
                    fontWeight: 600, fontSize: 13,
                  }}>
                    {"\u2728"} AI Research
                  </span>
                )}
              </div>
              <div style={{ fontSize: 15, opacity: 0.9, lineHeight: 1.7 }}>
                {data.narrative.what_market_says}
              </div>

              {data.multiOutcomeInfo && (
                <div style={{ marginTop: 16, padding: 14, background: "rgba(255,255,255,0.05)", borderRadius: 10 }}>
                  <div style={{ fontWeight: 600, marginBottom: 10, fontSize: 14, opacity: 0.9 }}>
                    Multi-outcome market ({data.multiOutcomeInfo.outcomeCount} outcomes)
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {(showAllOutcomes
                      ? data.multiOutcomeInfo.outcomes
                      : data.multiOutcomeInfo.outcomes?.slice(0, 6)
                    )?.map((o, i) => (
                      <span key={i} style={{
                        padding: "6px 10px",
                        background: o.ticker === data.ticker ? "rgba(34,197,94,0.2)" : "rgba(255,255,255,0.08)",
                        border: o.ticker === data.ticker ? "1px solid rgba(34,197,94,0.4)" : "1px solid rgba(255,255,255,0.1)",
                        borderRadius: 8, fontSize: 12, maxWidth: 200,
                        overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                      }}>
                        {cleanMarkdown(o.title || o.ticker)}: {o.yesPrice != null ? `${o.yesPrice}\u00a2` : "\u2014"}
                      </span>
                    ))}
                    {data.multiOutcomeInfo.outcomes?.length > 6 && (
                      <button
                        onClick={() => setShowAllOutcomes(!showAllOutcomes)}
                        style={{
                          padding: "6px 12px", fontSize: 13, color: "#22c55e",
                          background: "rgba(34,197,94,0.1)", border: "1px solid rgba(34,197,94,0.3)",
                          borderRadius: 8, cursor: "pointer", transition: "all 0.15s ease",
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(34,197,94,0.2)" }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(34,197,94,0.1)" }}
                      >
                        {showAllOutcomes ? "Show less" : `+${data.multiOutcomeInfo.outcomes.length - 6} more`}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {data.narrative.key_signals?.length > 0 && (
              <div style={{
                padding: 20, background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.1)", borderRadius: 16
              }}>
                <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 14, color: "#22c55e" }}>
                  {"\uD83C\uDFAF"} Key Factors
                </div>
                <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14, lineHeight: 1.8, opacity: 0.9 }}>
                  {data.narrative.key_signals.map((x, i) => (
                    <li key={i} style={{ marginBottom: 6 }}>{cleanMarkdown(x)}</li>
                  ))}
                </ul>
              </div>
            )}

            {aiCharts.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: aiCharts.length === 1 ? "1fr" : "1fr 1fr", gap: 16 }}>
                {aiCharts.slice(0, 2).map((chart, i) => (
                  <AIChart key={i} chart={chart} />
                ))}
              </div>
            )}

            {aiCharts.length === 0 && (series.length > 0) && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                <div style={{
                  padding: 18, background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.1)", borderRadius: 16
                }}>
                  <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 14 }}>Price History</div>
                  <div style={{ width: "100%", height: 200 }}>
                    <ResponsiveContainer>
                      <LineChart data={series}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                        <XAxis dataKey="t" hide />
                        <YAxis domain={[0, 100]} stroke="rgba(255,255,255,0.3)" fontSize={12} />
                        <Tooltip contentStyle={{ background: "#1a3a2a", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 8, color: "#fff" }} />
                        <Line type="monotone" dataKey="p" dot={false} stroke="#22c55e" strokeWidth={2} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <div style={{
                  padding: 18, background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.1)", borderRadius: 16
                }}>
                  <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 14 }}>Volume</div>
                  <div style={{ width: "100%", height: 200 }}>
                    <ResponsiveContainer>
                      <BarChart data={series}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                        <XAxis dataKey="t" hide />
                        <YAxis stroke="rgba(255,255,255,0.3)" fontSize={12} />
                        <Tooltip contentStyle={{ background: "#1a3a2a", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 8, color: "#fff" }} />
                        <Bar dataKey="v" fill="#22c55e" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            )}

            {(data.aiAnalysis?.bull_case || data.aiAnalysis?.bear_case) && (
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                <ScenarioCard scenario={data.aiAnalysis?.bull_case} type="bull" />
                <ScenarioCard scenario={data.aiAnalysis?.bear_case} type="bear" />
              </div>
            )}

            {!data.aiAnalysis?.bull_case && !data.aiAnalysis?.bear_case && (
              <div style={{
                padding: 20, background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.1)", borderRadius: 16,
                display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20
              }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10, color: "#4ade80" }}>{"\u{1F4C8}"} Bull Case</div>
                  <ul style={{ margin: 0, paddingLeft: 18, opacity: 0.85, fontSize: 14, lineHeight: 1.7 }}>
                    {data.narrative.bull_triggers.map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10, color: "#f87171" }}>{"\u{1F4C9}"} Bear Case</div>
                  <ul style={{ margin: 0, paddingLeft: 18, opacity: 0.85, fontSize: 14, lineHeight: 1.7 }}>
                    {data.narrative.bear_triggers.map((x, i) => <li key={i}>{x}</li>)}
                  </ul>
                </div>
              </div>
            )}

            {data.aiAnalysis?.watch_list?.length > 0 && (
              <div style={{
                padding: 20, background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.1)", borderRadius: 16
              }}>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 12, color: "#f59e0b" }}>
                  {"\uD83D\uDC40"} What to Watch
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, opacity: 0.85, fontSize: 14, lineHeight: 1.7 }}>
                  {data.aiAnalysis.watch_list.map((x, i) => <li key={i}>{x}</li>)}
                </ul>
              </div>
            )}

            {(data.aiAnalysis?.sources?.length > 0 || data.aiAnalysis?.searchQueries?.length > 0) && (
              <div style={{
                padding: 20, background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.08)", borderRadius: 16
              }}>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 14, color: "#94a3b8" }}>
                  {"\uD83D\uDCDA"} Sources & References
                </div>

                {data.aiAnalysis.searchQueries?.length > 0 && (
                  <div style={{ marginBottom: 14 }}>
                    <div style={{ fontSize: 12, opacity: 0.5, marginBottom: 8, fontWeight: 500 }}>
                      {"\uD83D\uDD0D"} Research queries performed:
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {data.aiAnalysis.searchQueries.map((q, i) => (
                        <span key={i} style={{
                          padding: "5px 10px", background: "rgba(59,130,246,0.1)",
                          border: "1px solid rgba(59,130,246,0.2)", borderRadius: 20,
                          fontSize: 12, color: "#93c5fd",
                        }}>
                          {q}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {data.aiAnalysis.sources?.length > 0 && (
                  <div>
                    {data.aiAnalysis.searchQueries?.length > 0 && (
                      <div style={{ fontSize: 12, opacity: 0.5, marginBottom: 8, fontWeight: 500 }}>
                        {"\uD83D\uDCC4"} Sources cited:
                      </div>
                    )}
                    <div style={{ display: "grid", gap: 8 }}>
                      {data.aiAnalysis.sources.map((src, i) => {
                        let hostname = ""
                        try { hostname = new URL(src.url).hostname } catch { hostname = src.url }
                        return (
                          <a
                            key={i}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              display: "flex", alignItems: "center", gap: 10,
                              padding: "10px 14px", background: "rgba(255,255,255,0.05)",
                              border: "1px solid rgba(255,255,255,0.08)", borderRadius: 10,
                              textDecoration: "none", color: "#fff", transition: "all 0.15s ease",
                            }}
                            onMouseEnter={(e) => {
                              e.currentTarget.style.background = "rgba(255,255,255,0.1)"
                              e.currentTarget.style.borderColor = "rgba(255,255,255,0.2)"
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.background = "rgba(255,255,255,0.05)"
                              e.currentTarget.style.borderColor = "rgba(255,255,255,0.08)"
                            }}
                          >
                            <img
                              src={`https://www.google.com/s2/favicons?domain=${hostname}&sz=32`}
                              alt=""
                              style={{ width: 18, height: 18, borderRadius: 4, flexShrink: 0 }}
                              onError={(e) => { e.target.style.display = "none" }}
                            />
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {src.title}
                              </div>
                              <div style={{ fontSize: 11, opacity: 0.4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {hostname}
                              </div>
                            </div>
                            <span style={{ fontSize: 12, opacity: 0.3, flexShrink: 0 }}>{"\u2197"}</span>
                          </a>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div style={{ textAlign: "center", fontSize: 12, opacity: 0.4, marginTop: 8 }}>
              Analysis generated using market data and AI research. Not financial advice.
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
