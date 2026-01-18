const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const { Runner, InMemorySessionService, InMemoryArtifactService, InMemoryMemoryService } = require('@google/adk');

const app = express();
app.use(cors());
app.get('/health', (req, res) => res.send('OK'));

// Request logging middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url} - UA: ${req.get('user-agent')}`);
  next();
});

app.use(express.json({ type: ['application/json', 'application/json-rpc'] }));

process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err.stack || err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[UNHANDLED REJECTION]', reason.stack || reason);
});

const PORT = process.env.PORT || 8080;

// Initialize ADK services
const sessionService = new InMemorySessionService();
const artifactService = new InMemoryArtifactService();
const memoryService = new InMemoryMemoryService();
let runner = null;
let agent = null;

// Load the agent dynamically (since it's an ESM)
async function initAgent() {
  try {
    const agentModule = await import('./agents/Assistant.js');
    agent = agentModule.rootAgent;
    runner = new Runner({
      appName: agent.name,
      agent: agent,
      sessionService,
      artifactService,
      memoryService
    });
    console.log(`Agent ${agent.name} loaded and ready.`);
  } catch (err) {
    console.error('Failed to load agent:', err);
    process.exit(1);
  }
}

// A2A Endpoint: /.well-known/agent.json
app.get('/.well-known/agent.json', (req, res) => {
  const protocol = req.protocol === 'https' ? 'https' : 'https'; // Force https for Cloud Run
  const host = req.get('host');
  res.json({
    protocolVersion: '2024-11-06',
    name: 'Personal Assistant',
    description: 'An intelligent personal assistant that manages tasks and links.',
    capabilities: [
      {
        type: 'A2A_COMMUNICATION',
        endpoint: `${protocol}://${host}/api/agent`
      }
    ],
    // Explicitly declare authentication to signal platform to provide identity headers
    authentication: {
      type: 'OIDC',
      idp: 'google'
    }
  });
});

app.all(/^\/api\/agent(\/.*)?$/, async (req, res) => {
  console.log(`[A2A HIT] Method: ${req.method}, Path: ${req.path}`);

  // Diagnostic logging for ALL potential identity headers
  const identityHeaders = {
    'x-goog-authenticated-user-email': req.headers['x-goog-authenticated-user-email'],
    'x-goog-authenticated-user-id': req.headers['x-goog-authenticated-user-id'],
    'x-goog-user-id': req.headers['x-goog-user-id'],
    'authorization': req.headers['authorization'] ? 'REDACTED' : undefined,
    'x-goog-iap-jwt-assertion': req.headers['x-goog-iap-jwt-assertion'] ? 'PRESENT' : undefined
  };
  console.log(`[A2A DIAGNOSTIC] Identity Headers: ${JSON.stringify(identityHeaders)}`);

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }

  if (req.method !== 'POST') {
    console.warn(`[A2A] Received ${req.method} request on A2A endpoint`);
    return res.status(405).send('Method Not Allowed. Use POST for A2A.');
  }

  // Safety check for body-parser issues
  if (!req.body || typeof req.body !== 'object') {
    console.error('[A2A ERROR] Invalid or empty request body received.');
    return res.status(400).json({
      jsonrpc: '2.0',
      error: { code: -32700, message: 'Parse error: Invalid body' },
      id: null
    });
  }

  console.log(`[A2A BODY] ${JSON.stringify(req.body)}`);

  const { jsonrpc, method, params = {}, id = null } = req.body;
  const taskId = params?.taskId || params?.conversationId;

  // Robust userId extraction strategy:
  // 1. Prioritize Google-provided identity headers (DEFINITIVE for Gemini Enterprise)
  // 2. Fallback to various params fields
  // 3. Last resort: 'anonymous-user'
  let rawUserId =
    req.headers['x-goog-authenticated-user-email'] ||
    req.headers['x-goog-authenticated-user-id'] ||
    req.headers['x-goog-user-id'] ||
    params?.user?.id ||
    params?.userId ||
    params?.user_id ||
    params?.userInfo?.userId ||
    params?.user_identity ||
    'anonymous-user';

  // Strip common prefixes if present (e.g. 'accounts.google.com:user@gmail.com' -> 'user@gmail.com')
  if (typeof rawUserId === 'string' && rawUserId.includes(':')) {
    const parts = rawUserId.split(':');
    rawUserId = parts[parts.length - 1];
  }

  const userId = rawUserId;
  console.log(`[A2A DIAGNOSTIC] Path: ${req.path}, Method: ${method}, taskId: ${taskId}`);
  console.log(`[A2A DIAGNOSTIC] Resolved userId: ${userId} from headers/params`);

  if (jsonrpc !== '2.0') {
    return res.status(400).json({
      jsonrpc: '2.0',
      error: { code: -32600, message: 'Invalid Request: version mismatch' },
      id
    });
  }

  try {
    switch (method) {
      case 'task.create':
      case 'conversation.create':
        const session = await sessionService.createSession({
          appName: agent.name,
          userId: userId
        });
        console.log(`[A2A] Created session ${session.id} for user: ${userId}`);
        return res.json({
          jsonrpc: '2.0',
          result: {
            taskId: session.id,
            status: 'CREATED'
          },
          id
        });

      case 'task.message':
      case 'message/send':
      case 'message.send':
        const msgRaw = params?.message;
        let messageText = '';

        if (typeof msgRaw === 'string') {
          messageText = msgRaw;
        } else if (msgRaw && typeof msgRaw === 'object') {
          // Handle A2A Message Object format: { parts: [{ text: "..." }] }
          if (Array.isArray(msgRaw.parts)) {
            messageText = msgRaw.parts
              .filter(p => !p.kind || p.kind === 'text' || p.text || (typeof p === 'object' && p.text))
              .map(p => p.text || '')
              .join('')
              .trim();
          } else if (msgRaw.text) {
            messageText = msgRaw.text;
          }
        }

        if (!messageText && typeof msgRaw === 'string') {
          messageText = msgRaw;
        }

        console.log(`[A2A DEBUG] Identity: ${userId}, Message: ${JSON.stringify(messageText)}`);

        const rawSessionId = taskId || params?.conversationId || 'default-session';
        // Use a user-scoped sessionId to prevent identity leakage across users sharing the same conversationId/taskId
        const sessionId = rawSessionId.startsWith(userId) ? rawSessionId : `${userId}:${rawSessionId}`;
        const events = [];

        // Auto-create session if it doesn't exist
        const existingSession = await sessionService.getSession({ appName: agent.name, userId, sessionId });
        if (!existingSession) {
          console.log(`[A2A] Initializing isolated session: ${sessionId} for user: ${userId}`);
          await sessionService.createSession({
            appName: agent.name,
            userId,
            sessionId: sessionId
          });
        }

        // Use ADK Runner to process the message
        for await (const event of runner.runAsync({
          userId,
          sessionId: sessionId,
          newMessage: {
            role: 'user',
            parts: [{ text: messageText }]
          }
        })) {
          // Log event type for debugging
          // Log contents length instead of full request to avoid flooding logs
          console.log(`[A2A] Runner event: ${JSON.stringify({
            invocationId: event.invocationId,
            author: event.author,
            parts: event.content?.parts?.length || 0,
            errorMessage: event.errorMessage
          })}`);

          if (event.content) {
            console.log(`[A2A] Received event with content role: ${event.content.role}, parts count: ${event.content.parts?.length || 0}`);
            if (event.content.parts) {
              const partTypes = event.content.parts.map(p => Object.keys(p).join(',')).join(' | ');
              console.log(`[A2A] Part types: ${partTypes}`);

              // Log function calls specifically
              event.content.parts.forEach((p, idx) => {
                if (p.functionCall) {
                  console.log(`[A2A] Tool Call [${idx}]: ${p.functionCall.name} with args: ${JSON.stringify(p.functionCall.args)}`);
                }
                if (p.functionResponse) {
                  console.log(`[A2A] Tool Response [${idx}]: ${p.functionResponse.name} - Success: ${!!p.functionResponse.response}`);
                }
              });
            }
          }
          events.push(event);
        }

        // Extract the final response text by looking for the last model response with text
        const modelEvents = events.filter(e => e && e.content && e.content.role === 'model' && Array.isArray(e.content.parts));
        console.log(`[A2A] Model events count: ${modelEvents.length}`);

        if (modelEvents.length === 0) {
          console.warn('[A2A] No model response with parts found in events');

          // Check if there was an error event
          const errorEvent = events.find(e => e.errorMessage);
          if (errorEvent) {
            console.error(`[A2A ERROR] Runner error: ${errorEvent.errorMessage}`);
          }
          const finalMsg = errorEvent
            ? `Agent Error: ${errorEvent.errorMessage}`
            : 'Agent processed the request but returned no text response.';

          return res.json({
            jsonrpc: '2.0',
            result: {
              messageId: crypto.randomUUID(),
              role: 'agent',
              parts: [{ kind: 'text', text: finalMsg }],
              kind: 'message',
              id: sessionId,
              contextId: sessionId,
              status: { state: 'completed' }
            },
            id
          });
        }

        const lastModelEvent = modelEvents[modelEvents.length - 1];
        // Use a safe way to log the event to avoid circular reference errors
        if (lastModelEvent.content) {
          console.log(`[A2A] Debug lastModelEvent content: ${JSON.stringify(lastModelEvent.content)}`);
        }

        let responseText = '';
        try {
          if (lastModelEvent && lastModelEvent.content && lastModelEvent.content.parts) {
            responseText = lastModelEvent.content.parts
              .map(p => p.text || '')
              .join('')
              .trim();
          }
        } catch (e) {
          console.error('[A2A] Critical extraction error:', e.stack || e);
          responseText = 'Error extracting response text.';
        }

        return res.json({
          jsonrpc: '2.0',
          result: {
            messageId: crypto.randomUUID(),
            role: 'agent',
            parts: [{ kind: 'text', text: responseText || 'Agent returned an empty response.' }],
            kind: 'message',
            id: sessionId,
            contextId: sessionId,
            status: { state: 'completed' }
          },
          id
        });

      default:
        return res.status(404).json({
          jsonrpc: '2.0',
          error: { code: -32601, message: 'Method not found' },
          id
        });
    }
  } catch (err) {
    console.error('A2A Handling Error:', err.stack || err);
    res.status(500).json({
      jsonrpc: '2.0',
      error: { code: -32603, message: err.message || 'Internal error' },
      id
    });
  }
});

// Backward compatibility: /run (Optional, for ADK Web UI or testing)
app.post('/run', async (req, res) => {
  const { userId, sessionId, newMessage } = req.body;
  try {
    const results = [];
    for await (const event of runner.runAsync({ userId, sessionId, newMessage })) {
      results.push(event);
    }
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Final catch-all for 404 debugging
app.use((req, res) => {
  console.log(`[404] NO ROUTE MATCHED: ${req.method} ${req.url}`);
  console.log(`Headers: ${JSON.stringify(req.headers)}`);
  res.status(404).json({
    jsonrpc: '2.0',
    error: { code: -32601, message: `Route ${req.method} ${req.url} not found` },
    id: null
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('[SERVER ERROR]', err);
  res.status(500).json({
    jsonrpc: '2.0',
    error: { code: -32603, message: err.message || 'Internal server error' },
    id: req.body?.id || null
  });
});

initAgent().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Production A2A Server running on port ${PORT}`);
  });
});
