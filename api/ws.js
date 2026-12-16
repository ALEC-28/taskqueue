const { WebSocketServer } = require('ws');

let wss = null;

function startWebSocketServer() {
  const port = parseInt(process.env.WS_PORT || '3001', 10);
  wss = new WebSocketServer({ port });
  wss.on('error', (err) => {
    console.error('[ws] server error:', err.message);
  });
  wss.on('connection', (ws) => {
    console.log('[ws] client connected');
    ws.on('close', () => console.log('[ws] client disconnected'));
  });
  console.log(`[ws] server listening on ws://localhost:${port}`);
}

// Broadcast a job update to all connected dashboard clients
function broadcastJobUpdate(job) {
  if (!wss) return;
  const msg = JSON.stringify({ type: 'job_update', job });
  wss.clients.forEach(client => {
    if (client.readyState === 1) client.send(msg);
  });
}

// Broadcast a client status update to all connected dashboard clients
function broadcastClientUpdate(client) {
  if (!wss) return;
  const msg = JSON.stringify({ type: 'client_update', client });
  wss.clients.forEach(client => {
    if (client.readyState === 1) client.send(msg);
  });
}

// Broadcast a system/recovery activity event
function broadcastEvent(event) {
  if (!wss) return;
  const msg = JSON.stringify({ type: 'system_event', event });
  wss.clients.forEach(client => {
    if (client.readyState === 1) client.send(msg);
  });
}

module.exports = { startWebSocketServer, broadcastJobUpdate, broadcastClientUpdate, broadcastEvent };

