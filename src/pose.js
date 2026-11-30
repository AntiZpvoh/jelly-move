import { PREVIEW_SIZE, previewOptions } from './config.js';
import { interpretFrame } from './interpret.js';
import { isJsonResponse } from './model-source.js';

function runtime() {
  const tf = globalThis.tf;
  const tm = globalThis.tmPose;
  if (!tf || !tm?.load || !tm?.loadFromFiles || !tm?.Webcam) {
    throw new Error('Body tracking did not load. Refresh the page.');
  }
  return tm;
}

function readLabels(model) {
  if (typeof model.getClassLabels === 'function') {
    const labels = model.getClassLabels();
    if (Array.isArray(labels) && labels.length > 0) return labels.slice();
  }
  const labels = model.getMetadata?.().labels;
  return Array.isArray(labels) ? labels.slice() : [];
}

function cameraError(value) {
  const text = value instanceof Error ? value.message : String(value ?? '');
  if (/denied|NotAllowed|permission/i.test(text)) {
    return new Error('Allow the camera so the movement can be seen.');
  }
  if (/WebRTC|not support/i.test(text)) {
    return new Error('This browser cannot open the camera.');
  }
  return new Error('The camera did not open. Allow the camera and try again.');
}

export class PoseSession {
  constructor() {
    this.model = null;
    this.labels = [];
    this.webcam = null;
    this.busy = false;
  }

  dispose() {
    const current = this.model;
    this.model = null;
    this.labels = [];
    if (!current) return;
    try {
      current.model?.dispose?.();
    } catch {
      // The layers model may already be disposed.
    }
    try {
      current.dispose?.();
    } catch {
      // PoseNet may already be disposed.
    }
  }

  async loadUrl(base) {
    const tm = runtime();
    const modelUrl = new URL('model.json', base).href;
    const metadataUrl = new URL('metadata.json', base).href;
    let metadata;
    try {
      const [modelResponse, metadataResponse] = await Promise.all([
        fetch(modelUrl),
        fetch(metadataUrl),
      ]);
      if (!isJsonResponse(modelResponse) || !isJsonResponse(metadataResponse)) {
        throw new Error('Could not find model.json or metadata.json.');
      }
      metadata = await metadataResponse.json();
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Could not find')) throw error;
      throw new Error('The body tracking files could not be read.');
    }
    if (!Array.isArray(metadata.labels) || metadata.labels.length === 0) {
      throw new Error('The body tracking file has no labels.');
    }

    this.dispose();
    try {
      this.model = await tm.load(modelUrl, metadata);
    } catch (error) {
      this.model = null;
      const detail = error instanceof Error ? error.message : '';
      throw new Error(detail ? `Body tracking failed to load. ${detail}` : 'Body tracking failed to load.');
    }
    this.labels = readLabels(this.model);
    return this.labels;
  }

  async loadFiles(files) {
    const tm = runtime();
    this.dispose();
    try {
      this.model = await tm.loadFromFiles(files.model, files.weights, files.metadata);
    } catch (error) {
      this.model = null;
      const detail = error instanceof Error ? error.message : '';
      throw new Error(detail ? `The body tracking files could not be loaded. ${detail}` : 'The body tracking files could not be loaded.');
    }
    this.labels = readLabels(this.model);
    return this.labels;
  }

  async openCamera() {
    const tm = runtime();
    this.releaseCamera();
    const webcam = new tm.Webcam(PREVIEW_SIZE, PREVIEW_SIZE, true);
    try {
      await webcam.setup();
      await webcam.play();
    } catch (error) {
      const video = webcam.webcam;
      const stream = video?.srcObject;
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
        video.srcObject = null;
      }
      throw cameraError(error);
    }
    this.webcam = webcam;
  }

  releaseCamera() {
    const video = this.webcam?.webcam;
    const stream = video?.srcObject;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
    }
    this.webcam = null;
  }

  async inferFrame() {
    if (!this.model || !this.webcam) {
      throw new Error('The preview is not ready.');
    }
    if (this.busy) {
      throw new Error('The last frame is still processing.');
    }

    this.busy = true;
    try {
      this.webcam.update();
      const video = this.webcam.webcam;
      if (!video || video.readyState < 2 || video.videoWidth === 0) {
        return {
          waiting: true,
          pose: null,
          predictions: [],
          interpretation: null,
          inferenceMs: null,
          canvas: this.webcam.canvas,
          video,
        };
      }
      const started = performance.now();
      const { pose, posenetOutput } = await this.model.estimatePose(this.webcam.canvas);
      const predictions = await this.model.predict(posenetOutput);
      return {
        waiting: false,
        pose: pose ?? null,
        predictions,
        interpretation: interpretFrame({ pose: pose ?? null, predictions }, previewOptions),
        inferenceMs: performance.now() - started,
        canvas: this.webcam.canvas,
        video,
      };
    } finally {
      this.busy = false;
    }
  }

  async inferBody() {
    if (!this.model || !this.webcam) {
      throw new Error('The camera is not ready.');
    }
    if (this.busy) return null;
    this.busy = true;
    try {
      this.webcam.update();
      const video = this.webcam.webcam;
      if (!video || video.readyState < 2 || video.videoWidth === 0) {
        return { waiting: true, pose: null, inferenceMs: null, canvas: this.webcam.canvas, video };
      }
      const started = performance.now();
      const { pose } = await this.model.estimatePose(this.webcam.canvas);
      return {
        waiting: false,
        pose: pose ?? null,
        inferenceMs: performance.now() - started,
        canvas: this.webcam.canvas,
        video,
      };
    } finally {
      this.busy = false;
    }
  }
}

function fitContain(sourceWidth, sourceHeight, targetWidth, targetHeight) {
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return {
    x: (targetWidth - width) / 2,
    y: (targetHeight - height) / 2,
    width,
    height,
  };
}

export function paintPreview(target, frame) {
  const ctx = target.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, target.width, target.height);
  const wide = target.width > target.height * 1.2;
  const video = frame?.video;
  if (wide && video?.videoWidth) {
    paintFullLens(ctx, target, frame);
    return;
  }
  if (!frame?.canvas) {
    paintIdle(ctx, target);
    return;
  }
  ctx.drawImage(frame.canvas, 0, 0, target.width, target.height);
  paintPose(ctx, frame, { x: 0, y: 0, width: target.width, height: target.height });
}

function paintFullLens(ctx, target, frame) {
  const video = frame.video;
  ctx.fillStyle = '#1c1c1c';
  ctx.fillRect(0, 0, target.width, target.height);
  const fit = fitContain(video.videoWidth, video.videoHeight, target.width, target.height);
  ctx.save();
  ctx.translate(fit.x + fit.width, fit.y);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, fit.width, fit.height);
  ctx.restore();
  const square = frame.canvas;
  if (!square?.width) return;
  const crop = Math.min(video.videoWidth, video.videoHeight);
  const cropX = (video.videoWidth - crop) / 2;
  const cropY = (video.videoHeight - crop) / 2;
  paintPose(ctx, frame, {
    x: fit.x + fit.width - ((cropX + crop) / video.videoWidth) * fit.width,
    y: fit.y + (cropY / video.videoHeight) * fit.height,
    width: (crop / video.videoWidth) * fit.width,
    height: (crop / video.videoHeight) * fit.height,
  });
}

function paintPose(ctx, frame, area) {
  const square = frame?.canvas;
  if (!frame?.pose?.keypoints || !globalThis.tmPose || !square?.width) return;
  ctx.save();
  ctx.translate(area.x, area.y);
  ctx.scale(area.width / square.width, area.height / square.height);
  globalThis.tmPose.drawKeypoints(frame.pose.keypoints, previewOptions.keypointScore, ctx);
  globalThis.tmPose.drawSkeleton(frame.pose.keypoints, previewOptions.keypointScore, ctx);
  ctx.restore();
}

function paintIdle(ctx, target) {
  ctx.fillStyle = '#1c1c1c';
  ctx.fillRect(0, 0, target.width, target.height);
  ctx.fillStyle = '#fcfbf8';
  ctx.font = '16px ui-sans-serif, system-ui, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Sit in the frame after the camera opens', target.width / 2, target.height / 2);
}
