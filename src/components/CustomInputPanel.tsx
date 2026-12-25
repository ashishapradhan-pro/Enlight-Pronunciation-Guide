import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileText, Image as ImageIcon, Loader2, Upload, X } from 'lucide-react';
import type { CustomPdfDeck } from '../types';
import { extractPdfDeck } from '../utils/pdfExtractor';
import { extractImageDeck } from '../utils/imageExtractor';

export type CustomInputMode = 'text' | 'pdf' | 'image';

interface CustomInputPanelProps {
  onClose: () => void;
  onSubmitCustomSentence: (text: string) => void;
  onLoadPdfDeck: (deck: CustomPdfDeck, startIndex?: number) => void;
  initialMode?: CustomInputMode;
}

export default function CustomInputPanel({
  onClose,
  onSubmitCustomSentence,
  onLoadPdfDeck,
  initialMode = 'text',
}: CustomInputPanelProps) {
  const [mode, setMode] = useState<CustomInputMode>(initialMode);
  const [customDraft, setCustomDraft] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [parseStatus, setParseStatus] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [parsedDeck, setParsedDeck] = useState<CustomPdfDeck | null>(null);
  const [lastPdfFile, setLastPdfFile] = useState<File | null>(null);

  const customInputRef = useRef<HTMLTextAreaElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const handedOffUrlRef = useRef<string | null>(null);
  const pendingPreviewRef = useRef<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setUploadError(null);
  }, [initialMode]);

  useEffect(() => {
    if (mode === 'text') {
      window.setTimeout(() => customInputRef.current?.focus(), 40);
    }
  }, [mode]);

  useEffect(() => {
    pendingPreviewRef.current = parsedDeck?.previewUrl ?? null;
  }, [parsedDeck]);

  // Revoke any un-handed-off image preview URL when closing/unmounting
  useEffect(() => {
    return () => {
      if (pendingPreviewRef.current && pendingPreviewRef.current !== handedOffUrlRef.current) {
        URL.revokeObjectURL(pendingPreviewRef.current);
      }
    };
  }, []);

  const clearPendingDeck = () => {
    if (parsedDeck?.previewUrl && parsedDeck.previewUrl !== handedOffUrlRef.current) {
      URL.revokeObjectURL(parsedDeck.previewUrl);
    }
    setParsedDeck(null);
    setParseStatus(null);
    setUploadError(null);
    setLastPdfFile(null);
  };

  const switchMode = (nextMode: CustomInputMode) => {
    if (nextMode === mode) return;
    clearPendingDeck();
    setMode(nextMode);
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customDraft.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 3) return;
    onSubmitCustomSentence(cleaned);
    setCustomDraft('');
    onClose();
  };

  const handleFileSelected = async (
    file: File | null,
    kind: 'pdf' | 'image',
    forceVisual = false
  ) => {
    if (!file) return;
    if (parsedDeck?.previewUrl && parsedDeck.previewUrl !== handedOffUrlRef.current) {
      URL.revokeObjectURL(parsedDeck.previewUrl);
    }
    setParsedDeck(null);
    setUploadError(null);
    setParseStatus(
      kind === 'pdf'
        ? forceVisual
          ? 'Preparing pages for visual reading...'
          : 'Opening PDF document...'
        : 'Extracting sentences cleanly in reading order.'
    );
    setIsParsing(true);
    if (kind === 'pdf') {
      setLastPdfFile(file);
    } else {
      setLastPdfFile(null);
    }

    try {
      const deck =
        kind === 'pdf'
          ? await extractPdfDeck(file, {
              forceVisual,
              onProgress: (status) => setParseStatus(status),
            })
          : await extractImageDeck(file);
      setParsedDeck(deck);
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : kind === 'pdf'
          ? 'Could not extract text from that PDF.'
          : 'Could not extract text from that image.'
      );
    } finally {
      setIsParsing(false);
      setParseStatus(null);
      if (pdfInputRef.current) pdfInputRef.current.value = '';
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const handleLoadDeck = (deck: CustomPdfDeck, startIndex = 0) => {
    handedOffUrlRef.current = deck.previewUrl ?? null;
    onLoadPdfDeck(deck, startIndex);
    onClose();
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0] ?? null;
    void handleFileSelected(file, mode === 'image' ? 'image' : 'pdf');
  };

  const isImageMode = mode === 'image';

  return (
    <div className="bg-white border border-[#CBD5E1] rounded-xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2.5">
          <div
            role="tablist"
            aria-label="Custom input method"
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F1F5F9]"
          >
            {(
              [
                { id: 'text', label: 'Write Sentence' },
                { id: 'pdf', label: 'Upload PDF' },
                { id: 'image', label: 'Upload Image' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={mode === tab.id}
                onClick={() => switchMode(tab.id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === tab.id
                    ? 'bg-white text-[#0F172A] shadow-sm'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <p className="text-sm text-[#475569]">
            {mode === 'text'
              ? 'Paste a line from homework, a presentation, or any phrase you want to say clearly.'
              : mode === 'pdf'
              ? 'Upload a PDF to extract its sentences cleanly. Scanned or custom-encoded fonts are read visually automatically.'
              : 'Upload a photo or screenshot of printed text to extract every readable sentence for practice.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="p-2 text-[#64748B] hover:text-[#0F172A] rounded-lg hover:bg-[#F1F5F9] transition-colors shrink-0 cursor-pointer"
          aria-label="Close custom input panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {mode === 'text' ? (
        <form onSubmit={handleTextSubmit} className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
          <div className="flex-1">
            <label htmlFor="custom-sentence-input" className="sr-only">
              Custom sentence
            </label>
            <textarea
              ref={customInputRef}
              id="custom-sentence-input"
              value={customDraft}
              onChange={(e) => setCustomDraft(e.target.value)}
              rows={2}
              maxLength={280}
              placeholder="Example: Although the rhythm felt unfamiliar, I practiced it carefully."
              className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-[15px] text-[#0F172A] placeholder:text-[#94A3B8] focus:bg-white focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15 resize-none"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] rounded-lg hover:bg-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={customDraft.trim().length < 3}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#CBD5E1] disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Load Sentence
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          {!parsedDeck ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
                isDragging
                  ? 'border-[#1D4ED8] bg-[#EFF6FF]/60'
                  : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#94A3B8]'
              }`}
            >
              {isImageMode ? (
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="sr-only"
                  id="custom-image-upload"
                  onChange={(e) => void handleFileSelected(e.target.files?.[0] ?? null, 'image')}
                />
              ) : (
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="sr-only"
                  id="custom-pdf-upload"
                  onChange={(e) => void handleFileSelected(e.target.files?.[0] ?? null, 'pdf')}
                />
              )}

              {isParsing ? (
                <div className="flex flex-col items-center gap-2.5 text-sm text-[#334155]">
                  <Loader2 className="w-6 h-6 animate-spin text-[#1D4ED8]" aria-hidden="true" />
                  <p className="font-medium">
                    {isImageMode
                      ? 'Reading text from your image...'
                      : 'Reading text from your PDF...'}
                  </p>
                  <p className="text-xs text-[#64748B]">
                    {parseStatus ||
                      (isImageMode
                        ? 'Extracting sentences cleanly in reading order.'
                        : 'Decoding fonts and checking text quality.')}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white border border-[#E2E8F0] flex items-center justify-center text-[#1D4ED8]">
                    <Upload className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-[#0F172A]">
                      {isImageMode
                        ? 'Drop an image here, or choose a photo or screenshot'
                        : 'Drop a PDF file here, or choose one from your device'}
                    </p>
                    <p className="text-xs text-[#64748B]">
                      {isImageMode
                        ? 'Supports JPG, PNG, WebP, or GIF up to 15 MB (book pages, slides, worksheets).'
                        : 'Supports digital and scanned PDFs up to 25 MB, including custom fonts.'}
                    </p>
                  </div>
                  <label
                    htmlFor={isImageMode ? 'custom-image-upload' : 'custom-pdf-upload'}
                    className="mt-1 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isImageMode ? (
                      <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{isImageMode ? 'Choose Image' : 'Choose PDF'}</span>
                  </label>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
                <div className="flex items-center gap-3 min-w-0">
                  {parsedDeck.previewUrl ? (
                    <img
                      src={parsedDeck.previewUrl}
                      alt={parsedDeck.fileName}
                      className="w-11 h-11 rounded-lg object-cover border border-[#E2E8F0] shrink-0"
                    />
                  ) : (
                    <FileText className="w-4 h-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0F172A] truncate">
                      {parsedDeck.fileName}
                    </p>
                    <p className="text-xs text-[#64748B] tabular-nums">
                      {parsedDeck.sourceType === 'image'
                        ? `${parsedDeck.sentences.length} ${parsedDeck.sentences.length === 1 ? 'sentence' : 'sentences'} extracted from image`
                        : `${parsedDeck.pageCount} ${parsedDeck.pageCount === 1 ? 'page' : 'pages'} · ${parsedDeck.sentences.length} ${parsedDeck.sentences.length === 1 ? 'sentence' : 'sentences'} extracted${
                            parsedDeck.extractionMode === 'visual'
                              ? ' · Read visually'
                              : parsedDeck.extractionMode === 'hybrid'
                              ? ' · Text + visual'
                              : ''
                          }`}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {parsedDeck.sourceType !== 'image' &&
                    lastPdfFile &&
                    parsedDeck.extractionMode !== 'visual' && (
                      <button
                        type="button"
                        onClick={() => void handleFileSelected(lastPdfFile, 'pdf', true)}
                        className="px-3 py-2 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] rounded-lg hover:bg-[#EFF6FF] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Re-read visually
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={clearPendingDeck}
                    className="px-3 py-2 text-xs font-medium text-[#475569] hover:text-[#0F172A] rounded-lg hover:bg-[#F1F5F9] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {parsedDeck.sourceType === 'image' ? 'Pick another image' : 'Pick another PDF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLoadDeck(parsedDeck, 0)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Start Reading
                  </button>
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto divide-y divide-[#F1F5F9] border border-[#E2E8F0] rounded-xl">
                {parsedDeck.sentences.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleLoadDeck(parsedDeck, idx)}
                    className="w-full text-left px-4 py-3 hover:bg-[#F8FAFC] transition-colors flex items-start gap-3 cursor-pointer"
                  >
                    <span className="font-mono text-xs text-[#64748B] pt-0.5 tabular-nums w-8 shrink-0">
                      {idx + 1}.
                    </span>
                    <span className="text-sm text-[#0F172A] leading-relaxed flex-1 min-w-0">
                      {item.text}
                    </span>
                    {item.sourcePage && (
                      <span className="text-[11px] font-medium text-[#64748B] whitespace-nowrap shrink-0 pt-0.5 tabular-nums">
                        p. {item.sourcePage}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {uploadError && (
            <div
              role="alert"
              className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239] flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{uploadError}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
