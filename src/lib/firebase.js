import admin from "firebase-admin";
import dotenv from "dotenv";

dotenv.config();
dotenv.config();

// Container Protection: Unset suspicious local ADC path if it leaks into container
const adcPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (adcPath && adcPath.startsWith('/usr/local/google') && !adcPath.includes('/app')) {
  console.log(`[Firebase] Container Protection: Unsetting suspicious local ADC path: ${adcPath}`);
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.applicationDefault()
  });
  console.log(`[Firebase] Initialized with Project ID: ${admin.app().options.projectId || 'Auto-detect'}`);
}

const db = admin.firestore();

/**
 * Saves or updates a grocery list for a user.
 * @param {string} userId - The unique identifier for the user.
 * @param {Array} items - The list of items to save.
 */
export async function saveGroceryList(userId, items) {
  try {
    const existingItems = await getGroceryList(userId);

    // Merge and de-duplicate by name (case-insensitive)
    const itemMap = new Map();
    existingItems.forEach(item => itemMap.set(item.name.toLowerCase(), item));
    items.forEach(item => {
      const key = item.name.toLowerCase();
      if (itemMap.has(key)) {
        // Update quantity if specified, or keep existing
        const existing = itemMap.get(key);
        itemMap.set(key, { ...existing, quantity: item.quantity || existing.quantity });
      } else {
        itemMap.set(key, item);
      }
    });

    const combinedItems = Array.from(itemMap.values());
    const userDoc = db.collection("users").doc(userId);
    await userDoc.collection("groceryLists").add({
      items: combinedItems,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    console.log(`[Firebase] Grocery list updated for user: ${userId} (${combinedItems.length} items total)`);
  } catch (error) {
    console.error(`[Firebase Error] Failed to update grocery list: ${error.message}`);
  }
}

/**
 * Retrieves the most recent grocery list for a user.
 * @param {string} userId - The unique identifier for the user.
 */
export async function getGroceryList(userId) {
  try {
    const snapshot = await db.collection("users").doc(userId).collection("groceryLists")
      .orderBy("createdAt", "desc")
      .limit(1)
      .get();

    if (snapshot.empty) return [];
    return snapshot.docs[0].data().items || [];
  } catch (error) {
    console.error(`[Firebase Error] Failed to get grocery list: ${error.message}`);
    return [];
  }
}

/**
 * Saves a link summary for a user.
 * @param {string} userId - The unique identifier for the user.
 * @param {Object} summaryData - The summary and tags for the link.
 */
export async function saveLinkSummary(userId, summaryData) {
  try {
    const userDoc = db.collection("users").doc(userId);
    await userDoc.collection("stash").add({
      ...summaryData,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    console.log(`[Firebase] Link summary saved for user: ${userId}`);
  } catch (error) {
    console.error(`[Firebase Error] Failed to save link summary: ${error.message}`);
    // Non-blocking error for local testing
  }
}

/**
 * Retrieves saved link summaries for a user to provide context for AI search.
 * @param {string} userId - The unique identifier for the user.
 */
export async function getLinkContexts(userId) {
  try {
    const snapshot = await db.collection("users").doc(userId).collection("stash").limit(10).get();
    return snapshot.docs.map(doc => doc.data());
  } catch (error) {
    console.error(`[Firebase Error] Failed to get link contexts: ${error.message}`);
    return [];
  }
}
/**
 * Saves a generated meal plan for a user.
 * @param {string} userId - The unique identifier for the user.
 * @param {Object} mealPlanData - The meal plan and corresponding grocery list.
 */
export async function saveMealPlan(userId, mealPlanData) {
  try {
    const userDoc = db.collection("users").doc(userId);
    await userDoc.collection("mealPlans").add({
      ...mealPlanData,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    console.log(`[Firebase] Meal plan saved for user: ${userId}`);
  } catch (error) {
    console.error(`[Firebase Error] Failed to save meal plan: ${error.message}`);
    // Non-blocking error for local testing
  }
}
