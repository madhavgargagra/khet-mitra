import { hostedScannerModel } from './scanner-assets.js';
import { comparePhotoViews, confirmPhotoContext, passesMatchThreshold, resolveReframedMatch } from './scanner-match.js';

const modelPath = new URL('./vendor/plant-disease.onnx', import.meta.url);

let sessionPromise;

async function loadModel() {
  const ort = await import('./vendor/ort.wasm.min.mjs');
  ort.env.wasm.numThreads = 1;
  const local = await fetch(modelPath).catch(() => null);
  const response = local?.ok ? local : await fetch(hostedScannerModel);
  if (!response.ok) throw new Error('Model download failed');
  const session = await ort.InferenceSession.create(await response.arrayBuffer(), {
    executionProviders: ['wasm']
  });
  return { session, Tensor: ort.Tensor };
}

async function predict(session, Tensor, pixels) {
  const tensor = new Tensor('float32', pixels, [1, 3, 224, 224]);
  const output = await session.run({ [session.inputNames[0]]: tensor });
  const logits = output[session.outputNames[0]].data;
  if (logits.length !== 38 || !logits.every(Number.isFinite)) throw new Error('Unexpected model output');
  const ranked = Array.from(logits, (logit, id) => ({ id, logit })).sort((a, b) => b.logit - a.logit);
  const best = ranked[0];
  const total = ranked.reduce((sum, prediction) => sum + Math.exp(prediction.logit - best.logit), 0);
  return { id:best.id, score:1 / total, margin:(1 - Math.exp(ranked[1].logit - best.logit)) / total };
}

self.onmessage = async ({ data: { requestId, views, reframed = [], context = [] } }) => {
  try {
    sessionPromise ??= loadModel().catch((error) => {
      sessionPromise = undefined;
      throw error;
    });
    const { session, Tensor } = await sessionPromise;
    const predictions = [];
    for (const pixels of views) predictions.push(await predict(session, Tensor, pixels));
    const initial = comparePhotoViews(...predictions);
    const reframedPredictions = [];
    if (initial.unstable || !passesMatchThreshold(initial)) {
      for (const pixels of reframed) reframedPredictions.push(await predict(session, Tensor, pixels));
    }
    let match = resolveReframedMatch(predictions, reframedPredictions);
    const contextPredictions = [];
    if (context.length && !match.unstable && passesMatchThreshold(match)) {
      for (const pixels of context) contextPredictions.push(await predict(session, Tensor, pixels));
      match = confirmPhotoContext(match, contextPredictions);
    }
    self.postMessage({ requestId, match, predictions, reframedPredictions, contextPredictions });
  } catch (error) {
    console.error('LeafCheck inference failed:', error instanceof Error ? error.message : String(error));
    self.postMessage({ requestId, failed: true });
  }
};


