import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ALLOWED_ASCII_SPECIAL_CHARS,
  FISH_PRESETS,
  MAX_ASCII_COLS,
  MAX_ASCII_ROWS,
  MAX_NAME_LENGTH,
  generateRandomFishGrid,
  mirrorAsciiLines,
  validateAndNormalizeAsciiGrid,
  validateFishName,
} from '../../shared/index.js';

const PALETTE_CHARS = ALLOWED_ASCII_SPECIAL_CHARS.split('');
const ALLOWED_SET = new Set(PALETTE_CHARS);

function stringToMatrix(gridStr: string): string[][] {
  const matrix: string[][] = Array.from({ length: MAX_ASCII_ROWS }, () =>
    Array.from({ length: MAX_ASCII_COLS }, () => ' '),
  );
  const lines = gridStr.replace(/\r\n/g, '\n').split('\n');
  const startRow = Math.max(0, Math.floor((MAX_ASCII_ROWS - lines.length) / 2));
  const maxWidth = lines.reduce((m, l) => Math.max(m, l.length), 0);
  const startCol = Math.max(0, Math.floor((MAX_ASCII_COLS - maxWidth) / 2));

  for (let r = 0; r < lines.length && startRow + r < MAX_ASCII_ROWS; r += 1) {
    const chars = Array.from(lines[r] ?? '');
    for (let c = 0; c < chars.length && startCol + c < MAX_ASCII_COLS; c += 1) {
      const ch = chars[c] ?? ' ';
      matrix[startRow + r]![startCol + c] = ALLOWED_SET.has(ch) ? ch : ' ';
    }
  }
  return matrix;
}

function matrixToString(matrix: readonly (readonly string[])[]): string {
  return matrix.map((row) => row.join('')).join('\n');
}

export interface FishCreatorModalProps {
  readonly isOpen: boolean;
  readonly submitting: boolean;
  readonly serverError: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (payload: { readonly name: string; readonly grid: string }) => void;
}

export function FishCreatorModal({
  isOpen,
  submitting,
  serverError,
  onClose,
  onSubmit,
}: FishCreatorModalProps) {
  const [name, setName] = useState('');
  const [matrix, setMatrix] = useState<string[][]>(() => stringToMatrix(FISH_PRESETS[0].grid));
  const [cursor, setCursor] = useState<{ row: number; col: number }>({ row: 2, col: 0 });
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    nameInputRef.current?.focus();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, submitting, onClose]);

  const rawGrid = useMemo(() => matrixToString(matrix), [matrix]);
  const gridValidation = useMemo(() => validateAndNormalizeAsciiGrid(rawGrid), [rawGrid]);
  const nameValidation = useMemo(() => validateFishName(name), [name]);

  const previewRight = gridValidation.ok ? gridValidation.value.lines : ['(chưa hợp lệ)'];
  const previewLeft = useMemo(
    () => (gridValidation.ok ? mirrorAsciiLines(gridValidation.value.lines) : ['(chưa hợp lệ)']),
    [gridValidation],
  );

  if (!isOpen) return null;

  const setCell = (row: number, col: number, ch: string) => {
    setMatrix((prev) =>
      prev.map((line, rIdx) =>
        rIdx === row ? line.map((cell, cIdx) => (cIdx === col ? ch : cell)) : line,
      ),
    );
  };

  const advanceCursor = (row: number, col: number) => {
    if (col + 1 < MAX_ASCII_COLS) {
      setCursor({ row, col: col + 1 });
    } else if (row + 1 < MAX_ASCII_ROWS) {
      setCursor({ row: row + 1, col: 0 });
    }
  };

  const insertCharAtCursor = (ch: string) => {
    setCell(cursor.row, cursor.col, ch);
    advanceCursor(cursor.row, cursor.col);
  };

  const handleBackspace = () => {
    const current = matrix[cursor.row]?.[cursor.col] ?? ' ';
    if (current !== ' ') {
      setCell(cursor.row, cursor.col, ' ');
      return;
    }
    if (cursor.col > 0) {
      const prevCol = cursor.col - 1;
      setCell(cursor.row, prevCol, ' ');
      setCursor({ row: cursor.row, col: prevCol });
    } else if (cursor.row > 0) {
      const prevRow = cursor.row - 1;
      setCell(prevRow, MAX_ASCII_COLS - 1, ' ');
      setCursor({ row: prevRow, col: MAX_ASCII_COLS - 1 });
    }
  };

  const handleGridKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      setCursor((c) => ({ row: c.row, col: Math.min(MAX_ASCII_COLS - 1, c.col + 1) }));
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      setCursor((c) => ({ row: c.row, col: Math.max(0, c.col - 1) }));
    } else if (ev.key === 'ArrowDown' || ev.key === 'Enter') {
      ev.preventDefault();
      setCursor((c) => ({ row: Math.min(MAX_ASCII_ROWS - 1, c.row + 1), col: c.col }));
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setCursor((c) => ({ row: Math.max(0, c.row - 1), col: c.col }));
    } else if (ev.key === 'Backspace' || ev.key === 'Delete') {
      ev.preventDefault();
      handleBackspace();
    } else if (ev.key === ' ' || ALLOWED_SET.has(ev.key)) {
      ev.preventDefault();
      insertCharAtCursor(ev.key);
    }
  };

  const handleClear = () => {
    setMatrix(
      Array.from({ length: MAX_ASCII_ROWS }, () =>
        Array.from({ length: MAX_ASCII_COLS }, () => ' '),
      ),
    );
    setCursor({ row: 2, col: 0 });
  };

  const handleRandom = () => {
    setMatrix(stringToMatrix(generateRandomFishGrid()));
  };

  const canSubmit = !submitting && gridValidation.ok && nameValidation.ok;

  const handleFormSubmit = (ev: Event) => {
    ev.preventDefault();
    if (!canSubmit) return;
    onSubmit({ name: nameValidation.value, grid: gridValidation.value.grid });
  };

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="creator-title">
      <form class="modal-card" onSubmit={handleFormSubmit}>
        <div class="modal-header">
          <h2 id="creator-title" class="modal-title">
            Tạo Cá ASCII (5×10)
          </h2>
            <button
              type="button"
              class="btn btn--sm btn--ghost"
              onClick={onClose}
              disabled={submitting}
              aria-label="Đóng cửa sổ tạo cá"
            >
              [X]
            </button>
        </div>

        <div class="field-group">
          <label htmlFor="fish-name-input" class="field-label">
            <span>Tên cá (hiển thị trên đầu cá)</span>
            <span>
              {Array.from(name.trim()).length}/{MAX_NAME_LENGTH}
            </span>
          </label>
          <input
            ref={nameInputRef}
            id="fish-name-input"
            class="text-input"
            type="text"
            maxLength={32}
            placeholder="Ví dụ: Cá Kiếm, Sóng Ngầm..."
            value={name}
            onInput={(ev) => setName((ev.currentTarget as HTMLInputElement).value)}
            autoComplete="off"
          />
          {name.length > 0 && !nameValidation.ok && (
            <span class="feedback-error" role="alert">
              {nameValidation.error}
            </span>
          )}
        </div>

        <div class="field-group">
          <div class="creator-guide">
            <span>Đuôi</span>
            <span>Đầu / Miệng →</span>
          </div>
          <div
            class="ascii-grid-editor"
            tabIndex={0}
            role="grid"
            aria-label="Bảng vẽ cá ASCII 5 dòng 10 cột"
            onKeyDown={handleGridKeyDown}
          >
            {matrix.map((row, rIdx) =>
              row.map((ch, cIdx) => {
                const isActive = cursor.row === rIdx && cursor.col === cIdx;
                const isEmpty = ch === ' ';
                return (
                  <button
                    key={`${rIdx}-${cIdx}`}
                    type="button"
                    class={`ascii-cell${isEmpty ? ' ascii-cell--empty' : ''}${
                      isActive ? ' ascii-cell--active' : ''
                    }`}
                    onClick={() => setCursor({ row: rIdx, col: cIdx })}
                    aria-label={`Dòng ${rIdx + 1} cột ${cIdx + 1}: ${isEmpty ? 'trống' : ch}`}
                  >
                    {isEmpty ? '·' : ch}
                  </button>
                );
              }),
            )}
          </div>
          {gridValidation.ok ? (
            <span class="feedback-ok">
              Hợp lệ ({gridValidation.value.widthChars}×{gridValidation.value.heightLines},{' '}
              {gridValidation.value.nonSpaceCount} ký tự)
            </span>
          ) : (
            <span class="feedback-error" role="alert">
              {gridValidation.error}
            </span>
          )}
        </div>

        <div class="field-group">
          <div class="field-label">
            <span>Bảng 32 ký tự đặc biệt (chạm để vẽ)</span>
            <button type="button" class="btn btn--sm btn--emerald" onClick={handleRandom}>
              [?] Tự ghép ngẫu nhiên
            </button>
          </div>
          <div class="palette-grid" role="group" aria-label="Bảng 32 ký tự đặc biệt">
            {PALETTE_CHARS.map((ch) => (
              <button
                key={ch}
                type="button"
                class="palette-key"
                onClick={() => insertCharAtCursor(ch)}
                aria-label={`Chèn ký tự ${ch}`}
              >
                {ch}
              </button>
            ))}
          </div>
          <div class="palette-actions">
            <button type="button" class="btn btn--sm" onClick={() => insertCharAtCursor(' ')}>
              Khoảng trắng
            </button>
            <button type="button" class="btn btn--sm" onClick={handleBackspace}>
              [&lt;-] Xóa ô
            </button>
            <button type="button" class="btn btn--sm btn--ghost" onClick={handleClear}>
              Xóa hết
            </button>
          </div>
        </div>

        <div class="field-group">
          <span class="field-label">Mẫu dựng sẵn (chọn nhanh)</span>
          <div class="preset-strip">
            {FISH_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                class="btn btn--sm"
                onClick={() => setMatrix(stringToMatrix(preset.grid))}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div class="preview-pair">
          <div class="preview-box">
            <span class="preview-label">Bơi sang phải →</span>
            <pre class="preview-ascii">{previewRight.join('\n')}</pre>
          </div>
          <div class="preview-box">
            <span class="preview-label">← Tự lật khi bơi trái</span>
            <pre class="preview-ascii">{previewLeft.join('\n')}</pre>
          </div>
        </div>

        {serverError && (
          <div class="feedback-error" role="alert">
            {serverError}
          </div>
        )}

        <div class="modal-footer">
          <button type="button" class="btn" onClick={onClose} disabled={submitting}>
            Hủy
          </button>
          <button type="submit" class="btn btn--primary" disabled={!canSubmit}>
            {submitting ? 'Đang thả cá...' : 'Thả cá vào bể'}
          </button>
        </div>
      </form>
    </div>
  );
}
