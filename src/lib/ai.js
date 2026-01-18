import dotenv from "dotenv";
import { GoogleAuth } from "google-auth-library";

dotenv.config();
dotenv.config();

const auth = new GoogleAuth({
  scopes: "https://www.googleapis.com/auth/cloud-platform"
});

/**
 * Generates structured content using the Firebase Gemini REST API.
 * @param {string} prompt - The prompt to send to the model.
 * @param {string} response_mime_type - Requested response format (e.g., application/json).
 */
export async function generateStructuredContent(prompt, response_mime_type = "application/json") {
  const LOCATION = "us-central1";
  const MODEL = "gemini-2.5-flash";

  // Auto-detect project ID if missing
  let projectId = process.env.VITE_FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT;

  if (!projectId) {
    // Try Metadata Server (Cloud Run)
    try {
      const resp = await fetch("http://metadata.google.internal/computeMetadata/v1/project/project-id", {
        headers: { "Metadata-Flavor": "Google" }
      });
      if (resp.ok) {
        projectId = (await resp.text()).trim();
        console.log(`[ai.js] Detected project ID via Metadata Server: ${projectId}`);
      }
    } catch (e) {
      // metadata server not available
    }
  }

  if (!projectId) {
    try {
      projectId = await auth.getProjectId();
      console.log(`[ai.js] Auto-detected project ID via ADC: ${projectId}`);
    } catch (error) {
      console.error(`[ai.js] Failed to auto-detect project ID: ${error.message}`);
      throw new Error("Project ID is missing and auto-detection failed.");
    }
  }

  let url = `https://firebaseml.googleapis.com/v1beta/projects/${projectId}/locations/${LOCATION}/publishers/google/models/${MODEL}:generateContent`;
  const headers = { "Content-Type": "application/json" };

  let token = null;

  if (process.env.VITE_FIREBASE_API_KEY) {
    url += `?key=${process.env.VITE_FIREBASE_API_KEY}`;
  } else {
    // Container Protection: Unset suspicious local ADC path if it leaks into container
    const adcPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (adcPath && adcPath.startsWith('/usr/local/google') && !adcPath.includes('/app')) {
      console.log(`[ai.js] Container Protection: Unsetting suspicious local ADC path: ${adcPath}`);
      delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    }

    // 1. Try standard GoogleAuth library
    try {
      const client = await auth.getClient();
      const tokenResponse = await client.getAccessToken();
      if (tokenResponse && tokenResponse.token) {
        token = tokenResponse.token;
      }
    } catch (error) {
      console.log(`[ai.js] GoogleAuth token failed: ${error.message}`);
    }

    // 2. Fallback to direct Metadata Server call (Cloud Run Standard)
    if (!token) {
      try {
        const response = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", {
          headers: { "Metadata-Flavor": "Google" }
        });
        if (response.ok) {
          const data = await response.json();
          if (data && data.access_token) {
            token = data.access_token;
            console.log(`[ai.js] Found Access Token via Metadata Server.`);
          }
        }
      } catch (e) {
        // metadata server not available
      }
    }

    if (!token) {
      console.error(`[ai.js] All authentication methods failed.`);
      throw new Error("Failed to get access token from ADC or Metadata Server.");
    }

    headers["Authorization"] = `Bearer ${token}`;
  }

  console.log(`[ai.js] Calling Firebase Gemini REST API for project: ${projectId}`);

  // Note: Firebase ML REST API requires snake_case for generation_config and response_mime_type
  const payload = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generation_config: {
      response_mime_type: response_mime_type,
    },
  };

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });

  const text = await res.text();
  console.log(`[ai.js] Raw Response: ${text.substring(0, 500)}`);

  if (!res.ok) {
    console.error(`[ai.js] REST Error: ${text}`);
    throw new Error(`Firebase Gemini REST Error [${res.status}]: ${text}`);
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    console.error(`[ai.js] JSON Parse Error: ${e.message}. Raw Text: ${text}`);
    throw new Error(`Response was not valid JSON: ${text.substring(0, 100)}`);
  }
  if (!data.candidates || data.candidates.length === 0) {
    throw new Error("No candidates returned from model.");
  }

  return data.candidates[0].content.parts[0].text;
}
