import { Runner, InMemorySessionService } from "@google/adk";
import { rootAgent as assistantAgent } from "./agents/Assistant.js";
import dotenv from "dotenv";

dotenv.config();
dotenv.config();

const sessionService = new InMemorySessionService();
const runner = new Runner({
  appName: "Personal Assistant",
  agent: assistantAgent,
  sessionService: sessionService
});

async function runTest() {
  const userId = "test-user-123";
  const sessionId = "test-session-456";

  console.log("Creating session...");
  await sessionService.createSession({
    appName: "Personal Assistant",
    userId: userId,
    sessionId: sessionId
  });

  console.log("--- Testing Checkmate: Grocery Breakdown ---");
  const groceryInput = "I need milk, eggs, bread, and some chicken for dinner tomorrow.";
  const groceryEvents = runner.runAsync({
    userId,
    sessionId,
    newMessage: { role: "user", parts: [{ text: groceryInput }] }
  });

  for await (const event of groceryEvents) {
    if (event.response) {
      console.log("Assistant response:", JSON.stringify(event.response, null, 2));
    } else if (event.functionCalls) {
      console.log("Function Calls:", JSON.stringify(event.functionCalls, null, 2));
    } else if (event.functionResponses) {
      console.log("Function Responses:", JSON.stringify(event.functionResponses, null, 2));
    }
  }

  console.log("\n--- Testing Stash: Summarize Link ---");
  const linkInput = "Can you summarize this for me? https://en.wikipedia.org/wiki/Artificial_intelligence";
  const linkEvents = runner.runAsync({
    userId,
    sessionId,
    newMessage: { role: "user", parts: [{ text: linkInput }] }
  });

  for await (const event of linkEvents) {
    if (event.response) {
      console.log("Assistant response:", JSON.stringify(event.response, null, 2));
    } else if (event.functionCalls) {
      console.log("Function Calls:", JSON.stringify(event.functionCalls, null, 2));
    } else if (event.functionResponses) {
      console.log("Function Responses:", JSON.stringify(event.functionResponses, null, 2));
    }
  }
}

runTest().catch(console.error);
