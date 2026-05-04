const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { spawn } = require('child_process');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.static(path.join(__dirname, 'public')));

wss.on('connection', (ws) => {
  console.log('Client connected');

  let claudeProcess = null;
  let buffer = '';
  let bufferTimer = null;

  ws.on('message', (data) => {
    const msg = JSON.parse(data);

    if (msg.type === 'start') {
      const model = process.env.ANTHROPIC_MODEL || 'tencent/hy3-preview:free';
      const baseUrl = process.env.ANTHROPIC_BASE_URL || 'https://openrouter.ai/api/v1';
      const authToken = process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY || '';

      const env = {
        ...process.env,
        ANTHROPIC_API_KEY: authToken,
        ANTHROPIC_BASE_URL: baseUrl,
        ANTHROPIC_MODEL: model,
        CLAUDECODE: '1',
        CLAUDE_CODE_ENTRYPOINT: 'cli'
      };

      claudeProcess = spawn('claude', ['--print', '--model', model], {
        env,
        shell: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });

      ws.send(JSON.stringify({ type: 'status', message: `Claude Code started with ${model}` }));

      claudeProcess.stdout.on('data', (chunk) => {
        const text = chunk.toString();
        buffer += text;
        if (bufferTimer) clearTimeout(bufferTimer);
        bufferTimer = setTimeout(() => {
          ws.send(JSON.stringify({ type: 'output', data: buffer }));
          buffer = '';
        }, 50);
      });

      claudeProcess.stderr.on('data', (chunk) => {
        ws.send(JSON.stringify({ type: 'error', data: chunk.toString() }));
      });

      claudeProcess.on('close', (code) => {
        ws.send(JSON.stringify({ type: 'close', code }));
        claudeProcess = null;
      });

    } else if (msg.type === 'input') {
      if (claudeProcess && claudeProcess.stdin.writable) {
        claudeProcess.stdin.write(msg.data + '\n');
      }
    } else if (msg.type === 'prompt') {
      const model = process.env.ANTHROPIC_MODEL || 'tencent/hy3-preview:free';
      const baseUrl = process.env.ANTHROPIC_BASE_URL || 'https://openrouter.ai/api/v1';
      const authToken = process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY || '';

      const env = {
        ...process.env,
        ANTHROPIC_API_KEY: authToken,
        ANTHROPIC_BASE_URL: baseUrl,
        ANTHROPIC_MODEL: model,
        CLAUDECODE: '1',
        CLAUDE_CODE_ENTRYPOINT: 'cli'
      };

      const prompt = msg.data;
      claudeProcess = spawn('claude', ['-p', prompt, '--model', model], {
        env,
        shell: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });

      let output = '';
      claudeProcess.stdout.on('data', (chunk) => {
        output += chunk.toString();
        ws.send(JSON.stringify({ type: 'output', data: chunk.toString() }));
      });

      claudeProcess.stderr.on('data', (chunk) => {
        ws.send(JSON.stringify({ type: 'error', data: chunk.toString() }));
      });

      claudeProcess.on('close', (code) => {
        ws.send(JSON.stringify({ type: 'done', code, fullOutput: output }));
        claudeProcess = null;
      });
    } else if (msg.type === 'stop') {
      if (claudeProcess) {
        claudeProcess.kill();
        claudeProcess = null;
      }
    }
  });

  ws.on('close', () => {
    console.log('Client disconnected');
    if (claudeProcess) {
      claudeProcess.kill();
      claudeProcess = null;
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Claude Code Render server running on port ${PORT}`);
});
