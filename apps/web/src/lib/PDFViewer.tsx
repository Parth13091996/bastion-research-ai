import api from '@/api/axios';
import React, { useEffect, useRef, useState } from "react";

interface PDFViewerProps {
  pdfUrl: string;
}

declare global {
  interface Window {
    pdfjsLib: any;
  }
}

const PDFViewer: React.FC<PDFViewerProps> = ({ pdfUrl }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const renderIdRef = useRef(0);
  const getClampedDpr = () =>
    typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;

  const [zoomLevel, setZoomLevel] = useState(getClampedDpr);
  const pdfDocRef = useRef<any>(null);
  const documentUrlRef = useRef<string>();
  const observerRef = useRef<IntersectionObserver | null>(null);

  const handleGoBack = () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      window.location.assign("/user/app/scratch-pad");
    }
  };

  // Detect actual DPR changes (ignore iOS address-bar resize events)
  useEffect(() => {
    let resizeTimer: NodeJS.Timeout;

    const handleZoomChange = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const newZoom = getClampedDpr();
        setZoomLevel((prev) => (prev === newZoom ? prev : newZoom));
      }, 200);
    };

    window.addEventListener("resize", handleZoomChange);

    return () => {
      window.removeEventListener("resize", handleZoomChange);
      clearTimeout(resizeTimer);
    };
  }, []);

  useEffect(() => {
    const currentRenderId = ++renderIdRef.current;
    if (documentUrlRef.current !== pdfUrl) { pdfDocRef.current?.destroy?.(); pdfDocRef.current = null; documentUrlRef.current = pdfUrl; }

    const loadPDFJS = async () => {
      if (typeof window.pdfjsLib === "undefined") {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Failed to load PDF.js"));
          document.head.appendChild(script);
        });
      }

      const pdfLib = window.pdfjsLib;
      pdfLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

      renderPDF(pdfLib, currentRenderId);
    };

    const renderPDF = async (pdfLib: any, renderId: number) => {
      if (!containerRef.current) return;

      try {
        setLoading(true);
        setError(null);
        containerRef.current.innerHTML = "";

        // Load PDF only once and cache it
        if (!pdfDocRef.current) {
          const parsed = new URL(pdfUrl, window.location.origin);
          const ownApi = new URL(import.meta.env.VITE_API_BASE_URL || 'https://dev-api.bastionresearch.in', window.location.origin);
          const protectedResource = parsed.origin === ownApi.origin && parsed.pathname.startsWith('/api/research-assets/');
          const source = protectedResource ? { data: new Uint8Array((await api.get(pdfUrl, { responseType: 'arraybuffer' })).data) } : { url: pdfUrl };
          if (renderId !== renderIdRef.current) return;
          const loadingTask = pdfLib.getDocument(source);
          pdfDocRef.current = await loadingTask.promise;
        }

        const pdf = pdfDocRef.current;
        const isMobile = window.innerWidth < 768;
        const baseScale = isMobile ? 1.25 : 1.5;
        const desiredScale = Math.min(baseScale * zoomLevel, isMobile ? 2.2 : 3);
        const maxCanvasPixels = isMobile ? 1_800_000 : 8_000_000;

        observerRef.current?.disconnect();
        observerRef.current = null;

        const renderPageIntoWrapper = async (
          pageNumber: number,
          wrapper: HTMLDivElement,
          canvas: HTMLCanvasElement
        ) => {
          if (renderId !== renderIdRef.current) return;
          if (wrapper.dataset.rendered === "true" || wrapper.dataset.rendering === "true") {
            return;
          }
          wrapper.dataset.rendering = "true";

          try {
            const page = await pdf.getPage(pageNumber);
            if (renderId !== renderIdRef.current) return;

            const unscaledViewport = page.getViewport({ scale: 1 });
            const maxScaleForMemory = Math.sqrt(
              maxCanvasPixels / Math.max(1, unscaledViewport.width * unscaledViewport.height)
            );
            const scale = Math.min(desiredScale, maxScaleForMemory);
            const viewport = page.getViewport({ scale });

            if (isMobile) {
              // On iOS/mobile, render directly to a single memory-bounded canvas (no tempCanvas / getImageData)
              const ctx = canvas.getContext("2d");
              if (!ctx) throw new Error("Canvas 2D context unavailable");
              canvas.width = Math.max(1, Math.floor(viewport.width));
              canvas.height = Math.max(1, Math.floor(viewport.height));

              await page.render({
                canvasContext: ctx,
                viewport,
              }).promise;
            } else {
              const tempCanvas = document.createElement("canvas");
              const tempContext = tempCanvas.getContext("2d");
              if (!tempContext) throw new Error("Canvas 2D context unavailable");
              tempCanvas.width = Math.max(1, Math.floor(viewport.width));
              tempCanvas.height = Math.max(1, Math.floor(viewport.height));

              await page.render({
                canvasContext: tempContext,
                viewport,
              }).promise;

              // Crop top and bottom margins on desktop
              const imgData = tempContext.getImageData(
                0,
                0,
                tempCanvas.width,
                tempCanvas.height
              );

              let top = 0,
                bottom = tempCanvas.height - 1,
                foundTop = false;

              for (let y = 0; y < tempCanvas.height; y++) {
                for (let x = 0; x < tempCanvas.width; x++) {
                  const i = (y * tempCanvas.width + x) * 4;
                  const [r, g, b, a] = [
                    imgData.data[i],
                    imgData.data[i + 1],
                    imgData.data[i + 2],
                    imgData.data[i + 3],
                  ];
                  if (!(r > 240 && g > 240 && b > 240) && a > 0) {
                    top = y;
                    foundTop = true;
                    break;
                  }
                }
                if (foundTop) break;
              }

              for (let y = tempCanvas.height - 1; y >= 0; y--) {
                for (let x = 0; x < tempCanvas.width; x++) {
                  const i = (y * tempCanvas.width + x) * 4;
                  const [r, g, b, a] = [
                    imgData.data[i],
                    imgData.data[i + 1],
                    imgData.data[i + 2],
                    imgData.data[i + 3],
                  ];
                  if (!(r > 240 && g > 240 && b > 240) && a > 0) {
                    bottom = y;
                    break;
                  }
                }
                if (bottom < tempCanvas.height - 1) break;
              }

              const croppedHeight = Math.max(1, bottom - top + 1);
              const context = canvas.getContext("2d");
              if (!context) throw new Error("Canvas 2D context unavailable");
              canvas.width = tempCanvas.width;
              canvas.height = croppedHeight;

              context.drawImage(
                tempCanvas,
                0,
                top,
                tempCanvas.width,
                croppedHeight,
                0,
                0,
                tempCanvas.width,
                croppedHeight
              );

              tempCanvas.width = 0;
              tempCanvas.height = 0;
            }

            wrapper.dataset.rendered = "true";
          } finally {
            delete wrapper.dataset.rendering;
          }
        };

        // Keep at most 6 rendered canvases in memory on mobile to avoid iOS WebKit JetSam OOM crashes
        const activeMobilePages: Array<{
          wrapper: HTMLDivElement;
          canvas: HTMLCanvasElement;
        }> = [];

        const firstPage = await pdf.getPage(1);
        const firstViewport = firstPage.getViewport({ scale: 1 });
        const defaultAspectRatio = `${firstViewport.width} / ${firstViewport.height}`;

        const pageEntries: Array<{
          pageNumber: number;
          wrapper: HTMLDivElement;
          canvas: HTMLCanvasElement;
        }> = [];

        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
          if (renderId !== renderIdRef.current) return;

          const canvas = document.createElement("canvas");
          canvas.style.width = "100%";
          canvas.style.height = "auto";
          canvas.style.maxWidth = "920px";
          canvas.style.borderRadius = "6px";
          canvas.style.boxShadow = "0 1px 4px rgba(0,0,0,0.15)";
          canvas.style.backgroundColor = "#fff";
          canvas.style.imageRendering = "high-quality";
          canvas.style.aspectRatio = defaultAspectRatio;

          const wrapper = document.createElement("div");
          wrapper.className = "pdf-page";
          wrapper.style.position = "relative";
          wrapper.style.width = "100%";
          wrapper.style.display = "flex";
          wrapper.style.justifyContent = "center";
          wrapper.style.overflow = "hidden";
          wrapper.style.marginBottom = "20px";

          // 🔒 Transparent overlay to block right-click/save
          const overlay = document.createElement("div");
          overlay.style.position = "absolute";
          overlay.style.top = "0";
          overlay.style.left = "0";
          overlay.style.width = "100%";
          overlay.style.height = "100%";
          overlay.style.background = "rgba(255,255,255,0)";
          overlay.style.cursor = "default";
          overlay.oncontextmenu = (e) => e.preventDefault();

          wrapper.appendChild(canvas);
          wrapper.appendChild(overlay);
          containerRef.current.appendChild(wrapper);
          pageEntries.push({ pageNumber, wrapper, canvas });
        }

        if (isMobile && typeof IntersectionObserver !== "undefined") {
          const observer = new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const idx = Number((entry.target as HTMLElement).dataset.pageIndex);
                const item = pageEntries[idx];
                if (!item) continue;

                void renderPageIntoWrapper(item.pageNumber, item.wrapper, item.canvas).then(() => {
                  if (!activeMobilePages.some((p) => p.wrapper === item.wrapper)) {
                    activeMobilePages.push({ wrapper: item.wrapper, canvas: item.canvas });
                  }
                  while (activeMobilePages.length > 6) {
                    const oldest = activeMobilePages.shift();
                    if (oldest && oldest.wrapper !== item.wrapper) {
                      oldest.canvas.width = 0;
                      oldest.canvas.height = 0;
                      delete oldest.wrapper.dataset.rendered;
                    }
                  }
                });
              }
            },
            { rootMargin: "600px 0px" }
          );
          observerRef.current = observer;

          pageEntries.forEach((item, idx) => {
            item.wrapper.dataset.pageIndex = String(idx);
            observer.observe(item.wrapper);
          });

          // Render first 2 pages immediately so initial view is ready
          for (let i = 0; i < Math.min(2, pageEntries.length); i++) {
            const item = pageEntries[i];
            await renderPageIntoWrapper(item.pageNumber, item.wrapper, item.canvas);
            activeMobilePages.push({ wrapper: item.wrapper, canvas: item.canvas });
          }
        } else {
          for (const item of pageEntries) {
            if (renderId !== renderIdRef.current) return;
            await renderPageIntoWrapper(item.pageNumber, item.wrapper, item.canvas);
          }
        }

        setLoading(false);
      } catch (err) {
        console.error(err);
        setError("Failed to load PDF");
        setLoading(false);
      }
    };

    loadPDFJS();

    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, [pdfUrl, zoomLevel]); // Re-render when zoom changes

  return (
    <div
      className="pdf-viewer"
      onContextMenu={(e) => e.preventDefault()}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "flex-start",
        padding: "20px",
        minHeight: "100vh",
        backgroundColor: "#ffffff",
      }}
    >
      <div
        className="w-full flex items-center mb-4"
        style={{
          position: "sticky",
          top: 0,
          backgroundColor: "transparent",
          padding: "10px 0",
          zIndex: 20,
        }}
      >
        <button
          onClick={handleGoBack}
          className="text-xs px-3 py-1 bg-white border border-gray-300 rounded shadow-md text-blue-900 font-medium cursor-pointer hover:bg-gray-50"
          aria-label="Go back"
        >
          ← Go Back
        </button>
      </div>

      {loading && (
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-gray-900"></div>
        </div>
      )}

      {error && <div style={{ color: "red" }}>{error}</div>}

      <div
        ref={containerRef}
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "20px",
          maxWidth: "920px",
          width: "100%",
        }}
      />
    </div>
  );
};

export default PDFViewer;