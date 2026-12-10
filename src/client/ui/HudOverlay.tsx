import { useState } from 'preact/hooks';
import {
  ALLOWED_EMOTES,
  DAILY_FEED_POINTS_CAP,
  FEED_COOLDOWN_MS,
  PLANKTON_RAIN_FEED_BONUS,
  PLANKTON_RAIN_FEED_COOLDOWN_MS,
  SHIELD_BREAK_POINTS,
  SHIELD_MAX_AGE_MS,
  STARVATION_MS,
  getTierForPoints,
  type EmoteKind,
  type FishSelf,
  type HuntScheduleState,
  type LeaderboardEntry,
  type PlanktonRainState,
} from '../../shared/index.js';
import type { AudioMode } from '../audio/retroAudio.js';
import type { WsConnectionState } from '../net/wsClient.js';
import type { SelectedFishInfo } from '../render/tankCanvas.js';
import {
  TANK_THEMES,
  TANK_THEME_ORDER,
  formatAsciiBar,
  getNextThemeId,
  getUiTierColorForTheme,
  type TankTheme,
  type TankThemeId,
} from '../theme/themes.js';

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatHoursMins(ms: number): string {
  const totalMins = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}m` : `${m}m`;
}

export interface ToastNotice {
  readonly text: string;
  readonly tone: 'info' | 'warn' | 'danger';
}

export interface LiveFeedItem {
  readonly id: number;
  readonly text: string;
  readonly tone: 'info' | 'danger' | 'gold' | 'like';
  readonly x: number;
  readonly y: number;
}

export interface HudOverlayProps {
  readonly theme: TankTheme;
  readonly serverId: string;
  readonly fishCount: number;
  readonly maxFish: number;
  readonly wsStatus: WsConnectionState;
  readonly hunt: HuntScheduleState;
  readonly rain: PlanktonRainState;
  readonly serverNowMs: number;
  readonly leaderboard: readonly LeaderboardEntry[];
  readonly topLiked: readonly LeaderboardEntry[];
  readonly myFish: FishSelf | null;
  readonly followingFishId: number | null;
  readonly inspectedFish: SelectedFishInfo | null;
  readonly likedFishIds: ReadonlySet<number>;
  readonly likingFish: boolean;
  readonly feeding: boolean;
  readonly dashCooldownEndsAt: number;
  readonly emoteCooldownEndsAt: number;
  readonly feedItems: readonly LiveFeedItem[];
  readonly audioMode: AudioMode;
  readonly hudHidden: boolean;
  readonly toast: ToastNotice | null;
  readonly showDevTools: boolean;
  readonly devBusy: boolean;
  readonly onSelectTheme: (themeId: TankThemeId) => void;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFitTank: () => void;
  readonly onCycleAudio: () => void;
  readonly onToggleHudHidden: () => void;
  readonly onFocusRain: () => void;
  readonly onFeed: () => void;
  readonly onDash: () => void;
  readonly onEmote: (emote: EmoteKind) => void;
  readonly onLocateMine: () => void;
  readonly onFollowFish: (fishId: number | null) => void;
  readonly onLikeFish: (fishId: number) => void;
  readonly onCloseInspect: () => void;
  readonly onFocusFeedItem: (item: LiveFeedItem) => void;
  readonly onOpenCreator: () => void;
  readonly onOpenRecovery: (tab: 'backup' | 'recover') => void;
  readonly onSelectLeaderboardFish: (fishId: number) => void;
  readonly onDevSeed: (count: number) => void;
  readonly onDevHunt: (active: boolean) => void;
  readonly onDevRain: (active: boolean) => void;
}

export function HudOverlay({
  theme,
  serverId,
  fishCount,
  maxFish,
  wsStatus,
  hunt,
  rain,
  serverNowMs,
  leaderboard,
  topLiked,
  myFish,
  followingFishId,
  inspectedFish,
  likedFishIds,
  likingFish,
  feeding,
  dashCooldownEndsAt,
  emoteCooldownEndsAt,
  feedItems,
  audioMode,
  hudHidden,
  toast,
  showDevTools,
  devBusy,
  onSelectTheme,
  onZoomIn,
  onZoomOut,
  onFitTank,
  onCycleAudio,
  onToggleHudHidden,
  onFocusRain,
  onFeed,
  onDash,
  onEmote,
  onLocateMine,
  onFollowFish,
  onLikeFish,
  onCloseInspect,
  onFocusFeedItem,
  onOpenCreator,
  onOpenRecovery,
  onSelectLeaderboardFish,
  onDevSeed,
  onDevHunt,
  onDevRain,
}: HudOverlayProps) {
  const [lbOpen, setLbOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [lbTab, setLbTab] = useState<'points' | 'likes'>('points');
  const [devOpen, setDevOpen] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const serverLabel = serverId === 'server-1' ? 'S1' : serverId;
  const dotClass =
    wsStatus === 'open'
      ? 'status-dot--open'
      : wsStatus === 'closed'
        ? 'status-dot--closed'
        : 'status-dot--warn';
  const wsTitle =
    wsStatus === 'open'
      ? 'Đã kết nối thời gian thực'
      : wsStatus === 'reconnecting'
        ? 'Đang kết nối lại...'
        : 'Đang kết nối...';

  const huntRemainingMs =
    hunt.isHunting && hunt.huntEndsAt !== null
      ? Math.max(0, hunt.huntEndsAt - serverNowMs)
      : Math.max(0, hunt.nextHuntAt - serverNowMs);

  const rainRemainingMs =
    rain.active && rain.endsAt !== null
      ? Math.max(0, rain.endsAt - serverNowMs)
      : Math.max(0, rain.nextRainAt - serverNowMs);

  // My fish computed status
  const myTier = myFish ? getTierForPoints(myFish.points) : null;
  const myTierColor = myTier ? getUiTierColorForTheme(theme, myTier.tier) : undefined;
  const hasShield =
    myFish !== null &&
    !myFish.shieldBroken &&
    myFish.points < SHIELD_BREAK_POINTS &&
    serverNowMs - myFish.createdAt < SHIELD_MAX_AGE_MS;

  const hungerRemainingMs = myFish
    ? Math.max(0, STARVATION_MS - (serverNowMs - myFish.hungerUpdatedAt))
    : 0;
  const hungerPct = myFish ? Math.max(0, Math.min(100, (hungerRemainingMs / STARVATION_MS) * 100)) : 0;
  const hungerAsciiClass =
    hungerPct > 40 ? 'hunger-ascii--high' : hungerPct > 15 ? 'hunger-ascii--mid' : 'hunger-ascii--low';

  const effectiveCooldownMs = rain.active ? PLANKTON_RAIN_FEED_COOLDOWN_MS : FEED_COOLDOWN_MS;
  const cooldownRemainingMs =
    myFish && myFish.lastFedAt !== null
      ? Math.max(0, myFish.lastFedAt + effectiveCooldownMs - serverNowMs)
      : 0;
  const feedReady = myFish !== null && cooldownRemainingMs <= 0 && !feeding;
  const atDailyCap = myFish !== null && myFish.dailyPtsFed >= DAILY_FEED_POINTS_CAP;
  const tankFull = fishCount >= maxFish;

  const dashRemainingMs = Math.max(0, dashCooldownEndsAt - serverNowMs);
  const dashReady = myFish !== null && dashRemainingMs <= 0 && wsStatus === 'open';
  const emoteRemainingMs = Math.max(0, emoteCooldownEndsAt - serverNowMs);
  const emoteReady = myFish !== null && emoteRemainingMs <= 0 && wsStatus === 'open';
  const followingMine = myFish !== null && followingFishId === myFish.id;

  const activeLeaderboard = lbTab === 'points' ? leaderboard : topLiked;

  const inspectIsMine = inspectedFish !== null && myFish?.id === inspectedFish.id;
  const inspectAlreadyLiked = inspectedFish !== null && likedFishIds.has(inspectedFish.id);
  const followingInspected = inspectedFish !== null && followingFishId === inspectedFish.id;

  const audioBtnLabel =
    audioMode === 'full' ? '[♪ FULL]' : audioMode === 'sfx' ? '[♪ SFX]' : '[x IM]';
  const audioBtnTitle =
    audioMode === 'full'
      ? 'Âm thanh: Nhạc nền + Hiệu ứng (bấm chuyển sang chỉ SFX)'
      : audioMode === 'sfx'
        ? 'Âm thanh: Chỉ hiệu ứng SFX (bấm để tắt tiếng)'
        : 'Âm thanh: Đang tắt (bấm bật Nhạc nền + Hiệu ứng)';

  const topNotices =
    toast || (!hudHidden && feedItems.length > 0) ? (
      <div class={`top-notices-stack${hudHidden ? ' top-notices-stack--zen' : ''}`}>
        {toast && (
          <div
            class={`toast-banner${
              toast.tone === 'warn'
                ? ' toast-banner--warn'
                : toast.tone === 'danger'
                  ? ' toast-banner--danger'
                  : ''
            }`}
            role="status"
            aria-live="polite"
          >
            {toast.text}
          </div>
        )}
        {!hudHidden && feedItems.length > 0 && (
          <aside class="live-feed" aria-label="Nhật ký Đại dương">
            {feedItems.map((item) => (
              <button
                key={item.id}
                type="button"
                class={`live-feed-item${
                  item.tone === 'danger'
                    ? ' live-feed-item--danger'
                    : item.tone === 'gold'
                      ? ' live-feed-item--gold'
                      : item.tone === 'like'
                        ? ' live-feed-item--like'
                        : ''
                }`}
                onClick={() => onFocusFeedItem(item)}
                title="Bấm để bay camera tới hiện trường"
              >
                <span class="live-feed-text">{item.text}</span>
                <span class="live-feed-jump" aria-hidden="true">
                  [&gt;]
                </span>
              </button>
            ))}
          </aside>
        )}
      </div>
    ) : null;

  if (hudHidden) {
    return (
      <>
        {topNotices}
        <div class="hud-layer hud-layer--zen">
          <button
            type="button"
            class="btn btn--sm zen-restore-btn"
            onClick={onToggleHudHidden}
            title="Hiện lại toàn bộ giao diện (phím H)"
            aria-label="Hiện lại thanh giao diện"
          >
            [HIỆN HUD]
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      {topNotices}
      <div class="hud-layer">
        {/* Top Row: Server status + Material switcher + Event timers + Collapsible Dual Top 10 */}
      <div class="hud-top-row">
        <div class="hud-panel server-bar" title={wsTitle}>
          <span class={`status-dot ${dotClass}`} aria-label={wsTitle} />
          <span class="server-domain">ASCII.FISHTANK</span>
          <span class="server-sep">|</span>
          <span>
            {serverLabel}:{fishCount}/{maxFish}
          </span>

          <div class="bar-controls">
            <div class="theme-switcher" role="group" aria-label="Chọn chất liệu màn hình">
              {TANK_THEME_ORDER.map((id) => {
                const t = TANK_THEMES[id];
                const active = theme.id === id;
                return (
                  <button
                    key={id}
                    type="button"
                    class={`theme-btn${active ? ' theme-btn--active' : ''}`}
                    aria-pressed={active}
                    onClick={() => onSelectTheme(id)}
                    title={`Chuyển chất liệu ${t.label}`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              class="btn btn--sm theme-cycle-btn"
              onClick={() => onSelectTheme(getNextThemeId(theme.id))}
              aria-label={`Đổi chất liệu (hiện tại: ${theme.label})`}
              title="Chạm để đổi chất liệu BỂ KÍNH / LCD / GIẤY / CRT"
            >
              [{theme.shortLabel}]
            </button>

            <button
              type="button"
              class="btn btn--sm"
              onClick={onZoomOut}
              aria-label="Thu nhỏ bể cá"
            >
              −
            </button>
            <button
              type="button"
              class="btn btn--sm"
              onClick={onZoomIn}
              aria-label="Phóng to bể cá"
            >
              +
            </button>
            <button
              type="button"
              class="btn btn--sm"
              onClick={onFitTank}
              aria-label="Vừa khít toàn bộ chiều cao bể cá"
              title="Vừa khít toàn bộ chiều cao bể cá (mặt nước đến đáy)"
            >
              [FIT]
            </button>
            <button
              type="button"
              class="btn btn--sm"
              onClick={onCycleAudio}
              aria-label={audioBtnTitle}
              title={audioBtnTitle}
            >
              {audioBtnLabel}
            </button>
            <button
              type="button"
              class="btn btn--sm"
              onClick={onToggleHudHidden}
              aria-label="Ẩn toàn bộ các thanh giao diện"
              title="Ẩn toàn bộ thanh giao diện để ngắm bể (phím H)"
            >
              [ẨN]
            </button>
          </div>
        </div>

        <div class="event-pills">
          <div
            class={`hud-panel hunt-pill${hunt.isHunting ? ' hunt-pill--active' : ''}`}
            role="status"
            aria-live="polite"
          >
            {hunt.isHunting ? (
              <>
                <span>[!] GIỜ SĂN</span>
                <span>{hunt.huntEndsAt !== null ? formatCountdown(huntRemainingMs) : 'DEV'}</span>
              </>
            ) : (
              <>
                <span>[S] SĂN:</span>
                <span>{formatCountdown(huntRemainingMs)}</span>
              </>
            )}
          </div>

          {rain.active ? (
            <button
              type="button"
              class="rain-pill"
              onClick={onFocusRain}
              title="Bấm để bay camera tới vùng Mưa Phù Du!"
            >
              <span>[~] MƯA PHÙ DU (+{PLANKTON_RAIN_FEED_BONUS}đ/10s)</span>
              <span>{rain.endsAt !== null ? formatCountdown(rainRemainingMs) : 'DEV'}</span>
            </button>
          ) : (
            <div class="hud-panel hunt-pill" title="Mưa Phù Du mỗi 5 phút giúp cho ăn 10s/lần (+2đ)">
              <span>[~] MƯA:</span>
              <span>{formatCountdown(rainRemainingMs)}</span>
            </div>
          )}
        </div>

        <div class="leaderboard-wrap">
          <button
            type="button"
            class="btn btn--sm"
            onClick={() => setLbOpen((v) => !v)}
            aria-expanded={lbOpen}
          >
            [T] TOP 10 {lbOpen ? '▲' : '▼'}
          </button>

          {lbOpen && (
            <section class="hud-panel leaderboard-card" aria-label="Bảng xếp hạng Top 10">
              <div class="lb-tabs" role="tablist" aria-label="Chuyển bảng xếp hạng">
                <button
                  type="button"
                  role="tab"
                  aria-selected={lbTab === 'points'}
                  class={`lb-tab${lbTab === 'points' ? ' lb-tab--active' : ''}`}
                  onClick={() => setLbTab('points')}
                >
                  [#] ĐIỂM
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={lbTab === 'likes'}
                  class={`lb-tab${lbTab === 'likes' ? ' lb-tab--active' : ''}`}
                  onClick={() => setLbTab('likes')}
                >
                  &lt;3 TIM
                </button>
              </div>

              {activeLeaderboard.length === 0 ? (
                <div class="daily-meta">
                  {lbTab === 'points'
                    ? 'Bể chưa có cá.'
                    : 'Chưa có lượt thả tim. Chạm cá bất kỳ để thả <3!'}
                </div>
              ) : (
                <ol class="leaderboard-list">
                  {activeLeaderboard.map((entry, idx) => {
                    const dotColor = getUiTierColorForTheme(theme, entry.tier);
                    const isMine = myFish?.id === entry.id;
                    return (
                      <li key={entry.id}>
                        <button
                          type="button"
                          class={`leaderboard-item-btn${isMine ? ' leaderboard-item-btn--mine' : ''}`}
                          onClick={() => onSelectLeaderboardFish(entry.id)}
                          title={`Bay camera tới ${entry.name} (${entry.points}đ • ${entry.likes} tim)`}
                        >
                          <span class="lb-rank">#{idx + 1}</span>
                          <span class="lb-dot" style={{ background: dotColor }} />
                          <span class="lb-name">{entry.name}</span>
                          {lbTab === 'points' ? (
                            <span class="lb-pts">{entry.points}đ</span>
                          ) : (
                            <span class="lb-likes">&lt;3 {entry.likes}</span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          )}
        </div>
      </div>

      {/* DevTools Corner (only visible in Vite dev mode or ?dev=1) */}
      {showDevTools && (
        <div class="dev-anchor">
          {devOpen && (
            <div class="hud-panel dev-menu">
              <button
                type="button"
                class="btn btn--sm"
                disabled={devBusy}
                onClick={() => onDevSeed(100)}
              >
                +100 BOT
              </button>
              <button
                type="button"
                class="btn btn--sm"
                disabled={devBusy}
                onClick={() => onDevSeed(500)}
              >
                +500 BOT
              </button>
              <button
                type="button"
                class="btn btn--sm btn--danger"
                disabled={devBusy}
                onClick={() => onDevHunt(true)}
              >
                [!] BẬT SĂN
              </button>
              <button
                type="button"
                class="btn btn--sm"
                disabled={devBusy}
                onClick={() => onDevHunt(false)}
              >
                TẮT SĂN
              </button>
              <button
                type="button"
                class="btn btn--sm btn--emerald"
                disabled={devBusy}
                onClick={() => onDevRain(true)}
              >
                [~] BẬT MƯA
              </button>
              <button
                type="button"
                class="btn btn--sm"
                disabled={devBusy}
                onClick={() => onDevRain(false)}
              >
                TẮT MƯA
              </button>
            </div>
          )}
          <button
            type="button"
            class="btn btn--sm"
            onClick={() => setDevOpen((v) => !v)}
            aria-expanded={devOpen}
          >
            [DEV]
          </button>
        </div>
      )}

      {/* Bottom Area: Fish Inspect Card + Collapsible Owner/Spectator Command Dock */}
      <div class="hud-bottom-area">
        {inspectedFish && (
          <div class="hud-panel inspect-card" role="region" aria-label={`Thông tin cá ${inspectedFish.name}`}>
            <div class="inspect-info">
              <span class="inspect-name">{inspectedFish.name}</span>
              <span class="tier-chip" style={{ color: inspectedFish.tierColor }}>
                {inspectedFish.tierLabel} • {inspectedFish.points}đ
              </span>
              <span class="inspect-likes">&lt;3 {inspectedFish.likes}</span>
            </div>
            <div class="inspect-actions">
              <button
                type="button"
                class="btn btn--sm btn--rose"
                disabled={inspectIsMine || inspectAlreadyLiked || likingFish}
                onClick={() => onLikeFish(inspectedFish.id)}
                title={
                  inspectIsMine
                    ? 'Không thể tự thả tim cho cá của chính mình'
                    : inspectAlreadyLiked
                      ? 'Bạn đã thả tim cho cá này rồi'
                      : 'Thả tim vinh danh con cá này'
                }
              >
                {inspectIsMine
                  ? 'CÁ CỦA BẠN'
                  : inspectAlreadyLiked
                    ? '<3 ĐÃ THẢ'
                    : likingFish
                      ? '...'
                      : '<3 THẢ TIM'}
              </button>
              <button
                type="button"
                class={`btn btn--sm${followingInspected ? ' btn--active' : ''}`}
                onClick={() => onFollowFish(followingInspected ? null : inspectedFish.id)}
                aria-pressed={followingInspected}
              >
                {followingInspected ? '[=] ĐANG BÁM' : '[=] BÁM THEO'}
              </button>
              <button
                type="button"
                class="btn btn--sm btn--ghost"
                onClick={onCloseInspect}
                aria-label="Đóng thẻ thông tin cá"
              >
                [X]
              </button>
            </div>
          </div>
        )}

        {myFish && myTier ? (
          dockCollapsed ? (
            <div class="hud-panel bottom-dock bottom-dock--collapsed">
              <span class="collapsed-fish-label">
                {myFish.name} • {myFish.points}đ
              </span>
              <button
                type="button"
                class="btn btn--sm btn--emerald"
                onClick={onFeed}
                disabled={!feedReady}
              >
                {feeding
                  ? '...'
                  : cooldownRemainingMs > 0
                    ? `${Math.ceil(cooldownRemainingMs / 1000)}s`
                    : atDailyCap
                      ? '[+] NO'
                      : rain.active
                        ? `[+${PLANKTON_RAIN_FEED_BONUS}] ĂN`
                        : '[+1] ĂN'}
              </button>
              <button
                type="button"
                class="btn btn--sm btn--dash"
                onClick={onDash}
                disabled={!dashReady}
                title="Vọt tốc (phím Space)"
              >
                {dashRemainingMs > 0 ? `[>>] ${Math.ceil(dashRemainingMs / 1000)}s` : '[>>]'}
              </button>
              <button
                type="button"
                class="btn btn--sm"
                onClick={() => setDockCollapsed(false)}
                aria-label="Mở rộng bảng điều khiển"
                title="Mở rộng bảng điều khiển"
              >
                [+]
              </button>
            </div>
          ) : (
            <div class="hud-panel bottom-dock">
              <div class="fish-status-block">
                <div class="fish-status-top">
                  <span>{myFish.name}</span>
                  <span class="tier-chip" style={{ color: myTierColor }}>
                    {myTier.label} • {myFish.points}đ
                  </span>
                  {myFish.likes > 0 && <span class="inspect-likes">&lt;3 {myFish.likes}</span>}
                  {hasShield && (
                    <span class="shield-chip" title="Khiên bảo vệ tân thủ (2h hoặc 20 điểm)">
                      [KHIÊN]
                    </span>
                  )}
                </div>
                <div class="hunger-wrap" title="Độ no (chết đói sau 12h không cho ăn)">
                  <span>NO</span>
                  <span class={`hunger-ascii ${hungerAsciiClass}`} aria-hidden="true">
                    {formatAsciiBar(hungerPct, 10)}
                  </span>
                  <span>{formatHoursMins(hungerRemainingMs)}</span>
                </div>
              </div>

              <div class="dock-actions">
                <button
                  type="button"
                  class="btn btn--emerald"
                  onClick={onFeed}
                  disabled={!feedReady}
                >
                  {feeding
                    ? 'ĐANG CHO ĂN...'
                    : cooldownRemainingMs > 0
                      ? `CHỜ ${Math.ceil(cooldownRemainingMs / 1000)}s`
                      : atDailyCap
                        ? '[+] HỒI NO'
                        : rain.active
                          ? `[+${PLANKTON_RAIN_FEED_BONUS}] VỚT MỒI`
                          : '[+1] CHO ĂN'}
                </button>

                <button
                  type="button"
                  class="btn btn--dash"
                  onClick={onDash}
                  disabled={!dashReady}
                  title="Vọt tốc 2.4x trong 0.75s, hồi 4.5s (phím tắt Space)"
                >
                  {dashRemainingMs > 0 ? (
                    `[>>] ${Math.ceil(dashRemainingMs / 1000)}s`
                  ) : (
                    <>
                      [&gt;&gt;] VỌT TỐC <span class="kbd-hint">[SPACE]</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  class="btn"
                  onClick={onLocateMine}
                  title="Đưa camera về cá của bạn"
                >
                  [o] VỀ CÁ
                </button>

                <button
                  type="button"
                  class={`btn${followingMine ? ' btn--active' : ''}`}
                  onClick={() => onFollowFish(followingMine ? null : myFish.id)}
                  aria-pressed={followingMine}
                >
                  {followingMine ? '[=] ĐANG BÁM' : '[=] BÁM CÁ'}
                </button>

                <div class="emote-row" role="group" aria-label="Biểu cảm nhanh">
                  {ALLOWED_EMOTES.map((em: EmoteKind) => (
                    <button
                      key={em}
                      type="button"
                      class="btn btn--emote"
                      disabled={!emoteReady}
                      onClick={() => onEmote(em)}
                      title={
                        emoteRemainingMs > 0
                          ? `Chờ ${Math.ceil(emoteRemainingMs / 1000)}s`
                          : `Thả biểu cảm [ ${em === '♥' ? '<3' : em} ]`
                      }
                    >
                      {em === '♥' ? '<3' : em}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  class="btn"
                  onClick={() => onOpenRecovery('backup')}
                  title="Xem / xoay Mã khôi phục"
                >
                  [#] MÃ
                </button>

                <button
                  type="button"
                  class="btn btn--sm btn--ghost"
                  onClick={() => setDockCollapsed(true)}
                  aria-label="Thu gọn bảng điều khiển đáy"
                  title="Thu gọn bảng điều khiển đáy"
                >
                  [−]
                </button>
              </div>

              <div class="dock-meta-row">
                <span>
                  HÔM NAY: {myFish.dailyPtsFed}/{DAILY_FEED_POINTS_CAP}đ
                </span>
                <span>|</span>
                <span>CHẠM NƯỚC HOẶC CÁ HOANG ĐỂ SĂN • SPACE VỌT TỐC • H ẨN HUD</span>
              </div>
            </div>
          )
        ) : dockCollapsed ? (
          <div class="hud-panel bottom-dock bottom-dock--collapsed">
            <button
              type="button"
              class="btn btn--sm btn--primary"
              onClick={onOpenCreator}
              disabled={tankFull}
            >
              [+] TẠO CÁ
            </button>
            <button
              type="button"
              class="btn btn--sm"
              onClick={() => onOpenRecovery('recover')}
            >
              [#] KHÔI PHỤC
            </button>
            <button
              type="button"
              class="btn btn--sm"
              onClick={() => setDockCollapsed(false)}
              aria-label="Mở rộng thanh điều khiển"
              title="Mở rộng thanh điều khiển"
            >
              [+]
            </button>
          </div>
        ) : (
          <div class="hud-panel bottom-dock">
            <span class="daily-meta">
              {tankFull
                ? `BỂ ĐẦY ${maxFish}/${maxFish} CÁ — CHẾ ĐỘ NGẮM BỂ`
                : 'CHẠM CÁ BẤT KỲ ĐỂ THẢ <3 HOẶC TẠO CÁ ĐỂ TỰ LÁI SĂN MỒI'}
            </span>
            <div class="dock-actions">
              <button
                type="button"
                class="btn btn--primary"
                onClick={onOpenCreator}
                disabled={tankFull}
              >
                [+] TẠO CÁ NGAY
              </button>
              <button type="button" class="btn" onClick={() => onOpenRecovery('recover')}>
                [#] KHÔI PHỤC
              </button>
              <button
                type="button"
                class="btn btn--sm btn--ghost"
                onClick={() => setDockCollapsed(true)}
                aria-label="Thu gọn thanh điều khiển đáy"
                title="Thu gọn thanh điều khiển đáy"
              >
                [−]
              </button>
            </div>
          </div>
        )}
      </div>
      </div>
    </>
  );
}
