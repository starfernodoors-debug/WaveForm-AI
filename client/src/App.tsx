import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { Activity, AudioLines, Captions, Check, CircleHelp, Languages, Mic, Settings2, ShieldCheck, Sparkles, Square, Trash2, Volume2, X } from 'lucide-react';

type VoiceState = 'INITIALIZING' | 'READY' | 'LISTENING' | 'THINKING' | 'TALKING' | 'INTERRUPTED' | 'ERROR';
type Message = { role: 'user' | 'assistant'; content: string; time: number };
type SpeechResult = { transcript: string };
type SpeechEvent = Event & { resultIndex: number; results: ArrayLike<ArrayLike<SpeechResult> & { isFinal: boolean }> };
type Recognition = EventTarget & { lang: string; continuous: boolean; interimResults: boolean; onresult: ((event: SpeechEvent) => void) | null; onend: (() => void) | null; onerror: ((event: Event & { error?: string }) => void) | null; start(): void; stop(): void; abort(): void };
type RecognitionWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const languages = [
  ['en-US', 'English'], ['ml-IN', 'Malayalam'], ['hi-IN', 'Hindi'], ['ar-SA', 'Arabic'], ['es-ES', 'Spanish'], ['fr-FR', 'French'], ['de-DE', 'German'], ['ja-JP', 'Japanese'], ['pt-BR', 'Portuguese'], ['it-IT', 'Italian'], ['ko-KR', 'Korean'], ['zh-CN', 'Chinese'],
];
const voices = ['Kore', 'Puck', 'Zephyr', 'Charon', 'Fenrir', 'Leda', 'Aoede', 'Orus', 'Callirrhoe'];
const colors: Record<VoiceState, string> = { INITIALIZING: '#35dfff', READY: '#35dfff', LISTENING: '#39f5a1', THINKING: '#b58aff', TALKING: '#ff985c', INTERRUPTED: '#ff985c', ERROR: '#ff6b78' };
const labels: Record<VoiceState, string> = { INITIALIZING: 'INITIALIZING', READY: 'AI IS READY', LISTENING: 'AI IS LISTENING', THINKING: 'AI IS THINKING', TALKING: 'AI IS SPEAKING', INTERRUPTED: 'INTERRUPTED', ERROR: 'CONNECTION ISSUE' };

async function recordingToWav(recording: Blob, context: AudioContext): Promise<Blob> {
  const audio = await context.decodeAudioData(await recording.arrayBuffer());
  const samples = audio.length;
  const wav = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(wav);
  const writeText = (offset: number, value: string) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  writeText(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); writeText(8, 'WAVE');
  writeText(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, audio.sampleRate, true); view.setUint32(28, audio.sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeText(36, 'data'); view.setUint32(40, samples * 2, true);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel));
  for (let i = 0; i < samples; i += 1) {
    const mixed = channels.reduce((sum, channel) => sum + channel[i], 0) / channels.length;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, mixed)) * (mixed < 0 ? 32768 : 32767), true);
  }
  return new Blob([wav], { type: 'audio/wav' });
}

export default function App() {
  const [state, setState] = useState<VoiceState>('INITIALIZING');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [interim, setInterim] = useState('');
  const [aiCaption, setAiCaption] = useState('');
  const [captions, setCaptions] = useState(true);
  const [fontSize, setFontSize] = useState(18);
  const [captionPosition, setCaptionPosition] = useState<'lower' | 'center'>('lower');
  const [language, setLanguage] = useState('en-US');
  const [voice, setVoice] = useState('Kore');
  const [sensitivity, setSensitivity] = useState(42);
  const [wakePhrase, setWakePhrase] = useState(() => window.localStorage.getItem('waveform-wake-phrase') || 'Hey AI');
  const [wakeEnabled, setWakeEnabled] = useState(() => window.localStorage.getItem('waveform-wake-enabled') === 'true');
  const [panel, setPanel] = useState<'settings' | 'history' | null>(null);
  const [error, setError] = useState('');
  const [muted, setMuted] = useState(false);
  const [listening, setListening] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const audioAnalyserRef = useRef<AnalyserNode | null>(null);
  const playbackSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const playbackRef = useRef<HTMLAudioElement | null>(null);
  const generationRef = useRef(0);
  const activeRef = useRef(false);
  const stateRef = useRef(state);
  const silenceRef = useRef({ lastVoice: Date.now(), started: false });
  const messagesRef = useRef(messages);
  const voiceRef = useRef(voice);
  const languageRef = useRef(language);
  const mutedRef = useRef(muted);
  const sensitivityRef = useRef(sensitivity);
  const wakePhraseRef = useRef(wakePhrase);
  const wakeEnabledRef = useRef(wakeEnabled);
  const wakePendingRef = useRef(false);

  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => { voiceRef.current = voice; }, [voice]);
  useEffect(() => { languageRef.current = language; }, [language]);
  useEffect(() => { mutedRef.current = muted; }, [muted]);
  useEffect(() => { sensitivityRef.current = sensitivity; }, [sensitivity]);
  useEffect(() => { wakePhraseRef.current = wakePhrase; window.localStorage.setItem('waveform-wake-phrase', wakePhrase); }, [wakePhrase]);

  useEffect(() => {
    fetch('/api/health').then((r) => r.json()).then((data: { configured: boolean }) => { setConfigured(data.configured); stateRef.current = 'READY'; setState('READY'); }).catch(() => { setConfigured(false); fail('Cannot reach the voice service. Start the backend and refresh.'); });
  }, []);

  const addMessage = useCallback((role: Message['role'], content: string) => {
    const next = [...messagesRef.current, { role, content, time: Date.now() }];
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const speak = useCallback(async (text: string, generation: number) => {
    setInterim('');
    try {
      const response = await fetch('/api/speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice: voiceRef.current }) });
      if (!response.ok) throw new Error((await response.json() as { error?: string }).error ?? 'Speech generation failed.');
      const url = URL.createObjectURL(await response.blob());
      if (generation !== generationRef.current) { URL.revokeObjectURL(url); return; }
      const audio = new Audio(url);
      playbackRef.current = audio;
      const context = audioContextRef.current ?? new AudioContext();
      audioContextRef.current = context;
      if (context.state === 'suspended') await context.resume();
      const source = context.createMediaElementSource(audio);
      playbackSourceRef.current = source;
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      analyser.connect(context.destination);
      audioAnalyserRef.current = analyser;
      const words = text.trim().split(' ').filter(Boolean);
      const phrases: string[] = [];
      for (let i = 0; i < words.length; i += 6) phrases.push(words.slice(i, i + 6).join(' '));
      audio.ontimeupdate = () => {
        if (audio.duration && Number.isFinite(audio.duration)) {
          const visible = Math.min(phrases.length, Math.max(1, Math.ceil((audio.currentTime / audio.duration) * phrases.length)));
          setAiCaption(phrases.slice(0, visible).join(' '));
        }
      };
      audio.onended = () => {
        URL.revokeObjectURL(url);
        source.disconnect();
        analyser.disconnect();
        playbackSourceRef.current = null;
        audioAnalyserRef.current = null;
        setAiCaption('');
        if (generation === generationRef.current) {
          if (activeRef.current) startRecognition();
          else { stateRef.current = 'READY'; setState('READY'); }
        }
      };
      audio.onerror = () => { URL.revokeObjectURL(url); if (generation === generationRef.current) fail('Audio playback failed. Check your output device and try again.'); };
      stateRef.current = 'TALKING';
      setState('TALKING');
      setAiCaption(phrases[0]);
      await audio.play();
    } catch (e) {
      if (generation === generationRef.current) fail(e instanceof Error ? e.message : 'Speech playback failed.');
    }
  }, []);

  const respond = useCallback(async (text: string) => {
    const content = text.trim();
    if (!content) return;
    const generation = ++generationRef.current;
    setInterim('');
    addMessage('user', content);
    stateRef.current = 'THINKING';
    setState('THINKING');
    setError('');
    try {
      const history = messagesRef.current.slice(-30).map(({ role, content: message }) => ({ role, content: message }));
      const response = await fetch('/api/conversation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: history }) });
      const data = await response.json() as { text?: string; error?: string };
      if (!response.ok) throw new Error(data.error ?? 'The AI request failed.');
      if (generation !== generationRef.current) return;
      if (!data.text) throw new Error('The AI returned an empty response.');
      addMessage('assistant', data.text);
      await speak(data.text, generation);
    } catch (e) {
      if (generation === generationRef.current) fail(e instanceof Error ? e.message : 'The AI request failed.');
    }
  }, [addMessage, speak]);

  const processRecognizedSpeech = useCallback((text: string) => {
    setInterim('');
    const phrase = wakePhraseRef.current.trim().toLocaleLowerCase();
    if (!wakeEnabledRef.current) { void respond(text); return; }
    if (!phrase) return;
    if (wakePendingRef.current) {
      wakePendingRef.current = false;
      void respond(text);
      return;
    }
    const phraseIndex = text.toLocaleLowerCase().indexOf(phrase);
    if (phraseIndex < 0) {
      stateRef.current = 'LISTENING';
      setState('LISTENING');
      return;
    }
    const command = text.slice(phraseIndex + phrase.length).trim().replace(/^[,.:;!?\s-]+/, '');
    if (command) void respond(command);
    else {
      wakePendingRef.current = true;
      setInterim('Listening for your request…');
      stateRef.current = 'LISTENING';
      setState('LISTENING');
    }
  }, [respond]);

  function fail(message: string) {
    setError(message);
    stateRef.current = 'ERROR';
    setState('ERROR');
    setInterim('');
  }

  const startRecognition = useCallback(() => {
    if (!activeRef.current || mutedRef.current) return;
    const RecognitionConstructor = (window as RecognitionWindow).SpeechRecognition ?? (window as RecognitionWindow).webkitSpeechRecognition;
    if (!RecognitionConstructor) {
      stateRef.current = 'LISTENING';
      setState('LISTENING');
      return;
    }
    try {
      const recognition = new RecognitionConstructor();
      recognition.lang = languageRef.current;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = (event) => {
        let partial = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (result.isFinal) finalText += result[0].transcript;
          else partial += result[0].transcript;
        }
        if (partial) setInterim(partial);
        if (finalText.trim()) {
          recognitionRef.current?.stop();
          processRecognizedSpeech(finalText);
        }
      };
      recognition.onerror = (event) => {
        if (!activeRef.current || event.error === 'no-speech' || event.error === 'aborted') return;
        const reason = event.error ?? 'unavailable';
        setError(`Speech recognition: ${reason}. Check microphone permissions or choose another language.`);
        if (['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture'].includes(reason)) {
          activeRef.current = false;
          stateRef.current = 'ERROR';
          setState('ERROR');
          setListening(false);
          streamRef.current?.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
          micAnalyserRef.current = null;
        }
      };
      recognition.onend = () => {
        if (recognitionRef.current === recognition) recognitionRef.current = null;
        if (activeRef.current && stateRef.current === 'LISTENING' && !mutedRef.current) window.setTimeout(startRecognition, 250);
      };
      recognitionRef.current = recognition;
      stateRef.current = 'LISTENING';
      setState('LISTENING');
      recognition.start();
    } catch {
      stateRef.current = 'LISTENING';
      setState('LISTENING');
    }
  }, [processRecognizedSpeech]);

  function startRecorder() {
    const stream = streamRef.current;
    if (!stream || recorderRef.current?.state === 'recording') return;
    try {
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        recorderRef.current = null;
        if (!activeRef.current) return;
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 1800) return;
        const requestGeneration = generationRef.current;
        stateRef.current = 'THINKING';
        setState('THINKING');
        try {
          const audioContext = audioContextRef.current;
          if (!audioContext) throw new Error('Audio context is no longer available. Restart the conversation and try again.');
          const wav = await recordingToWav(blob, audioContext);
          const form = new FormData();
          form.append('audio', wav, 'utterance.wav');
          const response = await fetch('/api/transcribe', { method: 'POST', body: form });
          const data = await response.json() as { text?: string; error?: string };
          if (requestGeneration !== generationRef.current) return;
          if (!response.ok) throw new Error(data.error ?? 'Transcription failed.');
          if (data.text?.trim()) processRecognizedSpeech(data.text);
          else if (activeRef.current) startRecognition();
        } catch (e) { if (requestGeneration === generationRef.current) fail(e instanceof Error ? e.message : 'Speech transcription failed.'); }
      };
      recorder.start(250);
      recorderRef.current = recorder;
      silenceRef.current = { lastVoice: Date.now(), started: true };
    } catch { setError('This browser cannot record microphone audio. Try a current version of Chrome or Edge.'); }
  }

  const activate = useCallback(async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      streamRef.current = stream;
      const context = audioContextRef.current ?? new AudioContext();
      audioContextRef.current = context;
      if (context.state === 'suspended') await context.resume();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      micAnalyserRef.current = analyser;
      activeRef.current = true;
      setListening(true);
      startRecognition();
      return true;
    } catch (e) {
      fail(e instanceof Error && e.name === 'NotAllowedError' ? 'Microphone access was denied. Allow microphone access in your browser settings and try again.' : 'Could not open the microphone. Check that it is connected and available.');
      return false;
    }
  }, [startRecognition]);

  const deactivate = useCallback(() => {
    const previousState = stateRef.current;
    generationRef.current += 1;
    activeRef.current = false;
    wakeEnabledRef.current = false;
    wakePendingRef.current = false;
    window.localStorage.removeItem('waveform-wake-enabled');
    setWakeEnabled(false);
    stateRef.current = 'READY';
    setListening(false);
    recognitionRef.current?.abort();
    recognitionRef.current = null;
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    micAnalyserRef.current = null;
    setInterim('');
    if (previousState === 'LISTENING') setState('READY');
  }, []);

  const interrupt = useCallback(() => {
    generationRef.current += 1;
    playbackRef.current?.pause();
    setAiCaption('');
    playbackSourceRef.current?.disconnect();
    playbackSourceRef.current = null;
    playbackRef.current = null;
    audioAnalyserRef.current = null;
    stateRef.current = 'INTERRUPTED';
    setState('INTERRUPTED');
    setTimeout(() => { if (activeRef.current) startRecognition(); else { stateRef.current = 'READY'; setState('READY'); } }, 100);
  }, [startRecognition]);

  const toggleConversation = () => {
    if (listening) deactivate();
    else void activate();
  };

  const toggleWakePhrase = async () => {
    if (wakeEnabledRef.current) {
      wakeEnabledRef.current = false;
      wakePendingRef.current = false;
      window.localStorage.removeItem('waveform-wake-enabled');
      setWakeEnabled(false);
      return;
    }
    if (!wakePhrase.trim()) { setError('Enter a wake phrase first.'); return; }
    if (listening) {
      wakePendingRef.current = false;
      wakeEnabledRef.current = true;
      window.localStorage.setItem('waveform-wake-enabled', 'true');
      setWakeEnabled(true);
      setError('');
      return;
    }
    const started = await activate();
    if (started) {
      wakePendingRef.current = false;
      wakeEnabledRef.current = true;
      window.localStorage.setItem('waveform-wake-enabled', 'true');
      setWakeEnabled(true);
    }
  };

  const wakeStartupAttemptedRef = useRef(false);
  useEffect(() => {
    if (!wakeEnabledRef.current || wakeStartupAttemptedRef.current) return;
    wakeStartupAttemptedRef.current = true;
    wakePendingRef.current = false;
    void activate().then((started) => {
      if (!started) {
        wakeEnabledRef.current = false;
        window.localStorage.removeItem('waveform-wake-enabled');
        setWakeEnabled(false);
      }
    });
  }, [activate]);

  useEffect(() => () => {
    activeRef.current = false;
    recognitionRef.current?.abort();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    playbackRef.current?.pause();
    void audioContextRef.current?.close();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let frame = 0;
    let raf = 0;
    const neurons = Array.from({ length: 17 }, (_, i) => ({ x: 0.12 + (i / 16) * 0.76, phase: i * 0.73 }));
    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) { canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = rect.width; const h = rect.height; const mid = h / 2;
      ctx.clearRect(0, 0, w, h);
      const color = colors[stateRef.current];
      const current = stateRef.current;
      if (current === 'LISTENING' && !mutedRef.current && streamRef.current && !((window as RecognitionWindow).SpeechRecognition ?? (window as RecognitionWindow).webkitSpeechRecognition)) {
        const analyser = micAnalyserRef.current;
        if (analyser) {
          const samples = new Uint8Array(analyser.fftSize);
          analyser.getByteTimeDomainData(samples);
          const rms = Math.sqrt(samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / samples.length);
          const threshold = 0.008 + (100 - sensitivityRef.current) * 0.00032;
          if (rms > threshold) {
            silenceRef.current.lastVoice = Date.now();
            silenceRef.current.started = true;
            if (!recorderRef.current) startRecorder();
          } else if (recorderRef.current?.state === 'recording' && silenceRef.current.started && Date.now() - silenceRef.current.lastVoice > 1300) {
            recorderRef.current.stop();
            silenceRef.current.started = false;
          }
        }
      }
      if (current === 'THINKING') {
        const midline = h / 2;
        const pulses = [
          { position: (frame * 0.006) % 1 },
          { position: 1 - ((frame * 0.004 + 0.38) % 1) },
        ];
        const points = neurons.map((neuron) => {
          const pulseEnergy = pulses.reduce((energy, pulse) => {
            const distance = Math.abs(neuron.x - (0.12 + pulse.position * 0.76));
            return Math.max(energy, Math.exp(-distance * 24));
          }, 0);
          const wave = Math.sin(frame * 0.035 - neuron.x * 13 + neuron.phase * 0.18);
          return { x: neuron.x * w, y: midline + wave * (3 + pulseEnergy * 8), energy: pulseEnergy };
        });
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length - 1; i += 1) {
          const midpoint = (points[i].x + points[i + 1].x) / 2;
          ctx.quadraticCurveTo(points[i].x, points[i].y, midpoint, (points[i].y + points[i + 1].y) / 2);
        }
        ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y);
        ctx.strokeStyle = 'rgba(181,138,255,.24)'; ctx.lineWidth = 1.2; ctx.shadowColor = color; ctx.shadowBlur = 10; ctx.stroke();
        ctx.strokeStyle = 'rgba(226,204,255,.48)'; ctx.lineWidth = 0.7; ctx.shadowBlur = 4; ctx.stroke();
        ctx.shadowBlur = 0;
        pulses.forEach((pulse, pulseIndex) => {
          const pulseX = w * (0.12 + pulse.position * 0.76);
          const pulseY = midline + Math.sin(frame * 0.035 - pulse.position * 0.76 * 13) * 7;
          const pulseRadius = 2.1 + (Math.sin(frame * 0.12 + pulseIndex) + 1) * 0.75;
          ctx.beginPath(); ctx.arc(pulseX, pulseY, pulseRadius + 5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(181,138,255,.13)'; ctx.fill();
          ctx.beginPath(); ctx.arc(pulseX, pulseY, pulseRadius, 0, Math.PI * 2); ctx.fillStyle = '#f0e5ff'; ctx.shadowColor = color; ctx.shadowBlur = 18; ctx.fill();
        });
        points.forEach(({ x, y, energy }, i) => {
          const idle = (Math.sin(frame * 0.045 + neurons[i].phase) + 1) / 2;
          const activation = Math.max(idle * 0.35, energy);
          const radius = 1.2 + activation * 2.8;
          ctx.beginPath(); ctx.arc(x, y, radius + 4 + energy * 3, 0, Math.PI * 2); ctx.fillStyle = `rgba(181,138,255,${0.035 + activation * 0.12})`; ctx.fill();
          ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fillStyle = `rgba(235,220,255,${0.42 + activation * 0.58})`; ctx.shadowColor = color; ctx.shadowBlur = 5 + activation * 16; ctx.fill();
        });
        const particleCount = 72;
        for (let i = 0; i < particleCount; i += 1) {
          const speed = 0.0017 + (i % 11) * 0.00019;
          const offset = (i * 0.61803398875) % 1;
          const position = (offset + frame * speed) % 1;
          const x = w * (0.12 + position * 0.76);
          const y = midline + Math.sin(frame * 0.035 - position * 0.76 * 13) * 7;
          const size = i % 9 === 0 ? 2.5 : 1 + ((i * 7) % 5) * 0.25;
          const trailLength = 9 + (i % 6) * 4;
          const trail = ctx.createLinearGradient(x - trailLength, y, x, y);
          trail.addColorStop(0, 'rgba(181,138,255,0)');
          trail.addColorStop(0.65, 'rgba(181,138,255,.12)');
          trail.addColorStop(1, i % 9 === 0 ? 'rgba(240,229,255,.82)' : 'rgba(210,186,255,.58)');
          ctx.beginPath(); ctx.moveTo(x - trailLength, y); ctx.lineTo(x, y); ctx.strokeStyle = trail; ctx.lineWidth = size; ctx.lineCap = 'round'; ctx.stroke();
          ctx.beginPath(); ctx.arc(x, y, size + (i % 9 === 0 ? 4 : 2), 0, Math.PI * 2); ctx.fillStyle = `rgba(181,138,255,${i % 9 === 0 ? '.13' : '.055'})`; ctx.fill();
          ctx.beginPath(); ctx.arc(x, y, size, 0, Math.PI * 2); ctx.fillStyle = i % 9 === 0 ? '#fff5ff' : '#ddcaff'; ctx.shadowColor = color; ctx.shadowBlur = i % 9 === 0 ? 17 : 9; ctx.fill();
        }
        ctx.shadowBlur = 0;
      } else if (current === 'LISTENING' || current === 'TALKING' || current === 'INTERRUPTED') {
        const analyser = current === 'LISTENING' ? mutedRef.current ? null : micAnalyserRef.current : audioAnalyserRef.current;
        const data = new Uint8Array(analyser?.fftSize ?? 256);
        if (analyser) analyser.getByteTimeDomainData(data);
        const count = 180;
        const sensitivityScale = sensitivityRef.current / 42;
        ctx.beginPath();
        for (let i = 0; i < count; i += 1) {
          const x = (i / (count - 1)) * w;
          const sample = analyser ? (data[Math.floor((i / count) * data.length)] - 128) / 128 : 0;
          const envelope = Math.pow(Math.max(0, Math.sin(Math.PI * i / (count - 1))), 0.64);
          const wave = sample * Math.min(h * 0.82, 130) * sensitivityScale;
          const y = mid + wave * envelope;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = color; ctx.lineWidth = 1.7; ctx.shadowColor = color; ctx.shadowBlur = 15; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.strokeStyle = `${color}26`; ctx.lineWidth = 0.7; ctx.shadowBlur = 0; ctx.stroke();
      } else {
        const breath = current === 'READY' ? 0.58 + Math.sin(frame * 0.025) * 0.12 : 0.25;
        const gradient = ctx.createLinearGradient(w * 0.14, 0, w * 0.86, 0);
        gradient.addColorStop(0, 'transparent'); gradient.addColorStop(0.27, `${color}99`); gradient.addColorStop(0.5, color); gradient.addColorStop(0.73, `${color}99`); gradient.addColorStop(1, 'transparent');
        ctx.globalAlpha = breath; ctx.shadowColor = color; ctx.shadowBlur = 18; ctx.fillStyle = gradient; ctx.fillRect(w * 0.14, mid - 1, w * 0.72, 2); ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      }
      frame += 1;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const lastMessage = messages[messages.length - 1];
  const captionText = state === 'TALKING' && lastMessage?.role === 'assistant' ? aiCaption || lastMessage.content : interim || (lastMessage?.role === 'user' ? lastMessage.content : '');

  return (
    <main className="app-shell" style={{ '--state-color': colors[state] } as CSSProperties}>
      <div className="ambient ambient-one" /><div className="ambient ambient-two" />
      <header className="topbar">
        <a className="brand" href="#home" aria-label="AI home"><span className="brand-mark"><Activity size={18} strokeWidth={1.7} /></span><span>AI<span className="brand-dot">.</span></span></a>
        <button className="icon-button settings-trigger" aria-label="Open settings" onClick={() => setPanel('settings')}><Settings2 size={18} /></button>
      </header>

      <section className="experience" id="home">
        <div className={`visual-stage state-${state.toLowerCase()}`}>
          <div className="stage-halo" /><canvas ref={canvasRef} className="visual-canvas" aria-label={`${labels[state]} visualization`} />
          <div className="center-mark"><span className="center-mark-inner">{state === 'THINKING' ? <Sparkles size={20} /> : state === 'LISTENING' ? <AudioLines size={22} /> : state === 'TALKING' ? <Volume2 size={20} /> : <span className="center-core" />}</span></div>
        </div>
        <div className="state-line"><span className={`state-dot ${state === 'LISTENING' || state === 'TALKING' || state === 'THINKING' ? 'is-active' : ''}`} /><span>{labels[state]}</span></div>

        <div className={`caption-zone ${captionPosition === 'center' ? 'position-center' : ''}`} aria-live="polite" aria-atomic="false">
          {captions && captionText && <div className="live-caption" style={{ fontSize }}><span className="caption-label">{state === 'TALKING' && lastMessage?.role === 'assistant' ? 'AI' : 'YOU'}</span><p>{captionText}</p></div>}
        </div>
        {error && <div className="error-note" role="alert"><CircleHelp size={15} />{error}</div>}

        <div className="controls">
          {state === 'TALKING' ? <button className="primary-control interrupt-control" onClick={interrupt}><Mic size={17} /><span>INTERRUPT</span></button> : <button className={`primary-control ${listening ? 'is-listening' : ''}`} onClick={toggleConversation} aria-label={listening ? 'End conversation' : 'Start conversation'}>{listening ? <Square size={15} fill="currentColor" /> : <Mic size={18} />}<span>{listening ? 'END SESSION' : 'START TALKING'}</span></button>}
        </div>
      </section>

      {panel && <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setPanel(null); }}>
        <aside className="side-panel" aria-label={panel === 'settings' ? 'Settings' : 'Transcript'}>
          <div className="panel-heading"><div><span className="panel-kicker">PERSONALIZE YOUR SPACE</span><h2>{panel === 'settings' ? 'Settings' : 'Your conversation'}</h2></div><button className="icon-button" onClick={() => setPanel(null)} aria-label="Close panel"><X size={18} /></button></div>
          {panel === 'settings' ? <div className="settings-content">
            {!configured && <div className="provider-status"><span className="provider-dot" /><span><b>Gemini not configured</b><small>Add GEMINI_API_KEY to the project root .env, then restart the server.</small></span></div>}
            <button className="clear-button transcript-open" onClick={() => setPanel('history')}><Captions size={15} /> Conversation transcript <span>{messages.length}</span></button>
            <label className="setting-row"><span className="setting-title"><AudioLines size={16} /> Wake phrase</span><input className="wake-input" value={wakePhrase} maxLength={48} onChange={(event) => setWakePhrase(event.target.value)} placeholder="Hey AI" /><small>When enabled, AI responds only after hearing this phrase. You can say “Hey AI, …” or say the phrase first and then your request.</small></label>
            <div className="setting-row"><span className="setting-title">Hands-free activation <button className={`toggle ${wakeEnabled ? 'on' : ''}`} onClick={() => void toggleWakePhrase()} role="switch" aria-checked={wakeEnabled}><span /></button></span><small>{wakeEnabled ? 'Armed · listening without Start Talking. The app will try to resume this on your next visit.' : 'Turn this on to arm wake listening without Start Talking. Allow microphone access; your browser may require interaction when reopening the app.'}</small></div>
            <label className="setting-row"><span className="setting-title"><Languages size={16} /> Language</span><select value={language} onChange={(event) => { const next = event.target.value; setLanguage(next); languageRef.current = next; if (activeRef.current) recognitionRef.current?.abort(); }}>{languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select><small>Speech recognition uses this language. Availability depends on your browser.</small></label>
            <label className="setting-row"><span className="setting-title"><Volume2 size={16} /> AI voice</span><select value={voice} onChange={(event) => setVoice(event.target.value)}>{voices.map((item) => <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}</select><small>Voice availability and pronunciation vary by language.</small></label>
            <div className="setting-row"><span className="setting-title"><Captions size={16} /> Live captions <button className={`toggle ${captions ? 'on' : ''}`} onClick={() => setCaptions((value) => !value)} role="switch" aria-checked={captions}><span /></button></span><small>Show recognized words and AI responses on screen.</small></div>
            <label className="setting-row"><span className="setting-title">Caption size <span className="setting-value">{fontSize}px</span></span><input type="range" min="14" max="26" step="2" value={fontSize} onChange={(event) => setFontSize(Number(event.target.value))} /></label>
            <label className="setting-row"><span className="setting-title">Caption position</span><select value={captionPosition} onChange={(event) => setCaptionPosition(event.target.value as 'lower' | 'center')}><option value="lower">Lower</option><option value="center">Center</option></select></label>
            <label className="setting-row"><span className="setting-title"><AudioLines size={16} /> Audio sensitivity <span className="setting-value">{sensitivity}%</span></span><input type="range" min="18" max="80" value={sensitivity} onChange={(event) => setSensitivity(Number(event.target.value))} /><small>Adjust the microphone waveform response.</small></label>
            {listening && <div className="setting-row"><span className="setting-title">Microphone <button className={`toggle ${!muted ? 'on' : ''}`} onClick={() => { const next = !muted; mutedRef.current = next; setMuted(next); if (next) { recognitionRef.current?.abort(); recognitionRef.current = null; } else startRecognition(); }} role="switch" aria-checked={!muted}><span /></button></span><small>{muted ? 'Muted' : 'Live input'}</small></div>}
            <div className="provider-status"><span className={`provider-dot ${configured ? 'ready' : ''}`} /><span><b>AI provider</b><small>{configured ? 'Gemini key configured' : 'Not configured · server key required'}</small></span>{configured && <Check size={16} />}</div>
            <button className="clear-button" onClick={() => { setMessages([]); messagesRef.current = []; }}><Trash2 size={15} /> Clear conversation history</button>
          </div> : <div className="history-content">{messages.length === 0 ? <div className="empty-history"><span><AudioLines size={22} /></span><b>Your words belong here.</b><p>Your conversation transcript will appear here as you talk.</p></div> : <><div className="transcript-list">{messages.map((message, index) => <article className="transcript-item" key={`${message.time}-${index}`}><div><span className={message.role === 'assistant' ? 'transcript-ai' : 'transcript-you'}>{message.role === 'assistant' ? 'AI' : 'YOU'}</span><time>{new Date(message.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></div><p>{message.content}</p></article>)}</div><button className="clear-button" onClick={() => { setMessages([]); messagesRef.current = []; }}><Trash2 size={15} /> Clear conversation history</button></>}</div>}
          <div className="panel-foot"><ShieldCheck size={14} /> Your API key stays on your server.</div>
        </aside>
      </div>}
    </main>
  );
}
