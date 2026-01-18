import { generateStructuredContent } from "../lib/ai.js";
import { saveGroceryList, saveMealPlan, getGroceryList } from "../lib/firebase.js";

/**
 * Breaks down a grocery list or requirement into structured tasks/items and saves them.
 * @param {string} userId - The unique identifier for the user.
 * @param {string} input - The raw grocery list or request.
 */
export async function breakdownGroceryTasks(userId, input) {
  const prompt = `
    Break down the following grocery list or request into a structured JSON list of items.
    Map each item to its potential aisle/category (e.g., Produce, Dairy, Meat, Pantry, etc.).
    
    Input: ${input}
    
    Response format: { "items": [{ "name": "item name", "category": "aisle", "quantity": "amount if specified" }] }
  `;

  const response = await generateStructuredContent(prompt);
  const data = JSON.parse(response);

  // Persist to Firestore
  if (data.items && data.items.length > 0) {
    await saveGroceryList(userId, data.items);
  }

  return data;
}

/**
 * Extracts ingredients from a recipe source and adds them to the user's shopping list.
 * @param {string} userId - The unique identifier for the user.
 * @param {string} source - The recipe source.
 */
export async function extractRecipeIngredients(userId, source) {
  const prompt = `
    Extract all ingredients from the following recipe source and return them in a structured JSON list.
    
    Source: ${source}
    
    Response format: { "ingredients": [{ "name": "ingredient", "amount": "quantity" }] }
  `;

  const response = await generateStructuredContent(prompt);
  const data = JSON.parse(response);

  // Persist to Firestore as grocery items
  if (data.ingredients && data.ingredients.length > 0) {
    const items = data.ingredients.map(ing => ({
      name: ing.name,
      category: "Recipe Ingredient",
      quantity: ing.amount
    }));
    await saveGroceryList(userId, items);
  }

  return data;
}
/**
 * Generates a weekly meal plan and extracts a consolidated shopping list.
 * @param {string} userId - The unique identifier for the user.
 * @param {string} prompt - The meal planning request.
 */
export async function generateMealPlanAndList(userId, prompt) {
  const aiPrompt = `
    Generate a weekly meal plan (Monday-Sunday) based on the user's request.
    For each meal, provide the name and most important ingredients.
    Then, consolidate all required ingredients into a single shopping list grouped by aisle/category.
    
    User Request: ${prompt}
    
    Response format: {
      "mealPlan": [
        { "day": "Monday", "meals": [{ "type": "Dinner", "name": "Dish Name", "ingredients": ["ing1", "ing2"] }] }
      ],
      "shoppingList": [
        { "name": "item", "category": "aisle", "quantity": "amount" }
      ]
    }
  `;

  const response = await generateStructuredContent(aiPrompt);
  const data = JSON.parse(response);

  // Persist both meal plan and shopping list to Firestore
  if (data.mealPlan && data.shoppingList) {
    await saveMealPlan(userId, data);
    // Also add to grocery list for visibility
    await saveGroceryList(userId, data.shoppingList);
  }

  return data;
}

/**
 * Fetches the current grocery list for the user.
 * @param {string} userId - The unique identifier for the user.
 */
export async function fetchCurrentGroceryList(userId) {
  const items = await getGroceryList(userId);
  return { items };
}
