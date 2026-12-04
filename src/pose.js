import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { POSE_TASK_PATH, POSE_WASM_PATH } from './config.js';
import { POSE_CONNECTIONS, adaptFrame } from './pose-frame.js';
import { createPoseSmoother } from './smooth-pose.js';

const LOAD_ERROR = 'Body tracking did not load. Refresh the page.';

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
    this.landmarker = null;
    this.fileset = null;
    this.delegate = null;
    this.video = null;
    this.busy = false;
    this.disposed = false;
    this.lastTimestamp = -1;
    this.smoother = createPoseSmoother();
  }

  hasTracker() {
    return Boolean(this.landmarker);
  }

  hasCamera() {
    return Boolean(this.video?.srcObject);
  }

  async load() {
    if (this.disposed || this.landmarker) return;
    let fileset;
    try {
      fileset = await FilesetResolver.forVisionTasks(POSE_WASM_PATH);
    } catch {
      throw new Error(LOAD_ERROR);
    }
    this.fileset = fileset;
    try {
      await this.createLandmarker('GPU');
    } catch {
      try {
        await this.createLandmarker('CPU');
      } catch {
        this.landmarker = null;
        throw new Error(LOAD_ERROR);
      }
    }
    if (this.disposed) {
      this.landmarker?.close();
      this.landmarker = null;
    }
  }

  async createLandmarker(delegate) {
    this.landmarker?.close();
    this.landmarker = null;
    this.landmarker = await PoseLandmarker.createFromOptions(this.fileset, {
      baseOptions: {
        modelAssetPath: POSE_TASK_PATH,
        delegate,
      },
      runningMode: 'VIDEO',
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
      outputSegmentationMasks: false,
    });
    this.delegate = delegate;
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
    try {
      this.landmarker?.close();
    } catch {
      // The tracker can already be closed.
    }
    this.landmarker = null;
    this.fileset = null;
  }

  timestamp() {
    let now = performance.now();
    if (now <= this.lastTimestamp) now = this.lastTimestamp + 1;
    this.lastTimestamp = now;
    return now;
  }

  async inferBody() {
    if (!this.landmarker || !this.video) throw new Error('The camera is not ready.');
    if (this.busy) return null;
    this.busy = true;
    try {
      const video = this.video;
      if (video.readyState < 2 || video.videoWidth === 0) {
        return { waiting: true, pose: null, inferenceMs: null, video };
      }
      const started = performance.now();
      const timestamp = this.timestamp();
      let result;
      try {
        result = this.landmarker.detectForVideo(video, timestamp);
      } catch {
        if (this.delegate !== 'GPU') throw new Error(LOAD_ERROR);
        await this.createLandmarker('CPU');
        try {
          result = this.landmarker.detectForVideo(video, this.timestamp());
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
        pose: adaptFrame(smoothed.worldLandmarks, smoothed.imageLandmarks),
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
  paintSkeleton(ctx, frame.pose, fit);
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
