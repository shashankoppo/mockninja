import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

GlobalWorkerOptions.workerSrc = pdfWorker;

interface PyqPdfViewerProps {
  url: string;
  title: string;
}

export function PyqPdfViewer({ url, title }: PyqPdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1.15);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDoc(null);
    setPage(1);

    const task = getDocument({ url, withCredentials: false });
    task.promise
      .then((loaded) => {
        if (cancelled) {
          void loaded.destroy();
          return;
        }
        setDoc(loaded);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setError('This paper could not be opened in the viewer. Try again in a moment.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [url]);

  useEffect(() => {
    if (!doc || !canvasRef.current) return;
    let cancelled = false;
    const canvas = canvasRef.current;

    void doc.getPage(page).then((pdfPage) => {
      if (cancelled) return;
      const viewport = pdfPage.getViewport({ scale });
      const context = canvas.getContext('2d');
      if (!context) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      return pdfPage.render({ canvasContext: context, viewport }).promise;
    }).catch(() => {
      if (!cancelled) setError('This page could not be rendered.');
    });

    return () => {
      cancelled = true;
    };
  }, [doc, page, scale]);

  if (loading) return <Skeleton className="h-[70vh] w-full" />;
  if (error) {
    return (
      <div className="rounded-2xl border border-red-300/20 bg-red-500/10 p-8 text-center text-red-100">
        {error}
      </div>
    );
  }

  const pageCount = doc?.numPages ?? 1;

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0b0c14]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-3 py-2.5 sm:px-4">
        <p className="min-w-0 truncate text-sm font-medium text-white">{title}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setPage((n) => Math.max(1, n - 1))} disabled={page <= 1} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-20 text-center text-xs text-navy-300">Page {page} / {pageCount}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setPage((n) => Math.min(pageCount, n + 1))} disabled={page >= pageCount} aria-label="Next page">
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setScale((n) => Math.max(0.7, Number((n - 0.15).toFixed(2))))} aria-label="Zoom out">
            <ZoomOut className="h-4 w-4" />
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setScale((n) => Math.min(2.4, Number((n + 0.15).toFixed(2))))} aria-label="Zoom in">
            <ZoomIn className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="max-h-[78vh] overflow-auto bg-[#11121c] p-3 sm:p-5">
        <canvas ref={canvasRef} className="mx-auto max-w-full shadow-2xl" />
      </div>
    </div>
  );
}
