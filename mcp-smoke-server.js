#!/usr/bin/env node
/**
 * Minimal MCP smoke server for 一息·OS (stdio NDJSON, optional --http PORT).
 * No deps. Speaks initialize + tools/list + tools/call for fo_ping / fo_echo.
 */
'use strict'

const TOOLS = [
  {
    name: 'fo_ping',
    description: 'OneBreath·OS MCP smoke ping',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'fo_echo',
    description: 'Echo a message (MCP smoke)',
    inputSchema: {
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
    },
  },
]

function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return null
  if (msg.method === 'notifications/initialized' || msg.method === 'notifications/cancelled') {
    return null
  }
  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'fo-mcp-smoke', version: '0.5.80' },
      },
    }
  }
  if (msg.method === 'tools/list') {
    return { jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } }
  }
  if (msg.method === 'tools/call') {
    const name = msg.params?.name
    const args = msg.params?.arguments || {}
    let text = 'ok'
    if (name === 'fo_ping') text = 'pong'
    else if (name === 'fo_echo') text = String(args.message ?? '')
    else {
      return {
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Unknown tool: ${name}` },
      }
    }
    return {
      jsonrpc: '2.0',
      id: msg.id,
      result: { content: [{ type: 'text', text }], isError: false },
    }
  }
  if (msg.method === 'ping') {
    return { jsonrpc: '2.0', id: msg.id, result: {} }
  }
  if (msg.id !== undefined) {
    return {
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: -32601, message: `Method not found: ${msg.method}` },
    }
  }
  return null
}

function runStdio() {
  let buf = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    buf += chunk
    let idx
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line) continue
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        continue
      }
      const res = handleMessage(msg)
      if (res) process.stdout.write(JSON.stringify(res) + '\n')
    }
  })
}

function runHttp(port) {
  const http = require('http')
  const sessions = new Map()

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`)
    // CORS / simple health
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      })
      res.end()
      return
    }

    if (req.method === 'GET' && (url.pathname === '/sse' || url.pathname === '/')) {
      const sid = `s_${Date.now().toString(36)}`
      sessions.set(sid, res)
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      })
      res.write(`event: endpoint\ndata: /message?sessionId=${sid}\n\n`)
      req.on('close', () => sessions.delete(sid))
      return
    }

    if (req.method === 'POST' && (url.pathname === '/message' || url.pathname === '/mcp' || url.pathname === '/')) {
      let body = ''
      for await (const chunk of req) body += chunk
      let msg
      try {
        msg = JSON.parse(body || '{}')
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'bad json' }))
        return
      }
      const out = handleMessage(msg)
      // SSE session POST: also push onto stream if session present
      const sid = url.searchParams.get('sessionId')
      if (sid && sessions.has(sid) && out) {
        const stream = sessions.get(sid)
        stream.write(`event: message\ndata: ${JSON.stringify(out)}\n\n`)
        res.writeHead(202, { 'Access-Control-Allow-Origin': '*' })
        res.end()
        return
      }
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      })
      res.end(JSON.stringify(out || { jsonrpc: '2.0', id: msg.id, result: {} }))
      return
    }

    res.writeHead(404)
    res.end('not found')
  })

  server.listen(port, '127.0.0.1', () => {
    process.stderr.write(`fo-mcp-smoke http://127.0.0.1:${port}/mcp (SSE /sse)\n`)
  })
}

const httpIdx = process.argv.indexOf('--http')
if (httpIdx >= 0) {
  const port = Number(process.argv[httpIdx + 1] || 18765)
  runHttp(port)
} else {
  runStdio()
}
