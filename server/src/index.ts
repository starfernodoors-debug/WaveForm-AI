import dotenv from 'dotenv';
import cors from 'cors';
import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { createGeminiProvider, describeGeminiError, type SpeechVoice } from './providers/gemini.js';

if (!process.env.VERCEL) dotenv.config({ path: process.env.ENV_FILE ?? '../.env' });

const app = express();
const origin = process.env.CLIENT_ORIGIN ?? 'http://localhost:5173';
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });
const provider = process.env.GEMINI_API_KEY ? createGeminiProvider(process.env.GEMINI_API_KEY) : null;

app.use(cors({ origin }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ configured: Boolean(provider), provider: 'Gemini' });
});

const conversationSchema = z.object({
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(12000) })).min(1).max(40),
});

app.post('/api/conversation', async (req, res) => {
  if (!provider) return res.status(503).json({ error: 'AI is not configured. Add GEMINI_API_KEY to the project root .env file, then restart the server.' });
  const parsed = conversationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Conversation request is invalid.' });
  try {
    const text = await provider.respond(parsed.data.messages);
    return res.json({ text });
  } catch (error) {
    console.error('Conversation provider error:', error);
    const message = error instanceof Error ? error.message : 'AI provider request failed.';
    const failure = describeGeminiError(error);
    return res.status(failure.status).json({ error: failure.message || message });
  }
});

app.post('/api/transcribe', upload.single('audio'), async (req, res) => {
  if (!provider) return res.status(503).json({ error: 'Speech transcription is not configured. Add GEMINI_API_KEY to the project root .env file.' });
  if (!req.file) return res.status(400).json({ error: 'No audio recording was supplied.' });
  try {
    const text = await provider.transcribe(req.file.buffer, req.file.mimetype || 'audio/webm');
    return res.json({ text });
  } catch (error) {
    console.error('Transcription provider error:', error);
    const message = error instanceof Error ? error.message : 'Speech transcription failed.';
    const failure = describeGeminiError(error);
    return res.status(failure.status).json({ error: failure.message || message });
  }
});

const speechSchema = z.object({ text: z.string().min(1).max(4000), voice: z.enum(['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat']).default('Kore') });
app.post('/api/speech', async (req, res) => {
  if (!provider) return res.status(503).json({ error: 'Speech synthesis is not configured. Add GEMINI_API_KEY to the project root .env file.' });
  const parsed = speechSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Speech request is invalid.' });
  try {
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'no-store');
    const bytes = await provider.synthesize(parsed.data.text, parsed.data.voice as SpeechVoice);
    return res.send(bytes);
  } catch (error) {
    console.error('Speech provider error:', error);
    const message = error instanceof Error ? error.message : 'Speech synthesis failed.';
    const failure = describeGeminiError(error);
    return res.status(failure.status).json({ error: failure.message || message });
  }
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'Recording is too large for serverless transcription. Speak in shorter turns or use browser speech recognition if available.' });
  }
  console.error('Unhandled API error:', error);
  return res.status(500).json({ error: 'The API could not process this request.' });
});

export default app;
