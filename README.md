# Personal Assistant (ADK Multi-Agent)

A modular multi-agent system powered by **Gemini 2.5 Flash** and **Google ADK (JS/TS)**. It orchestrates specialized agents for **Checkmate** (Intelligent Groceries) and **Stash** (Link Aggregator).

## 🚀 Key Features
- **Intelligent Orchestration**: The primary Assistant agent analyzes user intent and delegates tasks to specialized sub-agents.
- **Checkmate**: Automated grocery list management, recipe ingredient extraction, and meal planning.
- **Stash**: Web link summarization, automated tagging, and semantic search.
- **Persistent Memory**: Sub-agents maintain conversation context and history across turns via a custom session bridge.
- **Zero-Config Architecture**: Powered by Google ADC (Application Default Credentials). No manual API keys required for backend operations.

## 🌉 A2A Bridge & Gemini Enterprise
This project implements a custom production server that natively supports the **Agent-to-Agent (A2A)** protocol for Gemini Enterprise compliance.

### Multi-Agent Interaction
- **CustomAgentTool**: Unlike the default ADK AgentTool, our implementation correctly propagates `userId` from the parent orchestrator to sub-agents.
- **_getDeclaration Pattern**: Robust tool registration that ensures Gemini reliably identifies and utilizes sub-agent tools.
- **Service Persistence**: Sessions and Memory services are persisted across tool calls, enabling multi-turn sub-agent interactions (e.g., categorizing items and then asking "what did I just add?").

### Identity & Security
- **Header-First Extraction**: Prioritizes `x-goog-authenticated-user-email` for definitive user identity in Cloud Run.
- **Multi-User Isolation**: Sessions are strictly scoped by `userId` to prevent data bleeding in shared environments.
- **Hardened Container Protection**: Automatically unsets local development env vars (`HOME`, `ADC`) when running in Cloud Run to prevent project mismatches.

## 🏗 Project Structure
- `src/server.cjs`: custom A2A production server (Express + ADK Runner).
- `src/agents/Assistant.js`: The central orchestrator.
- `src/agents/Checkmate.js`: Grocery specialist.
- `src/agents/Stash.js`: Link management specialist.
- `src/lib/`:
  - `CustomAgentTool.js`: Fixes identity leaks and enables persistent sub-agent memory.
  - `FirebaseGemini.js`: Custom LLM adapter with snake_case conversion and robust tool metadata extraction.
  - `firebase.js`: Firestore persistence with project auto-detection.

## 🧪 Testing & Development

### 1. Local Testing (adk:web)
The recommended way to test is via the ADK Development UI:
```bash
npm run adk:web
```
Access at: `http://localhost:8000`. This uses the `Assistant` agent as the primary entry point.

### 2. A2A Simulation
Verify the production-grade A2A endpoint locally:
```bash
curl -X POST -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"message/send","params":{"conversationId":"test-123","message":"Check my list"},"id":1}' \
  http://localhost:8088/api/agent
```

## 🛠 Setup
1. **Configure ADC**: `gcloud auth application-default login`
2. **Install**: `npm install`
3. **Project Identity**: The system auto-detects your Project ID via ADC or the Metadata Server. Ensure you have the **Firebase ML API** enabled.

## 🚢 Deployment
```bash
npm run deploy
```
Deployed service handles A2A registration and production traffic with full identity propagation.

## 🏢 Gemini Enterprise Setup
To make this agent available in your organization's Gemini Enterprise Web App, follow these registration steps.

### 1. Registration via Console
1.  Navigate to the **Gemini Enterprise Console**.
2.  Select your App -> **Agents** -> **Add agent**.
3.  Choose **Add** on the **"Custom agent via A2A"** card.
4.  Configure the agent:
    *   **Agent Name**: `Personal Assistant`
    *   **Description**: `Intelligent orchestrator for grocery lists and link management.`
    *   **Endpoint URL**: `https://your-service-url.run.app/api/agent`

### 2. Grant IAM Permissions (Critical)
Gemini Enterprise requires explicit permissions to invoke your Cloud Run service.
1.  Identify your **Project Number**.
2.  Grant the following roles to the service agent identity `service-PROJECT_NUMBER@gcp-sa-discoveryengine.iam.gserviceaccount.com`:
    - **Vertex AI User** (Project level)
    - **Vertex AI Viewer** (Project level)
    - **Cloud Run Invoker** (Specifically on the agent's Cloud Run service)

> [!TIP]
> Use the **Agent Card** at `/.well-known/agent.json` to verify that your service metadata is correctly formatted for discovery.
