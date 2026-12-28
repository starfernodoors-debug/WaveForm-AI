import app from './index.js';

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => console.log(`Waveform AI server listening on http://localhost:${port}`));
