import { LlmAgent, FunctionTool } from "@google/adk";
import { FirebaseGemini } from "../lib/FirebaseGemini.js";
import { breakdownGroceryTasks, extractRecipeIngredients, generateMealPlanAndList, fetchCurrentGroceryList } from "../tools/grocery.js";
import dotenv from "dotenv";

dotenv.config();
dotenv.config();

const model = new FirebaseGemini({
  model: "gemini-2.5-flash"
});

const breakdownGroceryTasksTool = new FunctionTool({
  name: "breakdownGroceryTasks",
  description: "Breaks down a raw grocery list into structured items and categories. Use this when the user provides a list of groceries or items they need.",
  parameters: {
    type: "object",
    properties: {
      input: { type: "string", description: "The raw text of the grocery list or items." }
    },
    required: ["input"]
  },
  execute: async ({ input }, tool_context) => {
    return await breakdownGroceryTasks(tool_context.invocationContext.userId, input);
  }
});

const extractRecipeIngredientsTool = new FunctionTool({
  name: "extractRecipeIngredients",
  description: "Extracts ingredients from a recipe URL and adds them to the grocery list. Use this when the user shares a recipe link.",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "The URL of the recipe to extract ingredients from." }
    },
    required: ["url"]
  },
  execute: async ({ url }, tool_context) => {
    return await extractRecipeIngredients(tool_context.invocationContext.userId, url);
  }
});

const generateMealPlanTool = new FunctionTool({
  name: "generateMealPlan",
  description: "Generates a weekly meal plan and a corresponding shopping list based on user preferences. Use this when the user asks for meal ideas, weekly plans, or 'dinner for two' style requests.",
  parameters: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "The user request for meal planning (e.g., 'healthy dinners for two', 'low carb week')." }
    },
    required: ["prompt"]
  },
  execute: async ({ prompt }, tool_context) => {
    return await generateMealPlanAndList(tool_context.invocationContext.userId, prompt);
  }
});

const fetchCurrentGroceryListTool = new FunctionTool({
  name: "fetchCurrentGroceryList",
  description: "Fetches the user's current grocery shopping list from the database. Use this when the user asks 'What's on my list?', 'Show my grocery list', or similar queries.",
  parameters: {
    type: "object",
    properties: {},
    required: []
  },
  execute: async (_, tool_context) => {
    return await fetchCurrentGroceryList(tool_context.invocationContext.userId);
  }
});

const agent = new LlmAgent({
  name: "Checkmate",
  model: model,
  instruction: `You are a grocery and meal planning expert. 
  Your primary goal is to help users manage their specialized shopping lists and meal plans.
  - ALWAYS use the 'breakdownGroceryTasks' tool when a user provides items or a list, so they can be categorized and saved.
  - ALWAYS use the 'fetchCurrentGroceryList' tool when a user asks about their list.
  - When a tool returns data, summarize it clearly for the user, highlighting the categories.`,
  tools: [
    breakdownGroceryTasksTool,
    extractRecipeIngredientsTool,
    generateMealPlanTool,
    fetchCurrentGroceryListTool
  ]
});

export { agent as rootAgent };
