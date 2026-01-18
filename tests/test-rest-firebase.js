import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config();

const PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID;
const API_KEY = process.env.VITE_FIREBASE_API_KEY;
const MODEL = "gemini-2.0-flash";
const LOCATION = "us-central1";

const url = `https://firebaseml.googleapis.com/v1beta/projects/${PROJECT_ID}/locations/${LOCATION}/publishers/google/models/${MODEL}:generateContent?key=${API_KEY}`;

async function test() {
  const payload = {
    contents: [{ role: "user", parts: [{ text: "Say hello" }] }]
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
  } catch (e) {
    console.error(e);
  }
}

test();
