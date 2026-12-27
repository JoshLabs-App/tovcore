#!/usr/bin/env node
/**
 * tovcore-mcp — Zero-dependency local stdio MCP proxy for https://tovcore.com/api/mcp
 *
 * Usage:
 *   npx tovcore-mcp
 *   TOVCORE_TOKEN=tvc_... npx tovcore-mcp
 */
import readline from 'node:readline';

const ENDPOINT = (process.env.TOVCORE_MCP_URL || 'https://tovcore.com/api/mcp').trim();
const TOKEN = (process.env.TOVCORE_TOKEN || '').trim();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

async function forward(line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })}\n`);
    return;
  }

  const headers = { 'Content-Type': 'application/json' };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(parsed),
    });
    if (res.status === 202) return;
    const text = await res.text();
    if (text.trim()) process.stdout.write(`${text.trim()}\n`);
  } catch (err) {
    if (parsed && parsed.id !== undefined && parsed.id !== null) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: parsed.id,
          error: { code: -32000, message: `tovcore-mcp network error: ${String(err)}` },
        })}\n`,
      );
    }
  }
}

rl.on('line', (line) => {
  void forward(line);
});
