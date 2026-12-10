import { useEffect, useRef } from 'preact/hooks';
import { EVOLUTION_TIERS, type DeathLog } from '../../shared/index.js';
import { getUiTierColorForTheme, type TankTheme } from '../theme/themes.js';

function formatLivedDuration(livedMs: number): string {
  const totalSec = Math.max(0, Math.floor(livedMs / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days} ngày ${hours} giờ`;
  if (hours > 0) return `${hours} giờ ${mins} phút`;
  return `${mins} phút`;
}

function describeCause(log: DeathLog): string {
  if (log.cause === 'starved') {
    return 'Chết đói sau hơn 12 giờ không được cho ăn.';
  }
  if (log.cause === 'eaten') {
    return 'Bị cá lớn hơn nuốt chửng trong Giờ đi săn.';
  }
  return 'Bị cá bằng điểm cắn tụt điểm về 0 trong Giờ đi săn.';
}

export interface DeathLogModalProps {
  readonly deathLog: DeathLog | null;
  readonly theme: TankTheme;
  readonly busy: boolean;
  readonly onRespawn: () => void;
  readonly onDismiss: () => void;
}

export function DeathLogModal({ deathLog, theme, busy, onRespawn, onDismiss }: DeathLogModalProps) {
  const respawnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!deathLog) return;
    respawnRef.current?.focus();
  }, [deathLog]);

  if (!deathLog) return null;

  const killerTierInfo =
    deathLog.killerTier !== null
      ? EVOLUTION_TIERS.find((t) => t.tier === deathLog.killerTier)
      : undefined;

  return (
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="death-log-title">
      <div class="modal-card">
        <div class="modal-header">
          <h2 id="death-log-title" class="modal-title modal-title--danger">
            [x_x] Cá của bạn đã rời bể
          </h2>
        </div>

        <p class="death-summary">
          <strong>{deathLog.fishName}</strong> — {describeCause(deathLog)}
        </p>

        <div class="death-stats">
          <div>
            <span class="death-stat-label">Điểm cao nhất đạt được</span>
            <span class="death-stat-val">{deathLog.peakPoints} điểm</span>
          </div>
          <div>
            <span class="death-stat-label">Thời gian sống sót</span>
            <span class="death-stat-val">{formatLivedDuration(deathLog.livedMs)}</span>
          </div>
          {deathLog.killerName && (
            <div class="death-stat-full">
              <span class="death-stat-label">Kẻ săn mồi</span>
              <span
                class="death-stat-val"
                style={{
                  color: killerTierInfo
                    ? getUiTierColorForTheme(theme, killerTierInfo.tier)
                    : 'var(--accent-danger)',
                }}
              >
                {deathLog.killerName}
                {killerTierInfo ? ` (${killerTierInfo.label})` : ''}
              </span>
            </div>
          )}
        </div>

        <div class="modal-footer">
          <button type="button" class="btn" onClick={onDismiss} disabled={busy}>
            Chỉ ngắm bể
          </button>
          <button
            ref={respawnRef}
            type="button"
            class="btn btn--primary"
            onClick={onRespawn}
            disabled={busy}
          >
            Tạo cá mới
          </button>
        </div>
      </div>
    </div>
  );
}
