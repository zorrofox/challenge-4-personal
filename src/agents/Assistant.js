import { LlmAgent } from "@google/adk";
import { CustomAgentTool } from "../lib/CustomAgentTool.js";
import { FirebaseGemini } from "../lib/FirebaseGemini.js";
import { rootAgent as checkmateAgent } from "./Checkmate.js";
import { rootAgent as stashAgent } from "./Stash.js";
import dotenv from "dotenv";

dotenv.config();

const model = new FirebaseGemini({
  model: "gemini-2.5-flash"
});

const checkmateTool = new CustomAgentTool({
  agent: checkmateAgent,
  description: "Handles grocery lists, adding items, and extracting ingredients from recipe URLs. Use this for anything related to food, shopping, or recipes."
});

const stashTool = new CustomAgentTool({
  agent: stashAgent,
  description: "Handles saving links, summarizing web pages, and searching through stashed URLs. Use this for anything related to web content or bookmarked links."
});

const agent = new LlmAgent({
  name: "Assistant",
  model: model,
  instruction: `You are a central orchestrator for a personal assistant system.
  You have access to two specialized sub-agents:
  1. Checkmate: For groceries, food, and recipes.
  2. Stash: For links, web content summaries, and searching saved bookmarks.

  Your job is to:
  - Analyze the user's request.
  - Delegate the task to the appropriate sub-agent using their specific tool.
  - IMPORTANT: When calling a sub-agent tool (like 'Checkmate'), pass the user's FULL raw instruction or detailed intent in the 'request' parameter.
  - Do not summarize the user's request yourself before passing it; let the sub-agent handle the complexity.
  - If a user provides a list of groceries, delegate to Checkmate so it can categorize and save them.
  - If a user asks about their list or meal plan, delegate to Checkmate.
  - Summarize the final outcome for the user based on the sub-agents' responses.`,
  tools: [
    checkmateTool,
    stashTool
  ]
});

export { agent as rootAgent };
