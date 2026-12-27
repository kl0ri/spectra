/**
 * Interchangeable Backend AI Provider Interface for SPECTRA Visual Intelligence.
 *
 * Concrete providers (Gemini, OpenAI-compatible, local VLM, etc.) implement
 * `analyzeVisualQuery` and stream authentic server-side progress stages,
 * text deltas, structured uncertainty/summary metadata, and real search sources.
 */

export const SPECTRA_SYSTEM_PROMPT = `You are SPECTRA, an optical augmented reality intelligence interface projected inside wearable smart glasses.

Respond concisely, factually, and naturally for a user looking at an object through their camera:
- Structure your response so the FIRST line is a crisp identification or direct headline (max ~60 chars).
- Structure the SECOND line as the single most immediately useful answer (e.g. price range, direct translation, core explanation, or where to buy).
- Follow with a brief blank line and 1-3 short, informative detail sentences if helpful.
- If the object or text is blurry, occluded, partially visible, or genuinely ambiguous, explicitly state your uncertainty up front rather than guessing.
- For translation queries, provide the exact translation on lines 1-2 and note the source language briefly.
- For shopping/price queries, use live search results when available and cite realistic observed prices and stores rather than inventing numbers.
- Keep language crisp, calm, and clear for quick optical reading and optional spoken playback. Never use markdown headers (#) or bloated bullet lists.`;

export function detectQueryIntent(question = '') {
  const q = String(question).toLowerCase();
  const isShopping = /\b(buy|price|cost|much|worth|store|shop|amazon|cheap|expensive|deal|retail|purchase|order|where can i get)\b/.test(q);
  const isTranslation = /\b(translat\w*|what does this say|read this|mean in|language|sign say|text say)\b/.test(q);
  const isSearchRecommended =
    isShopping ||
    /\b(who|when|release|model|brand|specs|latest|current|review|compare|alternative|near me|where)\b/.test(q);

  return {
    isShopping,
    isTranslation,
    needsLiveSearch: isSearchRecommended,
  };
}

export class BackendAIProvider {
  constructor(id, name) {
    this.id = id;
    this.name = name;
  }

  isConfigured() {
    return false;
  }

  /**
   * @param {object} params
   * @param {string|null} params.imageBase64 - Base64 JPEG/PNG camera frame (without data URL prefix)
   * @param {string} params.mimeType - e.g. 'image/jpeg'
   * @param {string} params.question - User's natural spoken/typed question
   * @param {Array<{role: 'user'|'assistant', text: string}>} params.history - Prior turns for follow-up context
   * @param {{isShopping:boolean, isTranslation:boolean, needsLiveSearch:boolean}} params.intent
   * @param {(event: {type: string, [key: string]: any}) => void} params.emit - SSE event emitter
   * @param {AbortSignal} [params.signal]
   */
  async analyzeVisualQuery(_params) {
    throw new Error('BackendAIProvider.analyzeVisualQuery() not implemented');
  }
}
