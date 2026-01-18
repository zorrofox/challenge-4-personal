import { BaseLlm } from "@google/adk";
import { GoogleAuth } from "google-auth-library";

/**
 * Custom ADK LLM implementation that routes requests through the Firebase Gemini REST API.
 * This ensures compatibility with "Vertex AI for Firebase" enabled projects.
 * Supports both API Key and Bearer Token (ADC) authentication.
 */
export class FirebaseGemini extends BaseLlm {
  constructor({ model, apiKey, projectId, location = "us-central1" }) {
    super({ model: model || "gemini-2.5-flash" });

    // Protection for container environments: if environment variables point to local paths
    // We only apply this in Cloud Run (K_SERVICE is set) or similar managed environments.
    // Locally on Google machines, these paths are legitimate.
    const isCloudRun = !!process.env.K_SERVICE;

    if (isCloudRun) {
      const adcPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
      if (adcPath && adcPath.startsWith('/usr/local/google') && !adcPath.includes('/app')) {
        console.log(`[FirebaseGemini] Container Protection: Unsetting suspicious local ADC path in Cloud Run: ${adcPath}`);
        delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
      }

      const homePath = process.env.HOME;
      if (homePath && homePath.startsWith('/usr/local/google')) {
        console.log(`[FirebaseGemini] Container Protection: Resetting suspicious HOME path in Cloud Run: ${homePath}`);
        process.env.HOME = '/root'; // Standard container home
      }
    }

    // Log available Project IDs for debugging
    console.log(`[FirebaseGemini] Env Check: GOOGLE_CLOUD_PROJECT=${process.env.GOOGLE_CLOUD_PROJECT}, GCP_PROJECT=${process.env.GCP_PROJECT}, HOME=${process.env.HOME}`);

    this.apiKey = apiKey;
    this.projectId = projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT;
    this.location = location;
    this.auth = new GoogleAuth({
      scopes: "https://www.googleapis.com/auth/cloud-platform"
    });

    if (!this.projectId) {
      console.log("[FirebaseGemini] No projectId found in env, will attempt to auto-detect via ADC/Metadata.");
    }
  }

  /**
   * Fetches the project ID from Application Default Credentials if not provided.
   */
  async _getProjectId() {
    if (this.projectId) return this.projectId;

    // 1. Check environment variables (Fastest)
    const envId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT || process.env.VITE_FIREBASE_PROJECT_ID;
    if (envId) {
      this.projectId = envId;
      console.log(`[FirebaseGemini] Found Project ID via Env: ${this.projectId}`);
      return this.projectId;
    }

    // 2. Try direct Metadata Server call (Cloud Run Standard)
    try {
      const response = await fetch("http://metadata.google.internal/computeMetadata/v1/project/project-id", {
        headers: { "Metadata-Flavor": "Google" }
      });
      if (response.ok) {
        this.projectId = (await response.text()).trim();
        console.log(`[FirebaseGemini] Found Project ID via Metadata Server: ${this.projectId}`);
        return this.projectId;
      }
    } catch (e) {
      console.log(`[FirebaseGemini] Metadata Server not available: ${e.message}`);
    }

    // 3. Fallback to auth library (Local development / ADC)
    try {
      this.projectId = await this.auth.getProjectId();
      console.log(`[FirebaseGemini] Found Project ID via ADC Library: ${this.projectId}`);
      return this.projectId;
    } catch (error) {
      console.error(`[FirebaseGemini] All Project ID detection methods failed: ${error.message}`);
      return null;
    }
  }

  /**
   * Fetches an access token from Application Default Credentials.
   */
  async _getAccessToken() {
    // 1. Try standard GoogleAuth library
    try {
      const client = await this.auth.getClient();
      const tokenResponse = await client.getAccessToken();
      if (tokenResponse && tokenResponse.token) {
        return tokenResponse.token;
      }
    } catch (error) {
      console.log(`[FirebaseGemini] GoogleAuth token failed: ${error.message}`);
    }

    // 2. Fallback to direct Metadata Server call (Direct and robust on Cloud Run)
    try {
      const response = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
        headers: { "Metadata-Flavor": "Google" }
      });
      if (response.ok) {
        const data = await response.json();
        if (data && data.access_token) {
          console.log(`[FirebaseGemini] Found Access Token via Metadata Server.`);
          return data.access_token;
        }
      }
    } catch (e) {
      console.log(`[FirebaseGemini] Metadata Token Server not available: ${e.message}`);
    }

    return null;
  }

  /**
   * Generates content using the Firebase Gemini REST API.
   */
  async *generateContentAsync(llmRequest, stream = false) {
    console.log(`[FirebaseGemini] --- START generateContentAsync ---`);
    try {
      console.log(`[FirebaseGemini] Model: ${this.model}, Stream: ${stream}`);

      // Log contents length instead of full request to avoid flooding logs
      console.log(`[FirebaseGemini] llmRequest Contents count: ${llmRequest.contents?.length || 0}`);

      // Auto-detect project ID if needed
      const projectId = await this._getProjectId();
      if (!projectId) {
        yield {
          errorMessage: "Project ID missing and auto-detection failed.",
          errorCode: "CONFIG_ERROR",
          turnComplete: true
        };
        return;
      }

      const method = stream ? "streamGenerateContent" : "generateContent";
      let url = `https://firebaseml.googleapis.com/v1beta/projects/${projectId}/locations/${this.location}/publishers/google/models/${this.model}:${method}`;
      const headers = { "Content-Type": "application/json" };

      // Authentication
      if (this.apiKey) {
        url += `?key=${this.apiKey}`;
      } else {
        const token = await this._getAccessToken();
        if (!token) {
          yield {
            errorMessage: "No API Key provided and failed to fetch Bearer token from ADC.",
            errorCode: "AUTH_ERROR",
            turnComplete: true
          };
          return;
        }
        headers["Authorization"] = `Bearer ${token}`;
      }

      const { systemInstruction, tools, ...generationConfig } = llmRequest.config || {};

      let finalSystemInstruction = systemInstruction || llmRequest.systemInstruction;
      if (finalSystemInstruction && typeof finalSystemInstruction === "string") {
        finalSystemInstruction = { parts: [{ text: finalSystemInstruction }] };
      }

      // Consolidate tools into a single Tool object with multiple function_declarations
      const allDecls = [];
      if (Array.isArray(tools)) {
        for (const t of tools) {
          const toolName = t.name || t.declaration?.name;
          const toolParams = t.parameters || t.declaration?.parameters;
          const decls = t.functionDeclarations || t.function_declarations || t.declaration?.functionDeclarations;

          if (decls && Array.isArray(decls)) {
            allDecls.push(...decls);
          } else if (toolName && toolParams) {
            allDecls.push({
              name: toolName,
              description: t.description || t.declaration?.description || "",
              parameters: toolParams,
              response: t.response || t.declaration?.response
            });
          }
        }
      }

      let finalTools = undefined;
      if (allDecls.length > 0) {
        finalTools = [{ function_declarations: allDecls }];
      }

      const payload = {
        contents: this._toSnakeCase(llmRequest.contents),
        generation_config: this._toSnakeCase(generationConfig),
        system_instruction: this._toSnakeCase(finalSystemInstruction),
        tools: this._toSnakeCase(finalTools)
      };

      // Clean up payload
      if (!payload.system_instruction) delete payload.system_instruction;
      if (!payload.tools) delete payload.tools;
      if (payload.generation_config) {
        if (Object.keys(payload.generation_config).length === 0) delete payload.generation_config;
        else delete payload.generation_config.labels;
      }

      console.log(`[FirebaseGemini] Payload Contents count: ${payload.contents?.length}`);
      console.log(`[FirebaseGemini] System Instruction set: ${!!payload.system_instruction}`);
      console.log(`[FirebaseGemini] Tools count: ${payload.tools?.[0]?.function_declarations?.length || 0}`);

      console.log(`[FirebaseGemini] Fetching URL: ${url}`);
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload)
      });
      console.log(`[FirebaseGemini] Fetch Response Status: ${res.status}`);

      const text = await res.text();
      console.log(`[FirebaseGemini] Raw Response: ${text.substring(0, 500)}`);

      if (!res.ok) {
        console.error(`Firebase Gemini REST Error [${res.status}]: ${text}`);
        yield {
          errorMessage: `Firebase Gemini REST Error [${res.status}]: ${text.substring(0, 200)}`,
          errorCode: "REST_API_ERROR",
          turnComplete: true
        };
        return;
      }

      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        console.error(`[FirebaseGemini] JSON Parse Error: ${e.message}. Raw Text: ${text}`);
        yield {
          errorMessage: `Response was not valid JSON: ${text.substring(0, 100)}`,
          errorCode: "JSON_PARSE_ERROR",
          turnComplete: true
        };
        return;
      }
      console.log(`[FirebaseGemini] Received response from model.`);

      const mapped = this._mapResponse(data);
      if (!stream) {
        mapped.turnComplete = true; // Crucial for non-streaming responses to be picked up by some runners
      }
      yield mapped;

    } catch (err) {
      console.error(`[FirebaseGemini] FATAL ERROR: ${err.message}`);
      console.error(err.stack);
      yield {
        errorMessage: `FirebaseGemini Internal Error: ${err.message}`,
        errorCode: "INTERNAL_ERROR",
        turnComplete: true
      };
    } finally {
      console.log(`[FirebaseGemini] --- END generateContentAsync ---`);
    }
  }

  /**
   * Returns a copy of the object with circular references removed for safe logging.
   */
  _getSafeObject(obj, seen = new WeakSet()) {
    if (obj === null || typeof obj !== "object") return obj;
    if (seen.has(obj)) return "[Circular]";
    seen.add(obj);

    if (Array.isArray(obj)) {
      return obj.map(v => this._getSafeObject(v, seen));
    }

    const safeObj = {};
    for (const key of Object.keys(obj)) {
      try {
        safeObj[key] = this._getSafeObject(obj[key], seen);
      } catch (e) {
        safeObj[key] = `[Error accessing ${key}: ${e.message}]`;
      }
    }
    return safeObj;
  }

  /**
   * Recursively converts object keys from camelCase to snake_case.
   */
  _toSnakeCase(obj) {
    if (Array.isArray(obj)) {
      return obj.map(v => this._toSnakeCase(v));
    } else if (obj !== null && typeof obj === "object") {
      return Object.keys(obj).reduce((acc, key) => {
        const snakeKey = key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
        acc[snakeKey] = this._toSnakeCase(obj[key]);
        return acc;
      }, {});
    }
    return obj;
  }

  _mapResponse(data) {
    if (!data.candidates || data.candidates.length === 0) {
      return {
        errorMessage: "No candidates returned from model.",
        errorCode: "EMPTY_RESPONSE",
        turnComplete: true
      };
    }

    const candidate = data.candidates[0];

    // Normalize content
    let content = candidate.content;
    if (content && content.parts) {
      content.parts = content.parts.map(part => {
        const newPart = {};
        if (part.text !== undefined) newPart.text = part.text;
        if (part.functionCall) newPart.functionCall = part.functionCall;
        return newPart;
      });
    }

    const response = {
      content: content,
      usageMetadata: data.usageMetadata,
      finishReason: candidate.finishReason,
      groundingMetadata: candidate.groundingMetadata
    };

    return response;
  }

  async connect(llmRequest) {
    throw new Error("Live connection not supported in FirebaseGemini.");
  }
}
