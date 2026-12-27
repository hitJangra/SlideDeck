import { buildSlidesPdf } from "../core/pdf/builder";
import { PdfWorkerRequest, PdfWorkerResponse } from "../core/utils/messages";

function post(msg: PdfWorkerResponse, transfer?: Transferable[]): void {
  if (transfer) {
    (self as unknown as Worker).postMessage(msg, transfer);
  } else {
    self.postMessage(msg);
  }
}

self.onmessage = async (event: MessageEvent<PdfWorkerRequest>) => {
  const req = event.data;
  if (req.type !== "BUILD_PDF") return;

  try {
    const result = await buildSlidesPdf({
      videoId: req.videoId,
      title: req.title,
      slides: req.slides.map((s) => ({
        id: s.id,
        order: s.order,
        timestampSec: s.timestampSec,
        width: s.width,
        height: s.height,
        jpegBytes: new Uint8Array(s.jpegBytes),
      })),
      onProgress: (current, total) => {
        post({ id: req.id, type: "PROGRESS", current, total });
      },
    });

    const outBuffer = new ArrayBuffer(result.pdfBytes.byteLength);
    new Uint8Array(outBuffer).set(result.pdfBytes);
    post(
      {
        id: req.id,
        type: "DONE",
        pdfBytes: outBuffer,
        pageCount: result.pageCount,
        byteSize: result.byteSize,
      },
      [outBuffer],
    );
  } catch (err) {
    post({
      id: req.id,
      type: "ERROR",
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
