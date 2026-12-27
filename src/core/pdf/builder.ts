import { PDFArray, PDFDocument, PDFName, PDFString, StandardFonts, rgb } from "pdf-lib";
import { buildYouTubeTimestampUrl, formatTimestamp } from "../utils/filename";
import { PdfBuildOptions, PdfBuildResult } from "./types";

const BASE_PAGE_WIDTH_PT = 720;

// Subtle Espresso & Oat palette for timestamp pill inside PDF pages
const PILL_BG = rgb(0x1c / 255, 0x19 / 255, 0x17 / 255);
const PILL_TEXT = rgb(0xea / 255, 0xe0 / 255, 0xd5 / 255);

/**
 * Assembles a compressed multi-page PDF from JPEG slide buffers.
 * Each page matches the slide's aspect ratio and embeds a clickable
 * YouTube timestamp link annotation in the bottom-right corner.
 */
export async function buildSlidesPdf(options: PdfBuildOptions): Promise<PdfBuildResult> {
  const { videoId, title, slides, onProgress } = options;

  if (slides.length === 0) {
    throw new Error("No slides available to export.");
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(title);
  pdfDoc.setCreator("SlideDeck");
  pdfDoc.setProducer("SlideDeck Local PDF Engine");
  pdfDoc.setCreationDate(new Date());

  const monoFont = await pdfDoc.embedFont(StandardFonts.CourierBold);
  const ordered = [...slides].sort((a, b) => a.order - b.order);

  for (let i = 0; i < ordered.length; i++) {
    const slide = ordered[i];
    const jpg = await pdfDoc.embedJpg(slide.jpegBytes);

    const aspect = slide.height > 0 && slide.width > 0 ? slide.height / slide.width : jpg.height / jpg.width;
    const pageWidth = BASE_PAGE_WIDTH_PT;
    const pageHeight = Math.round(pageWidth * aspect);

    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    page.drawImage(jpg, {
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
    });

    // Subtle clickable timestamp pill in the bottom-right corner
    const label = formatTimestamp(slide.timestampSec);
    const fontSize = 9;
    const padX = 7;
    const padY = 4;
    const textWidth = monoFont.widthOfTextAtSize(label, fontSize);
    const pillW = textWidth + padX * 2;
    const pillH = fontSize + padY * 2;
    const margin = 12;
    const pillX = pageWidth - pillW - margin;
    const pillY = margin;

    page.drawRectangle({
      x: pillX,
      y: pillY,
      width: pillW,
      height: pillH,
      color: PILL_BG,
      opacity: 0.82,
      borderWidth: 0,
    });

    page.drawText(label, {
      x: pillX + padX,
      y: pillY + padY + 1,
      size: fontSize,
      font: monoFont,
      color: PILL_TEXT,
    });

    // Attach standard PDF /Link URI annotation covering the pill rectangle
    const url = buildYouTubeTimestampUrl(videoId, slide.timestampSec);
    const linkAnnot = pdfDoc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [pillX, pillY, pillX + pillW, pillY + pillH],
      Border: [0, 0, 0],
      A: {
        Type: "Action",
        S: "URI",
        URI: PDFString.of(url),
      },
    });
    const linkRef = pdfDoc.context.register(linkAnnot);

    const existingAnnots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (existingAnnots) {
      existingAnnots.push(linkRef);
    } else {
      page.node.set(PDFName.of("Annots"), pdfDoc.context.obj([linkRef]));
    }

    onProgress?.(i + 1, ordered.length);
  }

  const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    pageCount: ordered.length,
    byteSize: pdfBytes.byteLength,
  };
}
