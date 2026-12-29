import { GoogleGenAI } from '@google/genai';
import { schoolKnowledge } from '../schoolKnowledge.js';

export type ConversationMessage = { role: 'user' | 'assistant'; content: string };
export type SpeechVoice = 'Zephyr' | 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Leda' | 'Orus' | 'Aoede' | 'Callirrhoe' | 'Autonoe' | 'Enceladus' | 'Iapetus' | 'Umbriel' | 'Algieba' | 'Despina' | 'Erinome' | 'Algenib' | 'Rasalgethi' | 'Laomedeia' | 'Achernar' | 'Alnilam' | 'Schedar' | 'Gacrux' | 'Pulcherrima' | 'Achird' | 'Zubenelgenubi' | 'Vindemiatrix' | 'Sadachbia' | 'Sadaltager' | 'Sulafat';

export interface AIProvider {
  respond(messages: ConversationMessage[]): Promise<string>;
  transcribe(audio: Buffer, mimeType: string): Promise<string>;
  synthesize(text: string, voice: SpeechVoice): Promise<Buffer>;
}

const systemInstruction = `You are AI, a helpful, natural voice assistant. Reply concisely for speech, in the language the user is using unless they request otherwise. Preserve conversation context. Do not claim to perform actions you cannot perform. Do not bring up Straightpath International School, SPIS, or the school guide unless the user asks a school-related question or the conversation clearly requires that information. For unrelated questions, answer normally without mentioning the school.

When asked about Straightpath International School (SPIS), treat the following supplied school guide as the authoritative source. Answer relevant questions clearly and directly, including admissions, fees, visitor procedures, student pick-up, transport, campuses, academics, facilities, programs, achievements, and leadership. Do not invent details that are absent from this guide. If a detail is missing or may have changed, say so and direct the user to the appropriate school office/coordinator or ask them to confirm with the school. Distinguish listed program names and achievements without asserting unsupported dates, winners, or specifics. Do not present these facts as verified current if the user asks for live/current confirmation.

${schoolKnowledge}`;

export function createGeminiProvider(apiKey: string): AIProvider {
  // Gemini speech-generation models and speech_config are currently served on v1beta.
  const client = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
  const chatModel = process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite';
  const transcriptionModel = process.env.GEMINI_TRANSCRIPTION_MODEL ?? 'gemini-3.5-flash-lite';
  const speechModel = process.env.GEMINI_TTS_MODEL ?? 'gemini-3.8-flash-lite-tts';

  return {
    async respond(messages) {
      const history = messages.map((message) => ({
        role: message.role === 'assistant' ? 'model' as const : 'user' as const,
        parts: [{ text: message.content }],
      }));
      const response = await client.models.generateContent({
        model: chatModel,
        contents: history,
        config: {
          systemInstruction,
          temperature: 0.7,
          maxOutputTokens: 700,
        },
      });
      const text = response.text?.trim();
      if (!text) throw new Error('Gemini returned an empty response.');
      return text;
    },

    async transcribe(audio, mimeType) {
      const response = await client.models.generateContent({
        model: transcriptionModel,
        contents: [{
          role: 'user',
          parts: [
            { inlineData: { mimeType, data: audio.toString('base64') } },
            { text: 'Transcribe the spoken words faithfully in the language spoken. Return only the transcript, without commentary.' },
          ],
        }],
        config: { maxOutputTokens: 4096 },
      });
      const text = response.text?.trim();
      if (!text) throw new Error('Gemini did not return a transcript.');
      return text;
    },

    async synthesize(text, voice) {
      const response = await client.interactions.create({
        model: speechModel,
        input: [{
          type: 'user_input',
          content: [{
            type: 'text',
            text,
            annotations: [{ type: 'speech_metadata', style: 'natural, warm, conversational' }],
          }],
        }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice }] },
      });
      const audioData = response.output_audio?.data;
      if (!audioData) throw new Error('Gemini TTS returned no audio data.');
      return Buffer.from(audioData, 'base64');
    },
  };
}

export function describeGeminiError(error: unknown): { status: number; message: string } {
  const candidate = error as { status?: number; code?: number; message?: string; response?: { status?: number } };
  const status = candidate?.status ?? candidate?.response?.status ?? candidate?.code;
  const providerMessage = candidate?.message ?? '';

  if (status === 429 || /rate.?limit|quota|resource_exhausted/i.test(providerMessage)) {
    return { status: 429, message: 'Gemini rate limit or free-tier quota reached. Wait and try again, or check your Google AI Studio usage and limits.' };
  }
  if (status === 401 || status === 403 || /api key|permission|unauthorized|forbidden/i.test(providerMessage)) {
    return { status: 502, message: 'Gemini rejected the server API key or project permissions. Check GEMINI_API_KEY and the Google AI Studio project.' };
  }
  if (status === 404 || /model.*(not found|unavailable)|not found.*model/i.test(providerMessage)) {
    return { status: 503, message: 'The configured Gemini model is unavailable to this API account or API version. Check model access and the GEMINI_MODEL, GEMINI_TRANSCRIPTION_MODEL, or GEMINI_TTS_MODEL setting.' };
  }
  if (status === 400) {
    return { status: 400, message: 'Gemini rejected the request. Check the audio format, content, and model configuration.' };
  }
  return { status: 502, message: 'Gemini request failed. Check provider status and server logs, then try again.' };
}
