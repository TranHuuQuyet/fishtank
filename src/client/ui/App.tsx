import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  DAILY_FEED_POINTS_CAP,
  EMOTE_COOLDOWN_MS,
  MAX_FISH_PER_SERVER,
  PLANKTON_RAIN_RADIUS,
  SERVER_DEFAULT_ID,
  SHIELD_BREAK_POINTS,
  UTC7_OFFSET_MS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  getTierForPoints,
  type DeathLog,
  type EmoteKind,
  type FishSelf,
  type HuntScheduleState,
  type LeaderboardEntry,
  type PlanktonRainState,
  type WsServerMessage,
} from '../../shared/index.js';
import { RetroAudioEngine, type AudioMode } from '../audio/retroAudio.js';
import { ApiClient, ApiClientError, detectVolatileBrowser } from '../net/apiClient.js';
import { WsClient, type WsConnectionState } from '../net/wsClient.js';
import { TankCanvasController, type SelectedFishInfo } from '../render/tankCanvas.js';
import { DeathLogModal } from './DeathLogModal.js';
import { FishCreatorModal } from './FishCreatorModal.js';
import { HudOverlay, type LiveFeedItem, type ToastNotice } from './HudOverlay.js';
import { RecoveryModal } from './RecoveryModal.js';
import {
  applyThemeToDocument,
  getTankTheme,
  getUiTierColorForTheme,
  loadSavedTheme,
  saveTheme,
  type TankThemeId,
} from '../theme/themes.js';

const MAX_FEED_ITEMS = 4;
const TOAST_DURATION_MS = 1000;
const FEED_ITEM_TTL_MS = 1000;

function getClientUtc7DateString(nowMs: number): string {
  const d = new Date(nowMs + UTC7_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shouldShowDevTools(): boolean {
  if (import.meta.env.DEV) return true;
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    return params.get('dev') === '1';
  }
  return false;
}

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<TankCanvasController | null>(null);
  const wsRef = useRef<WsClient | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  const myFishIdRef = useRef<number | null>(null);
  const pendingFocusMineRef = useRef<boolean>(false);
  const clockOffsetRef = useRef<number>(0);
  const dashCooldownEndsAtRef = useRef<number>(0);
  const emoteCooldownEndsAtRef = useRef<number>(0);
  const feedSeqRef = useRef<number>(0);

  const volatileBrowser = useMemo(() => detectVolatileBrowser(), []);
  const showDevTools = useMemo(() => shouldShowDevTools(), []);
  const audio = useMemo(() => new RetroAudioEngine(), []);

  const [themeId, setThemeId] = useState<TankThemeId>(() => loadSavedTheme());
  const theme = useMemo(() => getTankTheme(themeId), [themeId]);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const [audioMode, setAudioMode] = useState<AudioMode>(() => audio.mode);
  const [hudHidden, setHudHidden] = useState<boolean>(false);
  const [serverId, setServerId] = useState<string>(SERVER_DEFAULT_ID);
  const [maxFish, setMaxFish] = useState<number>(MAX_FISH_PER_SERVER);
  const [fishCount, setFishCount] = useState<number>(0);
  const [wsStatus, setWsStatus] = useState<WsConnectionState>('connecting');
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const [tickNowMs, setTickNowMs] = useState<number>(() => Date.now());
  const [hunt, setHunt] = useState<HuntScheduleState>({
    isHunting: false,
    nextHuntAt: Date.now() + 900_000,
    huntEndsAt: null,
  });
  const [rain, setRain] = useState<PlanktonRainState>({
    active: false,
    x: WORLD_WIDTH * 0.5,
    y: WORLD_HEIGHT * 0.5,
    radius: PLANKTON_RAIN_RADIUS,
    endsAt: null,
    nextRainAt: Date.now() + 300_000,
  });
  const [leaderboard, setLeaderboard] = useState<readonly LeaderboardEntry[]>([]);
  const [topLiked, setTopLiked] = useState<readonly LeaderboardEntry[]>([]);

  const [myFish, setMyFish] = useState<FishSelf | null>(null);
  const [deathLog, setDeathLog] = useState<DeathLog | null>(null);
  const [followingFishId, setFollowingFishId] = useState<number | null>(null);
  const [inspectedFish, setInspectedFish] = useState<SelectedFishInfo | null>(null);
  const [likedFishIds, setLikedFishIds] = useState<Set<number>>(() => new Set());
  const [likingFish, setLikingFish] = useState<boolean>(false);
  const [dashCooldownEndsAt, setDashCooldownEndsAt] = useState<number>(0);
  const [emoteCooldownEndsAt, setEmoteCooldownEndsAt] = useState<number>(0);
  const [feedItems, setFeedItems] = useState<readonly LiveFeedItem[]>([]);

  const [creatorOpen, setCreatorOpen] = useState<boolean>(false);
  const [creatorBusy, setCreatorBusy] = useState<boolean>(false);
  const [creatorError, setCreatorError] = useState<string | null>(null);

  const [recoveryOpen, setRecoveryOpen] = useState<boolean>(false);
  const [recoveryTab, setRecoveryTab] = useState<'backup' | 'recover'>('backup');
  const [latestRecoveryCode, setLatestRecoveryCode] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState<boolean>(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const [feeding, setFeeding] = useState<boolean>(false);
  const [deathAckBusy, setDeathAckBusy] = useState<boolean>(false);
  const [devBusy, setDevBusy] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  const showToast = useCallback((text: string, tone: ToastNotice['tone'] = 'info') => {
    setToast({ text, tone });
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, TOAST_DURATION_MS);
  }, []);

  const pushFeed = useCallback(
    (text: string, tone: LiveFeedItem['tone'], x: number, y: number) => {
      feedSeqRef.current += 1;
      const id = feedSeqRef.current;
      const entry: LiveFeedItem = { id, text, tone, x, y };
      setFeedItems((prev) => {
        const next = [entry, ...prev];
        if (next.length > MAX_FEED_ITEMS) {
          const evicted = next.slice(MAX_FEED_ITEMS);
          for (const item of evicted) {
            const t = feedTimersRef.current.get(item.id);
            if (t !== undefined) {
              clearTimeout(t);
              feedTimersRef.current.delete(item.id);
            }
          }
          return next.slice(0, MAX_FEED_ITEMS);
        }
        return next;
      });
      const timer = setTimeout(() => {
        feedTimersRef.current.delete(id);
        setFeedItems((prev) => prev.filter((item) => item.id !== id));
      }, FEED_ITEM_TTL_MS);
      feedTimersRef.current.set(id, timer);
    },
    [],
  );

  const api = useMemo(
    () =>
      new ApiClient({
        onSessionRevoked: () => {
          setMyFish(null);
          myFishIdRef.current = null;
          controllerRef.current?.setMyFishId(null);
          setLatestRecoveryCode(null);
          showToast(
            'Phiên của bạn đã được chuyển sang thiết bị khác. Hãy khôi phục hoặc tạo cá mới.',
            'warn',
          );
          setRecoveryTab('recover');
          setRecoveryOpen(true);
        },
      }),
    [showToast],
  );

  const sendWsAuth = useCallback(() => {
    const token = api.getToken();
    const ws = wsRef.current;
    if (token && ws && ws.currentStatus === 'open') {
      ws.sendJson({ t: 'auth', token });
    }
  }, [api]);

  // Sync active material theme to <html>, <meta theme-color>, Canvas & Inspect card
  useEffect(() => {
    applyThemeToDocument(themeId);
    saveTheme(themeId);
    controllerRef.current?.setTheme(theme);
    setInspectedFish((prev) =>
      prev
        ? { ...prev, tierColor: getUiTierColorForTheme(theme, getTierForPoints(prev.points).tier) }
        : null,
    );
  }, [themeId, theme]);

  // Sync myFishIdRef & TankCanvas marker whenever myFish changes
  useEffect(() => {
    const id = myFish?.id ?? null;
    myFishIdRef.current = id;
    controllerRef.current?.setMyFishId(id);
  }, [myFish]);

  // 500ms UI timer for snappy Dash/Emote/Feed countdowns, 12h hunger bar, and event timers
  useEffect(() => {
    const timer = setInterval(() => {
      setTickNowMs(Date.now());
    }, 500);
    return () => clearInterval(timer);
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const me = await api.getMe();
      setMyFish(me.fish);
      if (me.fish) {
        setDeathLog(null);
        pendingFocusMineRef.current = true;
        sendWsAuth();
      } else if (me.deathLog) {
        setDeathLog(me.deathLog);
      }
    } catch {
      // Transient boot fetch failure — user still views live tank via WS
    }
  }, [api, sendWsAuth]);

  const handleDash = useCallback(() => {
    if (myFishIdRef.current === null) return;
    const ws = wsRef.current;
    if (!ws || ws.currentStatus !== 'open') return;
    const nowServer = Date.now() + clockOffsetRef.current;
    if (nowServer < dashCooldownEndsAtRef.current) return;
    audio.unlock();
    ws.sendJson({ t: 'dash' });
  }, [audio]);

  const handleEmote = useCallback(
    (emote: EmoteKind) => {
      if (myFishIdRef.current === null) return;
      const ws = wsRef.current;
      if (!ws || ws.currentStatus !== 'open') return;
      const nowServer = Date.now() + clockOffsetRef.current;
      if (nowServer < emoteCooldownEndsAtRef.current) return;
      audio.unlock();
      ws.sendJson({ t: 'emote', emote });
      const nextReady = nowServer + EMOTE_COOLDOWN_MS;
      emoteCooldownEndsAtRef.current = nextReady;
      setEmoteCooldownEndsAt(nextReady);
    },
    [audio],
  );

  // Sync adaptive ambient soundscape mood (normal / hunt / rain)
  useEffect(() => {
    audio.setMood(hunt.isHunting ? 'hunt' : rain.active ? 'rain' : 'normal');
  }, [audio, hunt.isHunting, rain.active]);

  // Unlock background aquarium soundscape on qualifying user gesture (including iOS Safari touchend/click)
  // & pause cleanly when tab is hidden
  useEffect(() => {
    const detachGestures = () => {
      window.removeEventListener('pointerdown', onUserGesture);
      window.removeEventListener('touchend', onUserGesture);
      window.removeEventListener('click', onUserGesture);
      window.removeEventListener('keydown', onUserGesture);
    };
    const onUserGesture = () => {
      audio.unlock();
      if (audio.isRunning) {
        detachGestures();
      }
    };
    const onVisibility = () => {
      audio.setPaused(document.hidden);
    };
    window.addEventListener('pointerdown', onUserGesture, { passive: true });
    window.addEventListener('touchend', onUserGesture, { passive: true });
    window.addEventListener('click', onUserGesture, { passive: true });
    window.addEventListener('keydown', onUserGesture, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      detachGestures();
      document.removeEventListener('visibilitychange', onVisibility);
      audio.dispose();
    };
  }, [audio]);

  // Global keyboard shortcuts: Space = Dash, H = Toggle Zen Hide-All HUD
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (creatorOpen || recoveryOpen || deathLog !== null) return;

      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (ev.code === 'KeyH') {
        ev.preventDefault();
        setHudHidden((prev) => !prev);
        return;
      }

      if (tag === 'BUTTON' || tag === 'A') return;

      if (ev.code === 'Space' && myFishIdRef.current !== null) {
        ev.preventDefault();
        handleDash();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [creatorOpen, recoveryOpen, deathLog, handleDash]);

  // Mount Canvas 2D + WebSocket + Initial /api/me
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const controller = new TankCanvasController(canvas, {
      onFollowChange: (followId) => setFollowingFishId(followId),
      onFishSelect: (selected) => {
        if (selected) {
          audio.unlock();
          audio.playRipple();
        }
        setInspectedFish(selected);
      },
      onWaterTap: (worldX, worldY) => {
        audio.unlock();
        audio.playRipple();
        if (myFishIdRef.current !== null && wsRef.current?.currentStatus === 'open') {
          wsRef.current.sendJson({
            t: 'steer',
            x: Math.round(worldX),
            y: Math.round(worldY),
          });
        }
      },
      onFishEvolved: (fishId, fishName, newTier, x, y) => {
        pushFeed(`[*] ${fishName} tiến hóa lên ${newTier.label}!`, 'gold', x, y);
        if (myFishIdRef.current === fishId) {
          audio.playEvolution();
          showToast(`[*] CHÚC MỪNG! Cá của bạn đã tiến hóa lên ${newTier.label}!`, 'info');
        }
      },
    });
    controller.setTheme(themeRef.current);
    controllerRef.current = controller;
    controller.start();

    const syncInspectedPoints = (fishId: number, points: number) => {
      const nextTier = getTierForPoints(points);
      const nextColor = getUiTierColorForTheme(themeRef.current, nextTier.tier);
      setInspectedFish((prev) =>
        prev && prev.id === fishId
          ? { ...prev, points, tierLabel: nextTier.label, tierColor: nextColor }
          : prev,
      );
    };

    const handleWsMessage = (msg: WsServerMessage) => {
      switch (msg.t) {
        case 'snapshot': {
          setServerId(msg.serverId);
          setMaxFish(msg.maxFish);
          setHunt(msg.hunt);
          setRain(msg.rain);
          setLeaderboard(msg.leaderboard);
          setTopLiked(msg.topLiked);
          controller.applySnapshot(msg.fish, msg.pellets, msg.wildPrey, msg.hunt.isHunting, msg.rain);
          setFishCount(controller.fishCount);
          setInspectedFish((prev) => (prev ? controller.getFishSummary(prev.id) : null));

          const myId = myFishIdRef.current;
          if (myId !== null) {
            if (!controller.getFishSummary(myId)) {
              pendingFocusMineRef.current = false;
              void refreshMe();
            } else if (pendingFocusMineRef.current && controller.focusOnFish(myId)) {
              pendingFocusMineRef.current = false;
            }
          }
          break;
        }
        case 'spawn': {
          controller.applySpawn(msg.fish);
          setFishCount(controller.fishCount);
          if (myFishIdRef.current === msg.fish[0] && pendingFocusMineRef.current) {
            controller.focusOnFish(msg.fish[0]);
            pendingFocusMineRef.current = false;
          }
          break;
        }
        case 'feed': {
          controller.applyFeed(msg.fishId, msg.points, msg.shieldBroken, msg.x, msg.y);
          syncInspectedPoints(msg.fishId, msg.points);
          if (myFishIdRef.current === msg.fishId) {
            setMyFish((prev) =>
              prev
                ? {
                    ...prev,
                    points: msg.points,
                    peakPoints: Math.max(prev.peakPoints, msg.points),
                    shieldBroken: prev.shieldBroken || msg.shieldBroken === 1,
                  }
                : null,
            );
          }
          break;
        }
        case 'pellet_spawn': {
          controller.applyPelletSpawn(msg.pellet);
          break;
        }
        case 'pellet_eat': {
          const eaterBefore = controller.getFishSummary(msg.fishId);
          controller.applyPelletEat(
            msg.pelletId,
            msg.fishId,
            msg.points,
            msg.bonus,
            msg.kind,
            msg.x,
            msg.y,
          );
          syncInspectedPoints(msg.fishId, msg.points);
          if (msg.kind === 2) {
            pushFeed(
              `[@] ${eaterBefore?.name ?? 'Cá'} nhặt Ngọc Trai${msg.bonus > 0 ? ` (+${msg.bonus}đ)` : ''}!`,
              'gold',
              msg.x,
              msg.y,
            );
          }
          if (myFishIdRef.current === msg.fishId) {
            audio.playPellet(msg.kind);
            const nowServer = Date.now() + clockOffsetRef.current;
            const today = getClientUtc7DateString(nowServer);
            setMyFish((prev) => {
              if (!prev) return null;
              const baseDaily = prev.dailyPtsDay === today ? prev.dailyPtsFed : 0;
              return {
                ...prev,
                points: msg.points,
                peakPoints: Math.max(prev.peakPoints, msg.points),
                dailyPtsDay: today,
                dailyPtsFed: Math.min(DAILY_FEED_POINTS_CAP, baseDaily + msg.bonus),
                hungerUpdatedAt: nowServer,
                shieldBroken: prev.shieldBroken || msg.points >= SHIELD_BREAK_POINTS,
              };
            });
            if (msg.kind === 2) {
              showToast(
                msg.bonus > 0
                  ? `[@] Bạn vừa nhặt Ngọc Trai (+${msg.bonus} điểm)!`
                  : '[@] Bạn vừa nhặt Ngọc Trai (hồi no 12h)!',
                'info',
              );
            }
          }
          break;
        }
        case 'wild_spawn': {
          controller.applyWildSpawn(msg.prey);
          break;
        }
        case 'wild_sync': {
          controller.applyWildSync(msg.prey);
          break;
        }
        case 'wild_eat': {
          const hunterBefore = controller.getFishSummary(msg.fishId);
          controller.applyWildEat(
            msg.preyId,
            msg.fishId,
            msg.points,
            msg.bonus,
            msg.kind,
            msg.x,
            msg.y,
          );
          syncInspectedPoints(msg.fishId, msg.points);
          if (msg.kind === 2) {
            pushFeed(
              `[*] ${hunterBefore?.name ?? 'Cá'} săn Cá Hiếm${msg.bonus > 0 ? ` (+${msg.bonus}đ)` : ''}!`,
              'gold',
              msg.x,
              msg.y,
            );
          }
          if (myFishIdRef.current === msg.fishId) {
            audio.playWildEat(msg.kind);
            const nowServer = Date.now() + clockOffsetRef.current;
            const today = getClientUtc7DateString(nowServer);
            setMyFish((prev) => {
              if (!prev) return null;
              const baseDaily = prev.dailyPtsDay === today ? prev.dailyPtsFed : 0;
              return {
                ...prev,
                points: msg.points,
                peakPoints: Math.max(prev.peakPoints, msg.points),
                dailyPtsDay: today,
                dailyPtsFed: Math.min(DAILY_FEED_POINTS_CAP, baseDaily + msg.bonus),
                hungerUpdatedAt: nowServer,
                shieldBroken: prev.shieldBroken || msg.points >= SHIELD_BREAK_POINTS,
              };
            });
            if (msg.kind === 2) {
              showToast(
                msg.bonus > 0
                  ? `[*] Săn thành công Cá Hiếm (+${msg.bonus} điểm)!`
                  : '[*] Săn thành công Cá Hiếm (hồi no 12h)!',
                'info',
              );
            }
          }
          break;
        }
        case 'dash': {
          controller.applyDash(msg.fishId);
          if (myFishIdRef.current === msg.fishId) {
            audio.playDash();
            dashCooldownEndsAtRef.current = msg.cooldownEndsAt;
            setDashCooldownEndsAt(msg.cooldownEndsAt);
          }
          break;
        }
        case 'emote': {
          controller.applyEmote(msg.fishId, msg.emote);
          break;
        }
        case 'like': {
          const target = controller.getFishSummary(msg.fishId);
          controller.applyLike(msg.fishId, msg.likes);
          if (target) {
            pushFeed(`<3 ${target.name} nhận tim (${msg.likes})`, 'like', target.x, target.y);
          }
          setInspectedFish((prev) =>
            prev && prev.id === msg.fishId ? { ...prev, likes: msg.likes } : prev,
          );
          if (myFishIdRef.current === msg.fishId) {
            audio.playLike();
            setMyFish((prev) => (prev ? { ...prev, likes: msg.likes } : null));
            showToast(`<3 Có người vừa thả tim cho cá của bạn (${msg.likes})!`, 'info');
          }
          break;
        }
        case 'bite': {
          const attacker = controller.getFishSummary(msg.attackerId);
          const victim = controller.getFishSummary(msg.victimId);
          controller.applyBite(msg.victimId, msg.victimPoints, msg.x, msg.y);
          syncInspectedPoints(msg.victimId, msg.victimPoints);
          if (attacker && victim) {
            pushFeed(`[!] ${attacker.name} cắn ${victim.name} (-2đ)`, 'danger', msg.x, msg.y);
          }
          if (myFishIdRef.current === msg.victimId) {
            audio.playBite();
            setMyFish((prev) => (prev ? { ...prev, points: msg.victimPoints } : null));
            showToast('Cá của bạn vừa bị cắn (-2 điểm)!', 'warn');
          }
          break;
        }
        case 'eat': {
          // Capture names BEFORE applyEat removes preyId from map
          const predator = controller.getFishSummary(msg.predatorId);
          const prey = controller.getFishSummary(msg.preyId);
          controller.applyEat(
            msg.predatorId,
            msg.predatorPoints,
            msg.preyId,
            msg.bonus,
            msg.x,
            msg.y,
          );
          setFishCount(controller.fishCount);
          syncInspectedPoints(msg.predatorId, msg.predatorPoints);
          setInspectedFish((prev) => (prev && prev.id === msg.preyId ? null : prev));

          if (predator && prey) {
            pushFeed(
              `[!] ${predator.name} nuốt ${prey.name}${msg.bonus > 0 ? ` (+${msg.bonus}đ)` : ''}`,
              'danger',
              msg.x,
              msg.y,
            );
          }

          if (myFishIdRef.current === msg.predatorId) {
            audio.playEat();
            setMyFish((prev) =>
              prev
                ? {
                    ...prev,
                    points: msg.predatorPoints,
                    peakPoints: Math.max(prev.peakPoints, msg.predatorPoints),
                    shieldBroken: prev.shieldBroken || msg.predatorPoints >= SHIELD_BREAK_POINTS,
                  }
                : null,
            );
            if (msg.bonus > 0) {
              showToast(`Săn thành công! +${msg.bonus} điểm`, 'info');
            }
          } else if (myFishIdRef.current === msg.preyId) {
            audio.playEat();
            setMyFish(null);
            void refreshMe();
          }
          break;
        }
        case 'die': {
          controller.applyDie(msg.fishId, msg.killerId, msg.killerPoints);
          setFishCount(controller.fishCount);
          setInspectedFish((prev) => (prev && prev.id === msg.fishId ? null : prev));
          if (msg.killerId !== undefined && msg.killerPoints !== undefined) {
            syncInspectedPoints(msg.killerId, msg.killerPoints);
          }
          if (myFishIdRef.current === msg.fishId) {
            setMyFish(null);
            void refreshMe();
          } else if (
            msg.killerId !== undefined &&
            msg.killerPoints !== undefined &&
            myFishIdRef.current === msg.killerId
          ) {
            const nextPts = msg.killerPoints;
            setMyFish((prev) =>
              prev
                ? {
                    ...prev,
                    points: nextPts,
                    peakPoints: Math.max(prev.peakPoints, nextPts),
                    shieldBroken: prev.shieldBroken || nextPts >= SHIELD_BREAK_POINTS,
                  }
                : null,
            );
          }
          break;
        }
        case 'hunt_state': {
          setHunt(msg.hunt);
          controller.setHunting(msg.hunt.isHunting);
          if (msg.hunt.isHunting) {
            audio.playHuntStart();
            pushFeed(
              '[!] GIỜ ĐI SĂN BẮT ĐẦU! Cá lớn ăn cá nhỏ!',
              'danger',
              WORLD_WIDTH * 0.5,
              WORLD_HEIGHT * 0.5,
            );
            showToast('[!] GIỜ ĐI SĂN BẮT ĐẦU! Cá lớn ăn cá nhỏ trong 2 phút!', 'danger');
          } else {
            showToast('Giờ đi săn đã kết thúc. Đại dương yên bình trở lại.', 'info');
          }
          break;
        }
        case 'rain_state': {
          setRain(msg.rain);
          controller.setRainState(msg.rain);
          if (msg.rain.active) {
            audio.playRainStart();
            pushFeed('[~] Mưa Phù Du rơi! Bấm bay tới ngay', 'gold', msg.rain.x, msg.rain.y);
            showToast('[~] MƯA PHÙ DU ĐANG RƠI! Cho ăn mỗi 10s nhận +2 điểm!', 'info');
          }
          break;
        }
        case 'leaderboard': {
          setLeaderboard(msg.leaderboard);
          setTopLiked(msg.topLiked);
          break;
        }
        case 'pong': {
          break;
        }
      }
    };

    const ws = new WsClient({
      onMessage: handleWsMessage,
      onMotionBatch: (batch) => controller.applyMotionBatch(batch),
      onStatusChange: (st) => {
        setWsStatus(st);
        if (st === 'open') {
          const token = api.getToken();
          if (token) {
            ws.sendJson({ t: 'auth', token });
          }
        }
      },
      onClockOffset: (offset) => {
        clockOffsetRef.current = offset;
        setClockOffsetMs(offset);
        controller.setClockOffset(offset);
      },
    });
    wsRef.current = ws;
    ws.connect();
    void refreshMe();

    return () => {
      ws.dispose();
      wsRef.current = null;
      controller.dispose();
      controllerRef.current = null;
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      for (const timer of feedTimersRef.current.values()) {
        clearTimeout(timer);
      }
      feedTimersRef.current.clear();
    };
  }, [api, audio, pushFeed, refreshMe, showToast]);

  const handleCreateFish = async (payload: { readonly name: string; readonly grid: string }) => {
    setCreatorBusy(true);
    setCreatorError(null);
    try {
      const created = await api.createFish(payload);
      myFishIdRef.current = created.fish.id;
      setMyFish(created.fish);
      setDeathLog(null);
      setLatestRecoveryCode(created.recoveryCode);
      setCreatorOpen(false);
      sendWsAuth();
      const focusedNow = controllerRef.current?.focusOnFish(created.fish.id) ?? false;
      pendingFocusMineRef.current = !focusedNow;
      controllerRef.current?.setFollowFishId(created.fish.id);
      // Prompt user immediately with their new recovery code
      setRecoveryTab('backup');
      setRecoveryOpen(true);
      showToast(
        `Đã thả "${created.fish.name}" vào bể! Chạm nước để dẫn cá săn tôm/ngọc trai.`,
        'info',
      );
    } catch (err) {
      setCreatorError(err instanceof ApiClientError ? err.message : 'Không thể tạo cá.');
    } finally {
      setCreatorBusy(false);
    }
  };

  const handleFeed = async () => {
    if (feeding) return;
    audio.unlock();
    setFeeding(true);
    try {
      const res = await api.feedFish();
      audio.playFeed();
      setMyFish(res.fish);
      showToast(
        res.pointsAdded > 0
          ? `Đã cho ăn! +${res.pointsAdded} điểm (no 12h)`
          : `Đã cho ăn hồi no 12h (đã đạt ${DAILY_FEED_POINTS_CAP} điểm/ngày hôm nay).`,
        'info',
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        showToast(err.message, 'warn');
      }
    } finally {
      setFeeding(false);
    }
  };

  const handleLikeFish = async (fishId: number) => {
    if (likingFish) return;
    audio.unlock();
    setLikingFish(true);
    try {
      const res = await api.likeFish(fishId);
      audio.playLike();
      setLikedFishIds((prev) => {
        const next = new Set(prev);
        next.add(fishId);
        return next;
      });
      setInspectedFish((prev) =>
        prev && prev.id === res.fishId ? { ...prev, likes: res.likes } : prev,
      );
      const summary = controllerRef.current?.getFishSummary(fishId);
      showToast(`<3 Đã thả tim cho ${summary?.name ?? 'cá'} (${res.likes})!`, 'info');
    } catch (err) {
      if (err instanceof ApiClientError) {
        showToast(err.message, 'warn');
        if (err.code === 'INVALID_INPUT' && err.message.includes('đã thả tim')) {
          setLikedFishIds((prev) => {
            const next = new Set(prev);
            next.add(fishId);
            return next;
          });
        }
      }
    } finally {
      setLikingFish(false);
    }
  };

  const handleRotateCode = async () => {
    setRecoveryBusy(true);
    setRecoveryError(null);
    try {
      const res = await api.rotateRecoveryCode();
      setLatestRecoveryCode(res.recoveryCode);
      showToast('Đã tạo mã khôi phục mới (mã cũ đã vô hiệu).', 'info');
    } catch (err) {
      setRecoveryError(err instanceof ApiClientError ? err.message : 'Không thể xoay mã.');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleRecover = async (code: string) => {
    setRecoveryBusy(true);
    setRecoveryError(null);
    try {
      const res = await api.recover(code);
      if (res.fish) {
        myFishIdRef.current = res.fish.id;
        setMyFish(res.fish);
        setDeathLog(null);
        setLatestRecoveryCode(code.trim().toUpperCase());
        setRecoveryOpen(false);
        sendWsAuth();
        const focusedNow = controllerRef.current?.focusOnFish(res.fish.id) ?? false;
        pendingFocusMineRef.current = !focusedNow;
        controllerRef.current?.setFollowFishId(res.fish.id);
        showToast(`Đã khôi phục "${res.fish.name}" thành công!`, 'info');
      } else if (res.deathLog) {
        setMyFish(null);
        setRecoveryOpen(false);
        setDeathLog(res.deathLog);
      }
    } catch (err) {
      setRecoveryError(err instanceof ApiClientError ? err.message : 'Không thể khôi phục.');
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleAckDeath = async (openCreatorAfter: boolean) => {
    setDeathAckBusy(true);
    try {
      await api.ackDeathLog();
    } catch {
      // Ignore if already acked or recovered from another device
    } finally {
      setDeathAckBusy(false);
      setDeathLog(null);
      if (openCreatorAfter) {
        setCreatorError(null);
        setCreatorOpen(true);
      }
    }
  };

  const handleLocateMine = () => {
    if (!myFish) return;
    if (!controllerRef.current?.focusOnFish(myFish.id)) {
      showToast('Đang đồng bộ vị trí cá của bạn...', 'info');
    }
  };

  const handleFollowFish = (fishId: number | null) => {
    controllerRef.current?.setFollowFishId(fishId);
    if (fishId !== null) {
      controllerRef.current?.focusOnFish(fishId);
    }
  };

  const handleSelectLeaderboardFish = (id: number) => {
    audio.unlock();
    controllerRef.current?.setFollowFishId(null);
    const found = controllerRef.current?.focusOnFish(id) ?? false;
    if (!found) {
      showToast('Cá này vừa rời bể.', 'warn');
      return;
    }
    const summary = controllerRef.current?.getFishSummary(id) ?? null;
    if (summary) {
      setInspectedFish(summary);
    }
  };

  const handleFocusFeedItem = (item: LiveFeedItem) => {
    audio.unlock();
    audio.playRipple();
    controllerRef.current?.focusOnPoint(item.x, item.y);
  };

  const handleDevSeed = async (count: number) => {
    setDevBusy(true);
    try {
      const res = await api.devSeed(count);
      showToast(`DEV: Đã thả thêm ${res.added} bot (tổng ${res.fishCount}).`, 'info');
    } catch (err) {
      showToast(
        err instanceof ApiClientError
          ? `DEV (${err.status}): ${err.message}`
          : 'Server chưa bật DEV_MODE=true.',
        'warn',
      );
    } finally {
      setDevBusy(false);
    }
  };

  const handleDevHunt = async (active: boolean) => {
    setDevBusy(true);
    try {
      await api.devHunt(active, active ? 120 : undefined);
    } catch (err) {
      showToast(
        err instanceof ApiClientError
          ? `DEV (${err.status}): ${err.message}`
          : 'Server chưa bật DEV_MODE=true.',
        'warn',
      );
    } finally {
      setDevBusy(false);
    }
  };

  const handleDevRain = async (active: boolean) => {
    setDevBusy(true);
    try {
      const res = await api.devRain(active, active ? 60 : undefined);
      if (active) {
        controllerRef.current?.focusOnPoint(res.rain.x, res.rain.y);
      }
    } catch (err) {
      showToast(
        err instanceof ApiClientError
          ? `DEV (${err.status}): ${err.message}`
          : 'Server chưa bật DEV_MODE=true.',
        'warn',
      );
    } finally {
      setDevBusy(false);
    }
  };

  const serverNowMs = tickNowMs + clockOffsetMs;

  return (
    <>
      <canvas
        ref={canvasRef}
        class="tank-canvas"
        aria-label="Bể cá ASCII trực tuyến thời gian thực"
      />
      <div class="material-overlay" aria-hidden="true" />

      <HudOverlay
        theme={theme}
        serverId={serverId}
        fishCount={fishCount}
        maxFish={maxFish}
        wsStatus={wsStatus}
        hunt={hunt}
        rain={rain}
        serverNowMs={serverNowMs}
        leaderboard={leaderboard}
        topLiked={topLiked}
        myFish={myFish}
        followingFishId={followingFishId}
        inspectedFish={inspectedFish}
        likedFishIds={likedFishIds}
        likingFish={likingFish}
        feeding={feeding}
        dashCooldownEndsAt={dashCooldownEndsAt}
        emoteCooldownEndsAt={emoteCooldownEndsAt}
        feedItems={feedItems}
        audioMode={audioMode}
        hudHidden={hudHidden}
        toast={toast}
        showDevTools={showDevTools}
        devBusy={devBusy}
        onSelectTheme={(id) => {
          audio.unlock();
          audio.playRipple();
          setThemeId(id);
        }}
        onZoomIn={() => controllerRef.current?.zoomStep(1.25)}
        onZoomOut={() => controllerRef.current?.zoomStep(1 / 1.25)}
        onFitTank={() => {
          audio.unlock();
          audio.playRipple();
          controllerRef.current?.fitHeight();
        }}
        onCycleAudio={() => {
          const nextMode = audio.cycleMode();
          setAudioMode(nextMode);
          showToast(
            nextMode === 'full'
              ? '[♪] Âm thanh: Nhạc nền + Hiệu ứng'
              : nextMode === 'sfx'
                ? '[♪] Âm thanh: Chỉ hiệu ứng (SFX)'
                : '[x] Đã tắt toàn bộ âm thanh',
            'info',
          );
        }}
        onToggleHudHidden={() => setHudHidden((prev) => !prev)}
        onFocusRain={() => {
          audio.unlock();
          controllerRef.current?.focusOnPoint(rain.x, rain.y);
          showToast('Đã bay camera tới vùng Mưa Phù Du!', 'info');
        }}
        onFeed={() => void handleFeed()}
        onDash={handleDash}
        onEmote={handleEmote}
        onLocateMine={handleLocateMine}
        onFollowFish={handleFollowFish}
        onLikeFish={(id) => void handleLikeFish(id)}
        onCloseInspect={() => setInspectedFish(null)}
        onFocusFeedItem={handleFocusFeedItem}
        onOpenCreator={() => {
          audio.unlock();
          setCreatorError(null);
          setCreatorOpen(true);
        }}
        onOpenRecovery={(tab) => {
          audio.unlock();
          setRecoveryError(null);
          setRecoveryTab(tab);
          setRecoveryOpen(true);
        }}
        onSelectLeaderboardFish={handleSelectLeaderboardFish}
        onDevSeed={(n) => void handleDevSeed(n)}
        onDevHunt={(active) => void handleDevHunt(active)}
        onDevRain={(active) => void handleDevRain(active)}
      />

      <FishCreatorModal
        isOpen={creatorOpen}
        submitting={creatorBusy}
        serverError={creatorError}
        onClose={() => setCreatorOpen(false)}
        onSubmit={(payload) => void handleCreateFish(payload)}
      />

      <RecoveryModal
        isOpen={recoveryOpen}
        hasLiveFish={myFish !== null}
        initialTab={recoveryTab}
        latestRecoveryCode={latestRecoveryCode}
        volatileBrowser={volatileBrowser}
        busy={recoveryBusy}
        error={recoveryError}
        onClose={() => setRecoveryOpen(false)}
        onRotate={() => void handleRotateCode()}
        onRecover={(code) => void handleRecover(code)}
        onCopied={() => showToast('Đã sao chép Mã khôi phục!', 'info')}
        onCopyFailed={() =>
          showToast('Không thể tự sao chép — hãy bôi đen và copy thủ công.', 'warn')
        }
      />

      <DeathLogModal
        deathLog={deathLog}
        theme={theme}
        busy={deathAckBusy}
        onRespawn={() => void handleAckDeath(true)}
        onDismiss={() => void handleAckDeath(false)}
      />
    </>
  );
}
