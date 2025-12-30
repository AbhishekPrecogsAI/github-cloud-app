import { GoogleGenerativeAI } from "@google/generative-ai";

const GEMINI_API_KEY="AIzaSyDNdjWlQc3lIBCmQ400suUXNym9Qwb0suU";

const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);

export async function scanWithGemini(code, repoUrl, filePath) {
  const model = genAI.getGenerativeModel({
    model: "gemini-3-flash-preview"
  });

  const prompt = `
SYSTEM:
You are an automated secure code review engine used in CI pipelines.

STRICT RULES:
- Analyze ONLY the provided code.
- Report ONLY real, exploitable security vulnerabilities.
- NO style issues, NO best practices, NO refactors.
- If unsure, DO NOT report.
- Output MUST be valid JSON.
- NO markdown.
- NO extra text.

SEVERITY RULES:
- CRITICAL / HIGH only if clearly exploitable.
- Otherwise use MEDIUM or LOW.

OUTPUT JSON SCHEMA:
{
  "vulnerabilities": [
    {
      "id": "VULN-001",
      "title": "Short vulnerability title",
      "severity": "CRITICAL | HIGH | MEDIUM | LOW",
      "file": "${filePath}",
      "line": 0,
      "description": "What is wrong",
      "attack_scenario": "How it can be exploited",
      "impact": "What attacker gains",
      "recommendation": "How to fix",
      "confidence": 0.0
    }
  ]
}

Repository: ${repoUrl}
File: ${filePath}

CODE:
${code}
`;

  const result = await model.generateContent(prompt);
  const text = result.response.text();

  const clean = text
    .replace(/```json/g, "")
    .replace(/```/g, "")
    .trim();

  try {
    return JSON.parse(clean);
  } catch {
    console.error("❌ Gemini JSON parse failed:", clean);
    return { vulnerabilities: [] };
  }
}
