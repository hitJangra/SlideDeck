import {
  CommittedSlide,
  CV_HEIGHT,
  CV_WIDTH,
  decodeGrayBase64,
  scoreAndSelectCleanestFrame,
  SlideCvPipeline,
} from "../core/cv";
import { computeBlockDHashes } from "../core/cv/dhash";
import {
  CommittedSlideTransfer,
  CvWorkerRequest,
  CvWorkerResponse,
} from "../core/utils/messages";

const pipeline = new SlideCvPipeline();

function toTransfer(slide: CommittedSlide): CommittedSlideTransfer {
  return {
    dedupeId: slide.dedupeId,
    videoId: slide.videoId,
    timestampSec: slide.timestampSec,
    bestFrameDataUrl: slide.bestFrame.frameDataUrl ?? "",
    width: slide.bestFrame.width,
    height: slide.bestFrame.height,
    bufferFrameDataUrls: slide.bufferFrames
      .map((f) => f.frameDataUrl ?? "")
      .filter(Boolean),
    metrics: slide.metrics,
    occlusionScore: slide.occlusionScore,
  };
}

function post(msg: CvWorkerResponse): void {
  self.postMessage(msg);
}

self.onmessage = (event: MessageEvent<CvWorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case "RESET": {
        pipeline.reset();
        if (req.config) pipeline.updateConfig(req.config);
        post({ id: req.id, type: "ACK" });
        return;
      }
      case "UPDATE_CONFIG": {
        pipeline.updateConfig(req.config);
        post({ id: req.id, type: "ACK" });
        return;
      }
      case "PROCESS_FRAME": {
        const gray = decodeGrayBase64(req.grayB64);
        const result = pipeline.processFrame({
          videoId: req.videoId,
          timestampSec: req.timestampSec,
          gray,
          width: CV_WIDTH,
          height: CV_HEIGHT,
          frameDataUrl: req.frameDataUrl,
          source: req.source,
        });
        post({
          id: req.id,
          type: "FRAME_RESULT",
          state: result.state,
          isBoundary: result.isBoundary,
          rejected: result.rejected,
          rejectReason: result.rejectReason,
          blockDiffRatio: result.blockDiffRatio,
          metrics: result.metrics,
          bufferLength: result.bufferLength,
          committed: result.committed ? toTransfer(result.committed) : undefined,
        });
        return;
      }
      case "ADVANCE_SCAN_ANCHOR": {
        pipeline.advanceScanAnchor();
        post({ id: req.id, type: "ACK" });
        return;
      }
      case "REGISTER_SLIDE": {
        if (req.advanceAnchor) {
          pipeline.advanceScanAnchor();
        }
        const gray = decodeGrayBase64(req.grayB64);
        const hashes = computeBlockDHashes(gray, CV_WIDTH, CV_HEIGHT);
        if (req.checkDuplicate && pipeline.isDuplicate(hashes)) {
          post({ id: req.id, type: "REGISTER_RESULT", accepted: false, duplicate: true });
          return;
        }
        pipeline.registerCommitted(req.dedupeId, hashes);
        post({ id: req.id, type: "REGISTER_RESULT", accepted: true, duplicate: false });
        return;
      }
      case "REMOVE_COMMITTED": {
        pipeline.removeCommitted(req.dedupeId);
        post({ id: req.id, type: "ACK" });
        return;
      }
      case "CLEAR_COMMITTED": {
        pipeline.clearCommitted();
        post({ id: req.id, type: "ACK" });
        return;
      }
      case "FLUSH_BUFFER": {
        const committed = pipeline.flush();
        post({
          id: req.id,
          type: "FLUSH_RESULT",
          committed: committed ? toTransfer(committed) : null,
        });
        return;
      }
      case "PICK_CLEANEST": {
        const inputs = req.frames.map((f) => ({
          videoId: "time-machine",
          timestampSec: f.timestampSec,
          gray: decodeGrayBase64(f.grayB64),
          width: CV_WIDTH,
          height: CV_HEIGHT,
          frameDataUrl: f.frameDataUrl,
        }));
        const picked = scoreAndSelectCleanestFrame(inputs);
        const best = inputs[picked.bestIndex];
        post({
          id: req.id,
          type: "CLEANEST_RESULT",
          index: picked.bestIndex,
          timestampSec: best?.timestampSec ?? 0,
          occlusionScore: picked.bestScore,
          metrics: {
            meanLuminance: 0,
            laplacianVariance: 0,
            edgeDensity: 0,
            sharpEdgeRatio: 0,
            accepted: true,
          },
        });
        return;
      }
    }
  } catch (err) {
    post({
      id: req.id,
      type: "ERROR",
      message: err instanceof Error ? err.message : String(err),
    });
  }
};