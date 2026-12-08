#!/usr/bin/env node
/*
  A stdio to HTTP bridge for Flock's MCP server.

  Claude Desktop starts local MCP servers as processes that speak JSON-RPC
  over stdin and stdout, and its remote connectors cannot reach localhost.
  This script lets Desktop talk to a Flock dev server anyway: it reads one
  JSON-RPC message per line, POSTs it to FLOCK_MCP_URL with the session
  token as a bearer token, and writes every message the server answers with
  (a JSON body or an SSE stream, progress notifications included) back to
  stdout, one per line.

  No dependencies, so Desktop can run it with the system node:
    FLOCK_MCP_URL    e.g. http://localhost:3300/api/mcp
    FLOCK_MCP_TOKEN  your Flock session token (from /mcp/connect)

  Logs go to stderr, which Desktop writes to its MCP log file.
*/
import { createInterface } from "node:readline";

const endpoint = process.env.FLOCK_MCP_URL ?? "http://localhost:3300/api/mcp";
const token = process.env.FLOCK_MCP_TOKEN ?? "";

function log(message) {
  process.stderr.write(`[flock-mcp-bridge] ${message}\n`);
}

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function errorReply(id, message) {
  if (id === undefined || id === null) {
    return;
  }
  write({ jsonrpc: "2.0", id, error: { code: -32603, message } });
}

async function readSse(body, onMessage) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const event = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const data = event
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (data.length > 0) {
        onMessage(JSON.parse(data));
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
}

let protocolVersion = null;

async function forward(message) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (token.length > 0) {
    headers.authorization = `Bearer ${token}`;
  }
  if (protocolVersion !== null) {
    headers["mcp-protocol-version"] = protocolVersion;
  }
  let response;
  try {
    response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(message) });
  } catch (error) {
    log(`could not reach ${endpoint}: ${error.message}`);
    errorReply(message.id, `Could not reach Flock at ${endpoint}. Is the dev server running?`);
    return;
  }
  if (response.status === 202 || response.status === 204) {
    return;
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok && !contentType.includes("json") && !contentType.includes("event-stream")) {
    const text = await response.text();
    log(`HTTP ${response.status}: ${text.slice(0, 300)}`);
    errorReply(message.id, `Flock answered HTTP ${response.status}: ${text.slice(0, 300)}`);
    return;
  }
  const onMessage = (reply) => {
    if (message.method === "initialize" && reply.result?.protocolVersion !== undefined) {
      protocolVersion = reply.result.protocolVersion;
    }
    write(reply);
  };
  if (contentType.includes("text/event-stream") && response.body !== null) {
    await readSse(response.body, onMessage);
    return;
  }
  const payload = await response.json().catch(() => null);
  if (payload === null) {
    errorReply(message.id, `Flock answered HTTP ${response.status} with no JSON body.`);
    return;
  }
  if (!response.ok && payload.jsonrpc === undefined) {
    errorReply(message.id, payload.message ?? `Flock answered HTTP ${response.status}.`);
    return;
  }
  for (const reply of Array.isArray(payload) ? payload : [payload]) {
    onMessage(reply);
  }
}

log(`forwarding to ${endpoint}${token.length > 0 ? "" : " (no FLOCK_MCP_TOKEN set)"}`);
const lines = createInterface({ input: process.stdin });
const pending = new Set();
lines.on("line", (line) => {
  if (line.trim().length === 0) {
    return;
  }
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    log(`ignored a line that is not JSON`);
    return;
  }
  const task = forward(message).catch((error) => {
    log(`request failed: ${error.message}`);
    errorReply(message.id, error.message);
  });
  pending.add(task);
  task.finally(() => pending.delete(task));
});
lines.on("close", async () => {
  await Promise.allSettled([...pending]);
  process.exit(0);
});
