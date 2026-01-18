import { BaseTool, Runner, InMemorySessionService, InMemoryMemoryService, LlmAgent } from "@google/adk";

/**
 * Internal replacement for ADK's non-exported ForwardingArtifactService.
 */
class InternalForwardingArtifactService {
  constructor(toolContext) {
    this.toolContext = toolContext;
    this.invocationContext = toolContext.invocationContext;
  }

  async saveArtifact(request) {
    return this.toolContext.saveArtifact(request.filename, request.artifact);
  }

  async loadArtifact(request) {
    return this.toolContext.loadArtifact(request.filename, request.version);
  }

  async listArtifactKeys(request) {
    return this.toolContext.listArtifacts();
  }

  async deleteArtifact(request) {
    if (!this.toolContext.invocationContext.artifactService) {
      throw new Error("Artifact service is not initialized.");
    }
    return this.toolContext.invocationContext.artifactService.deleteArtifact(request);
  }

  async listVersions(request) {
    if (!this.toolContext.invocationContext.artifactService) {
      throw new Error("Artifact service is not initialized.");
    }
    return this.toolContext.invocationContext.artifactService.listVersions(request);
  }
}

/**
 * CustomAgentTool fixes a critical bug in ADK's AgentTool where userId was hardcoded to "tmp_user".
 * This tool correctly propagates the userId from the parent invocationContext to sub-agents.
 * It also persists Session and Memory services to ensure sub-agents have conversation history.
 */
export class CustomAgentTool extends BaseTool {
  // Static registry to persist sub-agent services across turns for the same user.
  static #serviceRegistry = new Map();

  constructor(config) {
    super({
      name: config.agent.name,
      description: config.agent.description || "",
      parameters: {
        type: "object",
        properties: {
          request: {
            type: "string",
            description: `The detailed natural language request or instruction for the ${config.agent.name} agent. IMPORTANT: Pass the user's full intent and message context here so the sub-agent can understand the task.`
          }
        },
        required: ["request"]
      }
    });
    this.agent = config.agent;
    this.skipSummarization = config.skipSummarization || false;
  }

  _getDeclaration() {
    return {
      name: this.name,
      description: this.description,
      parameters: this.parameters
    };
  }

  /**
   * Gets or creates persistent services for a sub-agent.
   */
  #getServices(userId) {
    const key = `${userId}:${this.agent.name}`;
    if (!CustomAgentTool.#serviceRegistry.has(key)) {
      CustomAgentTool.#serviceRegistry.set(key, {
        sessionService: new InMemorySessionService(),
        memoryService: new InMemoryMemoryService()
      });
    }
    return CustomAgentTool.#serviceRegistry.get(key);
  }

  async runAsync({ args, toolContext }) {
    if (this.skipSummarization) {
      toolContext.actions.skipSummarization = true;
    }

    // CRITICAL FIX: Propagate the actual userId from the parent context.
    const userId = toolContext.invocationContext.userId || "anonymous-user";

    // Get persistent services for this user/agent.
    const { sessionService, memoryService } = this.#getServices(userId);

    // Prepare the message for the sub-agent.
    // Use the hallucination-resistant 'request' or fallback to the whole args object.
    const rawRequest = args.request || (typeof args === "string" ? args : JSON.stringify(args));

    const requestContent = {
      role: "user",
      parts: [{
        text: (this.agent instanceof LlmAgent && this.agent.inputSchema)
          ? rawRequest
          : rawRequest
      }]
    };

    // Initialize the runner for the sub-agent with PERSISTENT services.
    const runner = new Runner({
      appName: this.agent.name,
      agent: this.agent,
      artifactService: new InternalForwardingArtifactService(toolContext),
      sessionService: sessionService,
      memoryService: memoryService,
      credentialService: toolContext.invocationContext.credentialService
    });

    // Find or create a sub-session.
    const sessions = await sessionService.listSessions({ userId, appName: this.agent.name });
    let subSession = sessions[0];

    if (!subSession) {
      subSession = await sessionService.createSession({
        appName: this.agent.name,
        userId: userId,
        state: toolContext.state.toRecord()
      });
    }

    let lastEvent;
    // Run the sub-agent and stream events.
    for await (const event of runner.runAsync({
      userId: subSession.userId,
      sessionId: subSession.id,
      newMessage: requestContent
    })) {
      // Propagate state changes back to the parent agent.
      if (event.actions && event.actions.stateDelta) {
        toolContext.state.update(event.actions.stateDelta);
      }
      lastEvent = event;
    }

    // Extract and return the final response text.
    if (!lastEvent?.content?.parts?.length) {
      return "";
    }

    const isJsonOutput = this.agent instanceof LlmAgent && this.agent.outputSchema;
    const textResponse = lastEvent.content.parts
      .map(p => p.text)
      .filter(t => t)
      .join("\n");

    return isJsonOutput ? JSON.parse(textResponse) : textResponse;
  }
}
