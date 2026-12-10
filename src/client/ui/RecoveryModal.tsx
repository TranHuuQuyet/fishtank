import { useEffect, useRef, useState } from 'preact/hooks';
import type { VolatileBrowserInfo } from '../net/apiClient.js';

export interface RecoveryModalProps {
  readonly isOpen: boolean;
  readonly hasLiveFish: boolean;
  readonly initialTab: 'backup' | 'recover';
  readonly latestRecoveryCode: string | null;
  readonly volatileBrowser: VolatileBrowserInfo;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  readonly onRotate: () => void;
  readonly onRecover: (code: string) => void;
  readonly onCopied: () => void;
  readonly onCopyFailed?: () => void;
}

export function RecoveryModal({
  isOpen,
  hasLiveFish,
  initialTab,
  latestRecoveryCode,
  volatileBrowser,
  busy,
  error,
  onClose,
  onRotate,
  onRecover,
  onCopied,
  onCopyFailed,
}: RecoveryModalProps) {
  const [tab, setTab] = useState<'backup' | 'recover'>(initialTab);
  const [inputCode, setInputCode] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTab(hasLiveFish ? initialTab : 'recover');
  }, [isOpen, hasLiveFish, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    if (tab === 'recover') {
      inputRef.current?.focus();
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, tab, busy, onClose]);

  if (!isOpen) return null;

  const showVolatileWarning = volatileBrowser.isIosSafari || volatileBrowser.isInApp;

  const handleCopy = async () => {
    if (!latestRecoveryCode) return;
    try {
      await navigator.clipboard.writeText(latestRecoveryCode);
      onCopied();
      return;
    } catch {
      // Fallback for non-secure contexts or restricted clipboard permissions
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = latestRecoveryCode;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (copied) {
        onCopied();
        return;
      }
    } catch {
      // Ignore fallback error and surface copy failure honestly
    }
    onCopyFailed?.();
  };

  const handleRecoverSubmit = (ev: Event) => {
    ev.preventDefault();
    const cleaned = inputCode.trim();
    if (!cleaned || busy) return;
    onRecover(cleaned);
  };

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="recovery-title">
      <div class="modal-card">
        <div class="modal-header">
          <h2 id="recovery-title" class="modal-title">
            Mã Khôi Phục Cá
          </h2>
          <button
            type="button"
            class="btn btn--sm btn--ghost"
            onClick={onClose}
            disabled={busy}
            aria-label="Đóng cửa sổ mã khôi phục"
          >
            [X]
          </button>
        </div>

        {showVolatileWarning && (
          <div class="warning-box" role="note">
            [!] Bạn đang mở từ{' '}
            {volatileBrowser.isInApp
              ? 'trình duyệt trong ứng dụng (Zalo/Facebook/WebView)'
              : 'Safari trên iOS'}
            . Dữ liệu trình duyệt có thể tự xóa sau vài ngày — hãy sao lưu Mã khôi phục vào ghi chú!
          </div>
        )}

        {hasLiveFish && (
          <div class="tab-row" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'backup'}
              class={`btn btn--sm${tab === 'backup' ? ' btn--primary' : ''}`}
              onClick={() => setTab('backup')}
            >
              Lưu mã của tôi
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'recover'}
              class={`btn btn--sm${tab === 'recover' ? ' btn--primary' : ''}`}
              onClick={() => setTab('recover')}
            >
              Khôi phục cá khác
            </button>
          </div>
        )}

        {tab === 'backup' && hasLiveFish ? (
          <div class="field-group">
            {latestRecoveryCode ? (
              <>
                <span class="field-label">Mã khôi phục hiện tại (hãy lưu lại ngay):</span>
                <div class="code-display">
                  <span>{latestRecoveryCode}</span>
                  <button type="button" class="btn btn--sm btn--emerald" onClick={handleCopy}>
                    Sao chép
                  </button>
                </div>
              </>
            ) : (
              <p class="field-label">
                Vì lý do bảo mật, máy chủ chỉ lưu mã băm SHA-256 nên không thể hiển thị lại mã cũ.
                Nếu bạn quên mã cũ, hãy tạo mã mới (mã cũ sẽ hết hiệu lực ngay lập tức).
              </p>
            )}

            {error && (
              <span class="feedback-error" role="alert">
                {error}
              </span>
            )}

            <div class="modal-footer">
              <button type="button" class="btn" onClick={onRotate} disabled={busy}>
                {busy ? 'Đang tạo mã...' : 'Tạo mã mới (Xoay mã)'}
              </button>
              <button type="button" class="btn btn--primary" onClick={onClose} disabled={busy}>
                Đã lưu xong
              </button>
            </div>
          </div>
        ) : (
          <form class="field-group" onSubmit={handleRecoverSubmit}>
            <label htmlFor="recover-code-input" class="field-label">
              Nhập mã khôi phục (định dạng FISH-XXXX-XXXX-XXXX)
            </label>
            <input
              ref={inputRef}
              id="recover-code-input"
              class="text-input"
              type="text"
              placeholder="FISH-XXXX-XXXX-XXXX"
              value={inputCode}
              onInput={(ev) => setInputCode((ev.currentTarget as HTMLInputElement).value)}
              autoComplete="off"
              spellcheck={false}
            />
            <span class="field-label">
              Khôi phục sẽ tự động chuyển quyền điều khiển cá sang thiết bị này (thu hồi phiên cũ).
              Nếu cá đã chết offline, bạn vẫn sẽ xem được Báo tử.
            </span>

            {error && (
              <span class="feedback-error" role="alert">
                {error}
              </span>
            )}

            <div class="modal-footer">
              <button type="button" class="btn" onClick={onClose} disabled={busy}>
                Đóng
              </button>
              <button
                type="submit"
                class="btn btn--primary"
                disabled={busy || inputCode.trim().length < 8}
              >
                {busy ? 'Đang khôi phục...' : 'Khôi phục cá'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
