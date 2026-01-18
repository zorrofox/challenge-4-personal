const { Runner, InMemorySessionService, InMemoryMemoryService, InMemoryArtifactService } = require("@google/adk");

let runner = null;
let sessionService = new InMemorySessionService();
let memoryService = new InMemoryMemoryService();
let artifactService = new InMemoryArtifactService();

async function getRunner(agentPath) {
  if (runner) return runner;
  const { rootAgent } = require(agentPath);
  runner = new Runner({
    appName: "Personal Assistant",
    agent: rootAgent,
    sessionService,
    memoryService,
    artifactService
  });
  return runner;
}

/**
 * A2A Bridge to handle JSON-RPC requests from Gemini Enterprise.
 */
async function handleA2A(req, res, agentPath) {
  const { jsonrpc, method, params, id } = req.body;

  if (jsonrpc !== "2.0") {
    return res.status(400).json({
      jsonrpc: "2.0",
      error: { code: -32600, message: "Invalid Request (Expected JSON-RPC 2.0)" },
      id
    });
  }

  try {
    const r = await getRunner(agentPath);
    switch (method) {
      case "task.create": {
        const userId = params.userId || "a2a-user";
        const sessionId = `a2a-${Date.now()}`;

        await sessionService.createSession({
          appName: "Personal Assistant",
          userId,
          sessionId
        });

        return res.json({
          jsonrpc: "2.0",
          result: {
            task: {
              id: sessionId,
              state: "OPEN"
            }
          },
          id
        });
      }

      case "task.message": {
        const { taskId, message } = params;
        const userId = "a2a-user";

        if (!taskId) {
          return res.status(400).json({
            jsonrpc: "2.0",
            error: { code: -32602, message: "taskId is required" },
            id
          });
        }

        const events = r.runAsync({
          userId,
          sessionId: taskId,
          newMessage: {
            role: "user",
            parts: message.parts.map(p => ({ text: p.text }))
          }
        });

        let finalResponse = "";
        for await (const event of events) {
          if (event.content && event.content.parts) {
            finalResponse += event.content.parts.map(p => p.text).join("");
          }
        }

        return res.json({
          jsonrpc: "2.0",
          result: {
            message: {
              role: "assistant",
              parts: [{ text: finalResponse }]
            }
          },
          id
        });
      }

      default:
        return res.status(404).json({
          jsonrpc: "2.0",
          error: { code: -32601, message: `Method not found: ${method}` },
          id
        });
    }
  } catch (error) {
    console.error("[A2A Bridge] Error:", error);
    return res.status(500).json({
      jsonrpc: "2.0",
      error: { code: -32603, message: error.message },
      id
    });
  }
}

function getAgentCard(req, res) {
  res.json({
    "name": "Personal Assistant",
    "description": "Orchestrates grocery lists and link management.",
    "url": `https://${req.get('host')}/api/agent`,
    "protocolVersion": "A2A-2024-11-05",
    "version": "1.0.0",
    "defaultInputModes": ["text/plain"],
    "defaultOutputModes": ["text/plain"],
    "skills": [
      {
        "id": "checkmate",
        "name": "Grocery & Meal Planning",
        "description": "Intelligent grocery list management and recipe extraction.",
        "inputModes": ["text/plain"],
        "outputModes": ["text/plain"],
        "tags": ["grocery", "meal-plan", "recipe"]
      },
      {
        "id": "stash",
        "name": "Link Aggregation",
        "description": "Save, summarize, and tag web links using AI.",
        "inputModes": ["text/plain"],
        "outputModes": ["text/plain"],
        "tags": ["links", "bookmarks", "ai-summary"]
      }
    ],
    "capabilities": {
      "streaming": false
    }
  });
}

module.exports = { handleA2A, getAgentCard };
