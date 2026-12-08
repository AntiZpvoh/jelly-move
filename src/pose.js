import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { POSE_TASK_PATH, POSE_WASM_PATH } from './config.js';
import { POSE_CONNECTIONS, adaptFrame } from './pose-frame.js';
import { createPoseSmoother } from './smooth-pose.js';

const LOAD_ERROR = 'Body tracking did not load. Refresh the page.';

const poseRuntime = {
  fileset: null,
  filesetTask: null,
  landmarker: null,
  delegate: null,
  modelBuffer: null,
  modelTask: null,
  loadTask: null,
};

function modelBytes() {
  if (poseRuntime.modelBuffer) return Promise.resolve(poseRuntime.modelBuffer);
  if (!poseRuntime.modelTask) {
    poseRuntime.modelTask = fetch(POSE_TASK_PATH).then(async (response) => {
      if (!response.ok) throw new Error(LOAD_ERROR);
      return new Uint8Array(await response.arrayBuffer());
    }).then((bytes) => {
      poseRuntime.modelBuffer = bytes;
      return bytes;
    }).catch((error) => {
      poseRuntime.modelTask = null;
      throw error;
    });
  }
  return poseRuntime.modelTask;
}

function visionFileset() {
  if (poseRuntime.fileset) return Promise.resolve(poseRuntime.fileset);
  if (!poseRuntime.filesetTask) {
    poseRuntime.filesetTask = FilesetResolver.forVisionTasks(POSE_WASM_PATH).then((fileset) => {
      poseRuntime.fileset = fileset;
      return fileset;
    }).catch((error) => {
      poseRuntime.filesetTask = null;
      throw error;
    });
  }
  return poseRuntime.filesetTask;
}

async function openLandmarker(delegate) {
  const previous = poseRuntime.landmarker;
  poseRuntime.landmarker = null;
  poseRuntime.delegate = null;
  try {
    previous?.close();
  } catch {
    // The previous tracker can already be closed.
  }
  const bytes = poseRuntime.modelBuffer.slice();
  poseRuntime.landmarker = await PoseLandmarker.createFromOptions(poseRuntime.fileset, {
    baseOptions: {
      modelAssetBuffer: bytes,
      delegate,
    },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputSegmentationMasks: false,
  });
  poseRuntime.delegate = delegate;
}

async function bootPoseRuntime() {
  try {
    const [fileset, buffer] = await Promise.all([visionFileset(), modelBytes()]);
    poseRuntime.fileset = fileset;
    poseRuntime.modelBuffer = buffer;
  } catch {
    throw new Error(LOAD_ERROR);
  }
  try {
    await openLandmarker('GPU');
  } catch {
    try {
      await openLandmarker('CPU');
    } catch {
      poseRuntime.landmarker = null;
      throw new Error(LOAD_ERROR);
    }
  }
}

function loadPoseRuntime() {
  if (poseRuntime.landmarker) return Promise.resolve();
  if (!poseRuntime.loadTask) {
    poseRuntime.loadTask = bootPoseRuntime().catch((error) => {
      poseRuntime.loadTask = null;
      throw error;
    });
  }
  return poseRuntime.loadTask;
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

export class PoseSession {
  constructor() {
    this.video = null;
    this.busy = false;
    this.disposed = false;
    this.lastTimestamp = -1;
    this.smoother = createPoseSmoother();
  }

  hasTracker() {
    return Boolean(poseRuntime.landmarker);
  }

  hasCamera() {
    return Boolean(this.video?.srcObject);
  }

  async load() {
    await loadPoseRuntime();
  }

  async createLandmarker(delegate) {
    await openLandmarker(delegate);
    this.lastTimestamp = -1;
    this.smoother.reset();
  }

  async openCamera() {
    if (this.disposed) return;
    this.releaseVideo();
    const video = document.createElement('video');
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      } catch (error) {
        throw cameraError(error);
      }
    }
    video.srcObject = stream;
    document.body.append(video);
    try {
      await video.play();
    } catch (error) {
      for (const track of stream.getTracks()) track.stop();
      video.remove();
      throw cameraError(error);
    }
    if (this.disposed) {
      for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
      video.remove();
      return;
    }
    this.video = video;
  }

  releaseVideo() {
    const stream = this.video?.srcObject;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video.remove();
    }
    this.video = null;
    this.smoother.reset();
    this.lastTimestamp = -1;
  }

  currentFrame() {
    const video = this.video;
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      return { waiting: true, pose: null, inferenceMs: null, video: video ?? null };
    }
    return { waiting: false, pose: null, inferenceMs: 0, video };
  }

  releaseCamera() {
    this.releaseVideo();
  }

  dispose() {
    this.disposed = true;
    this.releaseCamera();
    // The loaded tracker stays for the next Camera, Try, or Play in this tab.
  }

  timestamp() {
    let now = performance.now();
    if (now <= this.lastTimestamp) now = this.lastTimestamp + 1;
    this.lastTimestamp = now;
    return now;
  }

  async inferBody() {
    const video = this.video;
    if (!video) throw new Error('The camera is not ready.');
    if (!poseRuntime.landmarker || video.readyState < 2 || video.videoWidth === 0) {
      return { waiting: true, pose: null, inferenceMs: null, video };
    }
    if (this.busy) return null;
    this.busy = true;
    try {
      const started = performance.now();
      const timestamp = this.timestamp();
      let result;
      try {
        result = poseRuntime.landmarker.detectForVideo(video, timestamp);
      } catch {
        if (poseRuntime.delegate !== 'GPU') throw new Error(LOAD_ERROR);
        await this.createLandmarker('CPU');
        try {
          result = poseRuntime.landmarker.detectForVideo(video, this.timestamp());
        } catch {
          throw new Error(LOAD_ERROR);
        }
      }
      const world = result?.worldLandmarks?.[0];
      const image = result?.landmarks?.[0];
      if (!world || !image) {
        this.smoother.reset();
        return { waiting: false, pose: null, inferenceMs: performance.now() - started, video };
      }
      const smoothed = this.smoother.smooth(world, image, timestamp);
      return {
        waiting: false,
        pose: adaptFrame(world, image),
        preview: adaptFrame(smoothed.worldLandmarks, smoothed.imageLandmarks),
        inferenceMs: performance.now() - started,
        video,
      };
    } finally {
      this.busy = false;
    }
  }
}

function sizeCanvas(target, sourceWidth, sourceHeight) {
  const maxEdge = 640;
  const aspect = sourceWidth / sourceHeight;
  const width = aspect >= 1 ? maxEdge : Math.max(1, Math.round(maxEdge * aspect));
  const height = aspect >= 1 ? Math.max(1, Math.round(maxEdge / aspect)) : maxEdge;
  if (target.width === width && target.height === height) return;
  target.width = width;
  target.height = height;
}

export function paintPreview(target, frame) {
  const video = frame?.video;
  if (video?.videoWidth) sizeCanvas(target, video.videoWidth, video.videoHeight);
  const ctx = target.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#1c1c1c';
  ctx.fillRect(0, 0, target.width, target.height);
  if (!video?.videoWidth) {
    paintIdle(ctx, target);
    return;
  }
  const fit = fitContain(video.videoWidth, video.videoHeight, target.width, target.height);
  ctx.save();
  ctx.translate(fit.x + fit.width, fit.y);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, fit.width, fit.height);
  ctx.restore();
  paintSkeleton(ctx, frame.preview || frame.pose, fit);
}

function paintSkeleton(ctx, pose, fit) {
  const points = pose?.image;
  if (!points?.length) return;
  const place = (index) => {
    const point = points[index];
    if (!point || point.visibility < 0.5) return null;
    return {
      x: fit.x + point.x * fit.width,
      y: fit.y + point.y * fit.height,
    };
  };
  ctx.save();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#7dffb3';
  ctx.fillStyle = '#7dffb3';
  ctx.lineCap = 'round';
  for (const [start, end] of POSE_CONNECTIONS) {
    const from = place(start);
    const to = place(end);
    if (!from || !to) continue;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  for (let index = 0; index < points.length; index += 1) {
    const point = place(index);
    if (!point) continue;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function paintIdle(ctx, target) {
  ctx.fillStyle = '#fcfbf8';
  ctx.font = '16px ui-sans-serif, system-ui, "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Sit in the frame after the camera opens', target.width / 2, target.height / 2);
}
