import { generateStructuredContent } from "../lib/ai.js";
import { saveLinkSummary, getLinkContexts } from "../lib/firebase.js";

/**
 * Summarizes a web link or article content and saves it to the user's Stash.
 * @param {string} userId - The unique identifier for the user.
 * @param {string} content - The content or URL to summarize.
 */
export async function summarizeLink(userId, content) {
  const prompt = `
    Generate a concise summary and relevant tags for the following web content.
    
    Content: ${content}
    
    Response format: { "summary": "concise summary", "tags": ["tag1", "tag2"] }
  `;

  const response = await generateStructuredContent(prompt);
  const data = JSON.parse(response);

  // Persist to Firestore
  await saveLinkSummary(userId, { ...data, url: content });

  return data;
}

/**
 * Performs a semantic query/search over the user's saved link contents.
 * @param {string} userId - The unique identifier for the user.
 * @param {string} query - The user's question.
 */
export async function semanticStashSearch(userId, query) {
  // Retrieve context from Firestore
  const contexts = await getLinkContexts(userId);

  if (!contexts || contexts.length === 0) {
    return { answer: "No saved links found in your Stash to search from.", sources: [] };
  }

  const prompt = `
    Based on the following saved summaries, answer the user's query.
    
    Summaries: ${JSON.stringify(contexts)}
    Query: ${query}
    
    Response format: { "answer": "detailed answer based on context", "sources": ["matching link titles or tags"] }
  `;

  const response = await generateStructuredContent(prompt);
  return JSON.parse(response);
}
