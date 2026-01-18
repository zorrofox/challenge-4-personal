import { LlmAgent, FunctionTool } from "@google/adk";
import { FirebaseGemini } from "../lib/FirebaseGemini.js";
import { summarizeLink, semanticStashSearch } from "../tools/stash.js";
import dotenv from "dotenv";

dotenv.config();
dotenv.config();

const model = new FirebaseGemini({
  model: "gemini-2.5-flash"
});

const summarizeLinkTool = new FunctionTool({
  name: "summarizeLink",
  description: "Summarizes a web link and saves it to Stash. Use this when the user wants to save or summarize a link.",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "The URL to summarize and stash." }
    },
    required: ["url"]
  },
  execute: async ({ url }, tool_context) => {
    return await summarizeLink(tool_context.invocationContext.userId, url);
  }
});

const semanticStashSearchTool = new FunctionTool({
  name: "semanticStashSearch",
  description: "Searches the user's stashed links using natural language. Use this when the user asks about something they saved on Stash.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "The natural language search query." }
    },
    required: ["query"]
  },
  execute: async ({ query }, tool_context) => {
    return await semanticStashSearch(tool_context.invocationContext.userId, query);
  }
});

const agent = new LlmAgent({
  name: "Stash",
  model: model,
  instruction: `You are a link aggregation and knowledge management expert.
  You help users save and summarize web links, and answer questions about their saved content.
  When a tool returns data, it means the operation was successful. Provide the summary or search results to the user.`,
  tools: [
    summarizeLinkTool,
    semanticStashSearchTool
  ]
});

export { agent as rootAgent };
