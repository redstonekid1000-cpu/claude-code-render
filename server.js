const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const WORKDIR = '/tmp/projects';
if (!fs.existsSync(WORKDIR)) fs.mkdirSync(WORKDIR, { recursive: true });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function executeTool(name, input) {
  return new Promise((resolve) => {
    try {
      if (name === 'execute_command') {
        const proc = spawn('sh', ['-c', input.command], { cwd: WORKDIR, timeout: 30000 });
        let out = '';
        proc.stdout.on('data', d => out += d);
        proc.stderr.on('data', d => out += d);
        proc.on('close', () => resolve(out || '(no output)'));
        proc.on('error', (e) => resolve('Error: ' + e.message));
      } else if (name === 'read_file') {
        const fp = path.join(WORKDIR, input.path);
        if (!fs.existsSync(fp)) resolve('File not found: ' + input.path);
        else resolve(fs.readFileSync(fp, 'utf8'));
      } else if (name === 'write_file') {
        const fp = path.join(WORKDIR, input.path);
        fs.mkdirSync(path.dirname(fp), { recursive: true });
        fs.writeFileSync(fp, input.content);
        resolve('Written: ' + input.path);
      } else if (name === 'list_files') {
        const dir = path.join(WORKDIR, input.path || '.');
        if (!fs.existsSync(dir)) resolve('Not found: ' + input.path);
        else {
          const items = fs.readdirSync(dir, { withFileTypes: true });
          resolve(items.map(i => (i.isDirectory() ? 'DIR ' : 'FILE ') + i.name).join('\n'));
        }
      }
    } catch (e) {
      resolve('Error: ' + e.message);
    }
  });
}

wss.on('connection', (ws) => {
  console.log('Client connected');
  const history = [];

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch(e) { return; }

    if (msg.type === 'prompt') {
      const model = process.env.ANTHROPIC_MODEL || 'tencent/hy3-preview:free';
      const baseUrl = process.env.ANTHROPIC_BASE_URL || 'https://openrouter.ai/api/v1';
      const apiKey = process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY || '';

      history.push({ role: 'user', content: msg.data });
      ws.send(JSON.stringify({ type: 'status', data: 'Calling ' + model + '...' }));

      try {
        const res = await fetch(baseUrl + '/messages', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + apiKey,
            'Content-Type': 'application/json',
            'anthropic-version': '2023-06-01'
          },
          body: JSON.stringify({
            model: model,
            max_tokens: 4096,
            messages: history,
            system: 'You are a coding assistant. Reply in plain text. Use tools when needed.'
          })
        });

        const data = await res.json();
        if (!res.ok) {
          ws.send(JSON.stringify({ type: 'error', data: JSON.stringify(data) }));
          return;
        }

        const blocks = data.content || [];
        let fullText = '';

        for (const block of blocks) {
          if (block.type === 'text') {
            fullText += block.text;
            ws.send(JSON.stringify({ type: 'text', data: block.text }));
          } else if (block.type === 'tool_use') {
            ws.send(JSON.stringify({ type: 'tool_start', name: block.name, input: block.input }));
            const result = await executeTool(block.name, block.input);
            ws.send(JSON.stringify({ type: 'tool_result', output: result }));
            history.push({ role: 'assistant', content: blocks });
            history.push({
              role: 'user',
              content: [{ type: 'tool_result', tool_use_id: block.id, content: result }]
            });
          }
        }

        history.push({ role: 'assistant', content: fullText });
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', data: err.message }));
      }

      ws.send(JSON.stringify({ type: 'done' }));
    }
  });

  ws.on('close', () => console.log('Client disconnected'));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Server on port ' + PORT + ', workdir: ' + WORKDIR));
