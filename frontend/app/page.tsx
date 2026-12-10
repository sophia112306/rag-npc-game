"use client";

import Image from "next/image";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import MinglinGame, { approachTarget, isNpcId, interactWithTarget, movePlayer, turnPlayer, zoomMap, MIN_MAP_ZOOM, MAX_MAP_ZOOM, MAP_ZOOM_STEP, type NpcId, type InteractionTarget } from "../components/MinglinGame";
import WorldMap from "../components/WorldMap";
import InvestigationJournal from "../components/InvestigationJournal";
import StoryIntro from "../components/StoryIntro";
import EndingCard, { isEndingName } from "../components/EndingCard";
import OpeningDialogue from "../components/OpeningDialogue";
import AlanHud from "../components/AlanHud";
import { playAlanCue } from "../lib/alan-audio";
import { type CharacterVoiceId } from "../lib/character-voice";
import {
  backupLegacyConversation, conversationMessages, isChatMessage, lastReplyVoiceLines,
  migrateDialogueOwnership, npcVoiceLines, playerMessage, sceneMessages, turnMessages,
  type ChatMessage,
} from "../lib/dialogue-history";
import { getSceneMusic } from "../lib/scene-music";
import { useSceneMusic } from "../lib/use-scene-music";
import { useSpringAudio } from "../lib/use-spring-audio";
import { useCharacterSpeech } from "../lib/use-character-speech";
import { resolveNpcReaction, type NpcReactionCue } from "../lib/npc-reactions";
import {
  ApiRequestError,
  DEFAULT_SCENE_VISUAL_PROFILE,
  GAME_SESSION_STORAGE_KEY,
  requestJson,
  type Capabilities,
  type GameStateSummary,
  type GameTurnResponse,
  type SceneStory,
  type AlanHud as AlanHudState,
  type PlayerChoice,
  type PlayerItem,
  type PlayerScene,
} from "../lib/game-api";

type CharacterProfile = {
  npc_id: string;
  name: string;
  romanized_name: string;
  title: string;
  scene_name: string;
  portrait_url: string;
  description: string;
  greeting: string;
};

type PendingAction = {
  actionId: string;
  text: string;
  inputType: "text" | "speech_transcript";
  targetNpcId: string | null;
  actionMode: PlayerChoice["action_mode"];
  destinationSceneId: string | null;
  storyChoiceId: string | null;
  itemUseId: string | null;
  expectedStateVersion: number;
};

type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

const conversationKey = (id: string) => `vidalia-conversation:${id}`;
const CONVERSATION_FORMAT_VERSION = 4;
const legacyInvalidNpcDialogue = [
  "一般日常對話交流，數值與狀態無顯著偏向",
  "這卷古籍記錄了生死輪迴的奧秘",
  "觸碰它的人往往會陷入瘋狂",
];
const legacyNpcDialogue: Record<string, string> = {
  "這裡是鳴霖的平衡議會。泉水在第一次入侵後停止擴張，而現在出現的失序值得重新調查。": "這裡是鳴霖的平衡議會。命脈之泉已經很久沒有向外延伸；最近又出現異象，我還不知道兩者是否相關。",
  "人族長老害怕失去輪迴，木乃伊則害怕被世界遺忘。他們都可能注意到唯一連著維塔意識的外來者。": "人族長老與流塵谷的居民都在留意這場異象。各自為何而來，還需要查證。",
  "結界若破裂，人族就失去下一世。長老想控制維塔的力量，但他真正知道多少仍需要證據。": "我們只知道長老會最近在泉水附近活動；他們的目的尚無確證。",
  "他們想被能返回外界的你記住。那不等於復活，卻是他們對抗遺忘的方式。": "流塵谷的人很重視記憶與名字。若你遇見他們，先聽他們說自己的故事。",
  "你沒有把長老的說法直接當成真相，而是記下他對失去下一世的恐懼與控制規則的企圖。": "長老會也在關注聖火，但你還沒有足夠證據判斷他們的目的。",
  "他們沒有因此獲得外部復活，卻把被你記住視為在世界之外留下存在的唯一方式。": "他們希望自己的名字不只留在沙裡。你記住了其中幾個，卻還不知道這份請求背後的原因。",
  "符石的缺口組成一張不穩定的裂隙拓印圖；它足以在追殺或崩塌發生時指向流塵谷。": "符石的缺口指向流塵谷。你記下這條暫定路線，準備前往查探。",
  "符石路徑在腳下崩解，你借助地圖標出的地理優勢甩開封閉路線，進入流塵谷。": "符石路徑在腳下崩解，你循著先前記下的風沙方向穿過裂隙，進入流塵谷。",
};

function migrateRecordedDialogue(messages: ChatMessage[]): ChatMessage[] {
  return messages.filter((message) => (
    message.speaker !== "系統"
    && !legacyInvalidNpcDialogue.some((phrase) => message.kind === "npc" && message.text.includes(phrase))
  )).map((message) => {
    if (message.kind === "player" && message.text === "我把符石間的風沙軌跡拼成一張路線圖。") {
      return { ...message, text: "我從符石間的風沙軌跡辨認流塵谷的方向。" };
    }
    if (message.kind === "player" && message.text === "我依照裂隙拓印圖進入流塵谷。") {
      return { ...message, text: "我沿著符石間辨認的風沙方向進入流塵谷。" };
    }
    if (message.kind !== "npc") return message;
    const text = (legacyNpcDialogue[message.text] ?? message.text)
      .replaceAll("Demo 完成：長老的企圖", "Demo 完成：長老的行蹤")
      .replaceAll("裂隙地圖", "流塵谷的路標");
    return text === message.text ? message : { ...message, text };
  });
}

const previewProfile: CharacterProfile = {
  npc_id: "vidalia",
  name: "維達利亞",
  romanized_name: "Vidalia",
  title: "初代精靈・平衡議會調解人",
  scene_name: "鳴霖・平衡議會",
  portrait_url: "/images/vidalia.png",
  description: "鳴霖的精靈領袖與史官，守護命脈之泉，也在世界異象中尋找平衡。",
  greeting: "旅人，歡迎來到鳴霖。命脈之泉近來沉默得太久了；你願意告訴我，你沿途看見了什麼嗎？",
};

const previewAndreProfile: CharacterProfile = {
  npc_id: "andre",
  name: "安德烈",
  romanized_name: "Andre",
  title: "鳴霖精靈・邊界調查官",
  scene_name: "鳴霖・平衡議會",
  portrait_url: "/images/andre.png",
  description: "長年在各地邊界調查的精靈，正在查找命脈之泉與林地異象的線索。",
  greeting: "我剛從林地邊緣回來。最近的地脈有些異動；你在路上看見什麼異常嗎？",
};

const previewMenmesventoProfile: CharacterProfile = {
  npc_id: "menmesvento",
  name: "門梅司文托",
  romanized_name: "Menmesvento",
  title: "流塵谷隱者・古卷守護者",
  scene_name: "流塵谷",
  portrait_url: "/images/menmesvento.png",
  description: "在流塵谷記錄名字與記憶的隱者，言談沉靜，常攜著一本古卷。",
  greeting: "風沙會掩去腳印，名字卻值得留下。旅人，你是從哪條路來的？",
};

const previewDassoProfile: CharacterProfile = {
  npc_id: "dasso",
  name: "達索",
  romanized_name: "Dasso",
  title: "首席長老・火焰長老會",
  scene_name: "烈燚原",
  portrait_url: "/images/dasso.jpg",
  description: "掌管火焰長老會的首席長老。",
  greeting: "旅人，烈燚原的火焰不會替任何人回答問題。你想知道什麼？",
};

const previewSethProfile: CharacterProfile = {
  npc_id: "seth",
  name: "塞特",
  romanized_name: "Seth",
  title: "木乃伊旅人・邊境逃亡者",
  scene_name: "邊境廢墟",
  portrait_url: "/images/seth.jpg",
  description: "披著抗熱斗篷、以繃帶掩面，在邊境尋找出路的木乃伊。",
  greeting: "別叫我的名字……我已經記得太多了。你能帶我離開這裡嗎？",
};

const previewSyraProfile: CharacterProfile = {
  npc_id: "syra",
  name: "希拉",
  romanized_name: "Syra",
  title: "人族記錄員・邊境逃亡者",
  scene_name: "邊境廢墟",
  portrait_url: "/images/syra.jpg",
  description: "緊抱個人記錄盒、穿著破損圖書館制服的年輕人族。",
  greeting: "這盒子裡記著我這一世的事。請別讓他們把它拿走。",
};

const previewScene: PlayerScene = {
  scene_id: "minglin",
  region_name: "鳴霖",
  display_name: "平衡議會",
  subtitle: "古林中的議會庭",
  description: "你在鳴霖林間入口醒來，安德烈正在前方確認地脈異象。",
  background_url: "/game/forest-council.png",
  horizon_url: "/game/forest-eye-backdrop.png",
  tilemap_url: "/game/minglin.tmj",
  visual_profile: DEFAULT_SCENE_VISUAL_PROFILE,
  canon_status: "confirmed",
};

export default function Home() {
  const [introOpen, setIntroOpen] = useState(true);
  const [introReplay, setIntroReplay] = useState(false);
  const [prologueQueue, setPrologueQueue] = useState<SceneStory[]>([]);
  // 新遊戲：第一幕場景卡關掉後，接著播放艾倫的開場對話
  const [openingPending, setOpeningPending] = useState(false);
  const [openingDialogue, setOpeningDialogue] = useState(false);
  const [openingReplay, setOpeningReplay] = useState(false);
  const [profiles, setProfiles] = useState<Record<NpcId, CharacterProfile>>({
    vidalia: previewProfile, andre: previewAndreProfile, menmesvento: previewMenmesventoProfile,
    dasso: previewDassoProfile, seth: previewSethProfile, syra: previewSyraProfile,
  });
  const [activeNpcId, setActiveNpcId] = useState<NpcId>("andre");
  const [sessionId, setSessionId] = useState("");
  const [dialogueOpen, setDialogueOpen] = useState(false);
  const [nearTarget, setNearTarget] = useState<InteractionTarget | null>(null);
  const [springProximity, setSpringProximity] = useState(0);
  const [activeLandmark, setActiveLandmark] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sceneNotice, setSceneNotice] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [inputType, setInputType] = useState<"text" | "speech_transcript">("text");
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const speech = useCharacterSpeech();
  const { speaking, stop: stopCharacterVoice } = speech;
  const [busy, setBusy] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [worldMapOpen, setWorldMapOpen] = useState(false);
  const [journalOpen, setJournalOpen] = useState(false);
  const [acquiredItems, setAcquiredItems] = useState<PlayerItem[]>([]);
  const [notice, setNotice] = useState("");
  const [trackedChoice, setTrackedChoice] = useState<string | null>(null);
  const [restartConfirm, setRestartConfirm] = useState(false);
  const [endingCardOpen, setEndingCardOpen] = useState(false);
  const [gameState, setGameState] = useState<GameStateSummary | null>(null);
  const completedEnding = gameState?.game_status === "completed" && isEndingName(gameState.final_ending) ? gameState.final_ending : null;
  const scene = gameState?.current_scene ?? previewScene;
  const turnNumber = gameState?.turn_count ?? 0;
  const stateVersion = gameState?.state_version ?? 1;
  const navigation = gameState?.navigation;
  const findings = gameState?.story_progress.findings ?? [];
  const sceneImageUrl = scene.background_url;
  const [generationMode, setGenerationMode] = useState<Capabilities["generation_mode"]>("rule_based");
  const questLabel = gameState?.story_progress.chapter_title ?? "鳴霖・林間入口";
  const [playerChoices, setPlayerChoices] = useState<PlayerChoice[]>([]);
  const [npcChoiceSet, setNpcChoiceSet] = useState<{npcId: NpcId; choices: PlayerChoice[]} | null>(null);
  const [mapZoom, setMapZoom] = useState(MIN_MAP_ZOOM);
  const [npcReaction, setNpcReaction] = useState<{npcId: NpcId; cue: NpcReactionCue; sequence: number} | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const helpButtonRef = useRef<HTMLButtonElement>(null);
  const canPersistConversationRef = useRef(true);
  const pendingActionRef = useRef<PendingAction | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const pendingApproach = useRef<string | null>(null);
  const sceneMusic = getSceneMusic(scene.scene_id);
  const isSpring = scene.scene_id === "minglin_life_spring";
  const springInvestigation = isSpring && activeLandmark && dialogueOpen;
  const springAudio = useSpringAudio({
    active: isSpring && ready,
    proximity: springProximity,
    focused: springInvestigation,
    speaking,
    paused: introOpen || prologueQueue.length > 0 || openingDialogue || helpOpen || worldMapOpen || journalOpen || restartConfirm || initializing,
  });
  const music = useSceneMusic(sceneMusic.src, speaking ? 0.07 : springAudio.listening ? 0.12 : springInvestigation ? 0.18 : dialogueOpen ? 0.11 : 0.2);

  const closeIntro = useCallback(() => {
    setIntroOpen(false);
    // 新遊戲沒有「抵達」的回合：關掉旅途前導時，顯示第一幕的場景卡
    if (!introReplay && gameState?.turn_count === 0) {
      if (gameState.act_story) {
        const openingCard = gameState.act_story;
        setPrologueQueue([openingCard]);
      }
      setOpeningPending(true);
    }
  }, [gameState, introReplay]);

  function replayOpening() {
    stopCharacterVoice();
    setHelpOpen(false);
    setDialogueOpen(false);
    setWorldMapOpen(false);
    setJournalOpen(false);
    setOpeningReplay(true);
    setOpeningDialogue(true);
  }

  const closeOpening = useCallback(() => {
    setOpeningDialogue(false);
    setOpeningReplay(false);
    helpButtonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (openingPending && !introOpen && prologueQueue.length === 0) {
      setOpeningPending(false);
      setOpeningDialogue(true);
    }
  }, [openingPending, introOpen, prologueQueue.length]);

  useEffect(() => {
    if (acquiredItems.length === 0) return;
    const timer = window.setTimeout(() => setAcquiredItems([]), 7000);
    return () => window.clearTimeout(timer);
  }, [acquiredItems]);

  const alanHud = gameState?.alan_hud;
  const lastAlanEventRef = useRef<string | null>(null);
  const storyNode = gameState?.story_progress.node_id ?? "minglin_arrival";
  const minglinOpeningAndre = scene.scene_id === "minglin" && ["minglin_arrival", "minglin_path_open"].includes(storyNode);
  const minglinOpeningVidalia = scene.scene_id === "minglin" && ["minglin_council", "minglin_orientation"].includes(storyNode);
  const visibleNpcIds: NpcId[] = scene.scene_id === "minglin"
    ? ["andre", "vidalia"]
    : [...Object.keys(profiles)] as NpcId[];
  const interactiveNpcIds: NpcId[] = scene.scene_id === "minglin"
    ? (minglinOpeningAndre ? ["andre"] : minglinOpeningVidalia ? ["vidalia"] : ["andre", "vidalia"])
    : visibleNpcIds;
  const forwardChoice = playerChoices.find(choice => choice.choice_id === "walk_to_council");
  const primaryNpc = gameState?.world_scene.npc_id ?? gameState?.world_scene.npc_interactions?.[0]?.npc_id;
  const primaryTarget: InteractionTarget = isNpcId(primaryNpc) ? primaryNpc : "landmark";
  const displayNpcId = dialogueOpen ? activeNpcId : nearTarget && nearTarget !== "landmark" ? nearTarget : activeNpcId;
  const portraitReaction = npcReaction?.npcId === displayNpcId ? npcReaction.cue : "idle";
  const profile = profiles[displayNpcId];
  const visibleMessages = activeLandmark
    ? sceneMessages(messages, scene.scene_id)
    : conversationMessages(messages, scene.scene_id, displayNpcId);
  const recordedReply = lastReplyVoiceLines(visibleMessages);
  const replayLines = recordedReply.length || activeLandmark || visibleMessages.length
    ? recordedReply : [{ npcId: displayNpcId, text: profile.greeting }];
  const visibleSceneNotice = sceneMessages(sceneNotice, scene.scene_id);
  const sceneChoices = storyNode === "veta_route_ready"
    ? playerChoices.filter(choice => !choice.target_npc_id || choice.target_npc_id === activeNpcId || choice.action_mode === "movement")
    : gameState?.world_scene.npc_id === activeNpcId
    ? playerChoices : playerChoices.filter(choice => choice.action_mode === "movement" || choice.target_npc_id === activeNpcId);
  const npcChoices = npcChoiceSet?.npcId === activeNpcId ? npcChoiceSet.choices : [];
  // 調查完聖火、還沒告知達索時，在聖火的調查框提供捷徑：直接打開達索的對話框
  const dassoReportShortcut = activeLandmark && activeNpcId === "dasso" && npcChoices.some(choice => choice.choice_id === "dasso_tell_observation");
  const candidateChoices = activeLandmark ? playerChoices
    : activeNpcId === "vidalia" && scene.scene_id === "minglin" ? sceneChoices
      : [...sceneChoices, ...npcChoices];
  const uniqueChoices = candidateChoices.filter((choice, index) =>
    candidateChoices.findIndex(other => other.choice_id === choice.choice_id) === index
  );
  const visibleChoices = uniqueChoices.filter(choice =>
    choice.choice_id !== "walk_to_council" &&
    !(minglinOpeningAndre && storyNode === "minglin_arrival" && activeNpcId === "andre" && choice.choice_id === "meet_andre")
  );
  const guidedChoices = (playerChoices.some(choice => choice.story_choice_id)
    ? playerChoices.filter(choice => choice.story_choice_id)
    : playerChoices).filter(choice => choice.choice_id !== "walk_to_council").slice(0, 3);
  const hasTravelChoices = navigation?.scenes.some(place => place.travel_choice) ?? false;
  const reportChoice = playerChoices.find(choice => choice.choice_id === "review_demo_findings");
  const itemUseChoices = Object.fromEntries(
    playerChoices.filter(choice => choice.item_use_id).map(choice => [choice.item_use_id as string, choice]),
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (scene.scene_id === "fissure" || minglinOpeningAndre) {
      setActiveNpcId("andre");
    } else if (scene.scene_id === "liuchen_valley") {
      setActiveNpcId("menmesvento");
    } else if (scene.scene_id === "lieyi_plains") {
      setActiveNpcId("dasso");
    } else if (scene.scene_id === "border_ruins") {
      setActiveNpcId("seth");
    } else if (scene.scene_id === "minglin" || scene.scene_id === "minglin_life_spring") {
      setActiveNpcId("vidalia");
    }
    setNearTarget(null);
    setActiveLandmark(false);
    setDialogueOpen(false);
    pendingApproach.current = null;
    setTrackedChoice(null);
    setNpcReaction(null);
  }, [scene.scene_id, minglinOpeningAndre]);

  useEffect(() => {
    if (!ready || !sessionId) return;
    let current = true;
    // 調查地標時也取得場景人物的選項，用來判斷是否顯示「去找他」的捷徑
    if (!dialogueOpen || activeNpcId === "vidalia" && scene.scene_id === "minglin") return;
    setNpcChoiceSet(null);
    void requestJson<PlayerChoice[]>(`/api/game/${sessionId}/choices?npc_id=${activeNpcId}`)
      .then(choices => { if (current) setNpcChoiceSet({npcId: activeNpcId, choices}); })
      .catch(() => { /* Free dialogue remains available if shortcuts fail. */ });
    return () => { current = false; };
  }, [ready, dialogueOpen, activeLandmark, activeNpcId, scene.scene_id, sessionId, stateVersion]);

  useEffect(() => {
    const id = window.localStorage.getItem(GAME_SESSION_STORAGE_KEY) ?? window.crypto.randomUUID();
    window.localStorage.setItem(GAME_SESSION_STORAGE_KEY, id);
    const speechWindow = window as typeof window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    setVoiceSupported(Boolean(speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition));
    setTtsSupported("speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined");
    void initialize(id);
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (dialogueOpen) endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, dialogueOpen, displayNpcId, activeLandmark, scene.scene_id]);

  const speakAlanMessage = useCallback((hud: AlanHudState | null | undefined) => {
    if (!hud?.visible || !ttsSupported) return;
    speech.enqueue([{ npcId: "alan", text: hud.message }]);
  }, [ttsSupported, speech.enqueue]);

  useEffect(() => {
    const eventKey = alanHud?.event_key;
    if (!alanHud?.visible || !eventKey || eventKey === lastAlanEventRef.current) return;
    const firstSignal = lastAlanEventRef.current === null;
    lastAlanEventRef.current = eventKey;
    if (firstSignal) return;
    playAlanCue(alanHud.tone);
    if (alanHud.tone !== "calm") speakAlanMessage(alanHud);
  }, [alanHud, speakAlanMessage]);

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (openingDialogue || prologueQueue.length > 0) return;
      if (event.key === "Escape") {
        if (endingCardOpen) { setEndingCardOpen(false); return; }
        stopCharacterVoice();
        setHelpOpen(false);
        setWorldMapOpen(false);
        setRestartConfirm(false);
        setDialogueOpen(false);
        setJournalOpen(false);
      }
      if (endingCardOpen) return;
      if (event.target instanceof HTMLElement && event.target.closest("input,textarea,[contenteditable=true]")) return;
      if (event.repeat) return;
      if (introOpen) return;
      if (event.code === "KeyH") {
        stopCharacterVoice();
        setHelpOpen(true);
        setDialogueOpen(false);
        setWorldMapOpen(false);
        setJournalOpen(false);
      }
      if (event.code === "KeyM") { stopCharacterVoice(); setWorldMapOpen(value => !value); setDialogueOpen(false); setJournalOpen(false); }
      if (event.code === "KeyJ") { stopCharacterVoice(); setJournalOpen(value => !value); setDialogueOpen(false); setWorldMapOpen(false); }
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [introOpen, openingDialogue, prologueQueue.length, endingCardOpen, stopCharacterVoice]);

  async function initialize(id: string) {
    setSceneNotice([]);
    canPersistConversationRef.current = true;
    setSessionId(id);
    setBusy(true);
    setInitializing(true);
    setError("");
    setReady(false);
    try {
      const [character, andre, menmesvento, dasso, seth, syra, state, capabilities] = await Promise.all([
        requestJson<CharacterProfile>("/api/characters/vidalia"),
        requestJson<CharacterProfile>("/api/characters/andre"),
        requestJson<CharacterProfile>("/api/characters/menmesvento"),
        requestJson<CharacterProfile>("/api/characters/dasso"),
        requestJson<CharacterProfile>("/api/characters/seth"),
        requestJson<CharacterProfile>("/api/characters/syra"),
        requestJson<GameStateSummary>("/api/game/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ session_id: id }),
        }),
        requestJson<Capabilities>("/api/capabilities"),
      ]);
      setProfiles({ vidalia: character, andre, menmesvento, dasso, seth, syra });
      setGenerationMode(capabilities.generation_mode);
      setPlayerChoices(await requestJson<PlayerChoice[]>(`/api/game/${id}/choices`));
      setGameState(state);
      if (state.turn_count > 0) setIntroOpen(false);
      // Greetings are rendered from the open character's profile, not stored as another NPC's history.
      let restored: ChatMessage[] = [];
      try {
        const raw = window.localStorage.getItem(conversationKey(id));
        const cached = JSON.parse(raw ?? "null");
        if (raw && cached && cached.format_version !== CONVERSATION_FORMAT_VERSION) {
          try {
            backupLegacyConversation(window.localStorage, conversationKey(id), raw);
          } catch {
            // If backup storage is full, keep the old cache intact and migrate only in memory.
            canPersistConversationRef.current = false;
          }
        }
        if (cached?.turn_number === state.turn_count && cached?.updated_at === state.updated_at &&
          Array.isArray(cached.messages) && cached.messages.every(isChatMessage)) {
          const legacyMessages = (cached.format_version ?? 0) < 3 ? migrateRecordedDialogue(cached.messages) : cached.messages;
          restored = cached.format_version === CONVERSATION_FORMAT_VERSION ? cached.messages : migrateDialogueOwnership(legacyMessages);
          if (canPersistConversationRef.current && cached.format_version !== CONVERSATION_FORMAT_VERSION) {
            window.localStorage.setItem(conversationKey(id), JSON.stringify({ ...cached, format_version: CONVERSATION_FORMAT_VERSION, messages: restored }));
          }
        }
      } catch { /* A missing or old browser record starts with the greeting. */ }
      setMessages(restored);
      setReady(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "無法連線到後端。");
      setMessages([]);
    } finally {
      setBusy(false);
      setInitializing(false);
    }
  }

  const openDialogue = useCallback((targetId: InteractionTarget) => {
    const landmark = targetId === "landmark";
    if (targetId === "vidalia" && scene.scene_id === "minglin" && minglinOpeningAndre) {
      setNotice("請先與安德烈交談，再沿著道路前往圓形廣場。維達利亞正在前方等候。");
      return;
    }
    stopCharacterVoice();
    setActiveLandmark(landmark);
    if (!landmark) {
      setActiveNpcId(targetId);
      // Keep the first greeting in this conversation after the player sends a reply.
      const greeting: ChatMessage = {
        id: window.crypto.randomUUID(), speaker: profiles[targetId].name,
        text: profiles[targetId].greeting, kind: "npc", npcId: targetId,
        targetId, sceneId: scene.scene_id,
      };
      setMessages(current => conversationMessages(current, scene.scene_id, targetId).length
        ? current : [...current, greeting]);
    }
    if (pendingApproach.current) {
      setTrackedChoice(pendingApproach.current);
      pendingApproach.current = null;
      setNotice("已抵達，請選擇行動繼續。");
    }
    setHelpOpen(false);
    setWorldMapOpen(false);
    setJournalOpen(false);
    setDialogueOpen(true);
  }, [profiles, scene.scene_id, minglinOpeningAndre, stopCharacterVoice]);

  function requestChoice(choice: PlayerChoice) {
    setWorldMapOpen(false);
    setJournalOpen(false);
    if (nearTarget === primaryTarget) {
      openDialogue(primaryTarget);
      selectChoice(choice);
    } else {
      pendingApproach.current = choice.choice_id;
      setNotice("正走向人物或地標，抵達後確認行動。");
      approachTarget(primaryTarget);
    }
  }

  function toggleListening() {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const speechWindow = window as typeof window & {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setError("這個瀏覽器不支援語音轉文字，仍可使用文字輸入。");
      return;
    }
    setError("");
    stopCharacterVoice();
    const recognition = new Recognition();
    recognition.lang = "zh-TW";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setInput(transcript);
        setInputType("speech_transcript");
      }
    };
    recognition.onerror = (event) => {
      const message = event.error === "not-allowed"
        ? "麥克風權限未開啟；你可以在瀏覽器設定允許後再試。"
        : "語音辨識沒有成功，請再試一次或使用文字輸入。";
      setError(message);
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  function speakCharacterWithTts(npcId: CharacterVoiceId, text: string) {
    speech.speak([{ npcId, text }]);
  }

  function speakLastResponse() {
    if (speaking) {
      stopCharacterVoice();
      return;
    }
    speech.speak(replayLines);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    const pending = pendingActionRef.current;
    const retryingPending = pending?.text === text && pending.inputType === inputType && pending.expectedStateVersion === stateVersion;
    const conversationNpcId = activeLandmark && scene.scene_id === "veta_source" ? "veta" : activeNpcId;
    void sendAction(
      text,
      inputType,
      retryingPending ? pending.targetNpcId : conversationNpcId,
      retryingPending ? pending.actionMode : "dialogue",
      retryingPending ? pending.destinationSceneId : null,
      retryingPending ? pending.storyChoiceId : null,
      retryingPending ? pending.itemUseId : null,
    );
  }

  function selectChoice(choice: PlayerChoice) {
    if (isSpring && choice.choice_id === "study_spring_echo") springAudio.listen();
    void sendAction(
      choice.message,
      "text",
      choice.target_npc_id,
      choice.action_mode,
      choice.destination_scene_id,
      choice.story_choice_id,
      choice.item_use_id ?? null,
    );
  }

  async function sendAction(
    text: string,
    actionInputType: "text" | "speech_transcript",
    targetNpcId: string | null,
    actionMode: PlayerChoice["action_mode"],
    destinationSceneId: string | null,
    storyChoiceId: string | null,
    itemUseId: string | null = null,
  ) {
    if (!text || !ready || busy) return;
    const voiceRevision = speech.prepare();

    setInput("");
    setInputType("text");
    setBusy(true);
    setError("");
    const playerLine = playerMessage(window.crypto.randomUUID(), text, scene.scene_id, targetNpcId, actionMode);
    setMessages(current => [...current, playerLine]);
    const pending = pendingActionRef.current;
    const canRetryPending = pending?.text === text && pending.inputType === actionInputType && pending.targetNpcId === targetNpcId && pending.actionMode === actionMode && pending.destinationSceneId === destinationSceneId && pending.storyChoiceId === storyChoiceId && pending.itemUseId === itemUseId && pending.expectedStateVersion === stateVersion;
    const actionId = canRetryPending ? pending.actionId : window.crypto.randomUUID();
    pendingActionRef.current = { actionId, text, inputType: actionInputType, targetNpcId, actionMode, destinationSceneId, storyChoiceId, itemUseId, expectedStateVersion: stateVersion };

    try {
      const turn = await requestJson<GameTurnResponse>("/api/game/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          action_id: actionId,
          message: text,
          input_type: actionInputType,
          target_npc_id: targetNpcId,
          action_mode: actionMode,
          destination_scene_id: destinationSceneId,
          story_choice_id: storyChoiceId,
          item_use_id: itemUseId,
          expected_state_version: stateVersion,
        }),
      });
      pendingActionRef.current = null;
      const previousItemIds = new Set(gameState?.player.inventory ?? []);
      const newItems = (turn.state.player.items ?? []).filter(item => !previousItemIds.has(item.item_id));
      if (newItems.length > 0) setAcquiredItems(newItems);
      setGameState(turn.state);
      setTrackedChoice(null);
      if (turn.prologues?.length) {
        const cards = turn.prologues;
        setPrologueQueue(queue => [...queue, ...cards]);
      }
      const count = turn.state.story_progress.findings?.length ?? 0;
      setNotice(
        turn.state.game_status === "completed"
          ? `遊戲完成：${turn.state.final_ending ?? turn.state.story_progress.chapter_title}`
          : turn.state.game_status === "game_over"
            ? `旅程結束：${turn.state.story_progress.chapter_title}`
          : turn.state.story_progress.node_id === "minglin_path_open"
            ? "安德烈要你從他右側繞過，沿道路往議會庭走。"
          : newItems.length > 0
            ? `取得 ${newItems.map(item => item.name).join("、")}。按 J 查看道具。`
          : count > findings.length
            ? `新的調查已記錄。按 J 查看 ${count} 項紀錄。`
            : `故事進度：${turn.state.story_progress.chapter_title}`,
      );
      try {
        const choices = await requestJson<PlayerChoice[]>(`/api/game/${sessionId}/choices`);
        setPlayerChoices(choices);
      } catch { /* The committed turn remains valid if the optional quest refresh fails. */ }
      const playerVisibleDialogue = turn.story.dialogue.filter((line) => line.speaker_name !== "系統");
      const reactionLine = [...playerVisibleDialogue].reverse().find(
        line => line.speaker_type === "npc" && isNpcId(line.speaker_id),
      );
      if (reactionLine && isNpcId(reactionLine.speaker_id)) {
        setNpcReaction({
          npcId: reactionLine.speaker_id,
          cue: resolveNpcReaction(reactionLine.emotion),
          sequence: turn.turn_number,
        });
      } else {
        setNpcReaction(null);
      }
      const committedMessages = turnMessages(turn, playerLine, () => window.crypto.randomUUID());
      const nextMessages = [...messages, ...committedMessages];
      setMessages(nextMessages);
      setSceneNotice(sceneMessages(committedMessages, turn.state.current_scene_id).filter(message => message.kind !== "player"));
      const spokenLines = npcVoiceLines(committedMessages);
      if (spokenLines.length > 0) {
        // Only newly committed replies speak; restoring history never does.
        speech.speak(spokenLines, voiceRevision);
      }
      try {
        if (canPersistConversationRef.current) {
          window.localStorage.setItem(conversationKey(sessionId), JSON.stringify({ format_version: CONVERSATION_FORMAT_VERSION, turn_number: turn.turn_number, updated_at: turn.state.updated_at, messages: nextMessages }));
        }
      } catch { /* The current conversation still works when browser storage is unavailable. */ }
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.code === "STATE_VERSION_CONFLICT") {
        pendingActionRef.current = null;
        try {
          const latest = await requestJson<GameStateSummary>(`/api/game/${sessionId}/state`);
          setGameState(latest);
          setPlayerChoices(await requestJson<PlayerChoice[]>(`/api/game/${sessionId}/choices`));
          setError("遊戲進度已更新，請重新確認目前畫面上的選項。");
        } catch {
          setError("遊戲進度版本衝突，且無法重新取得最新狀態。請稍後重試。");
        }
      } else if (cause instanceof ApiRequestError && ["STORY_CHOICE_UNAVAILABLE", "STORY_CHOICE_MISMATCH", "NPC_UNAVAILABLE"].includes(cause.code ?? "")) {
        pendingActionRef.current = null;
        setError(cause.message);
      } else if (cause instanceof ApiRequestError && cause.code === "STORY_GENERATION_UNAVAILABLE") {
        setError("角色暫時無法回應，這次對話尚未記錄。你可以先選畫面上的固定行動繼續劇情。");
      } else {
        if (cause instanceof ApiRequestError && cause.code === "ACTION_ID_CONFLICT") {
          pendingActionRef.current = null;
        }
        setError(cause instanceof Error ? cause.message : "送出失敗，請稍後再試。");
      }
      setInput(text);
      setMessages(messages);
    } finally {
      setBusy(false);
    }
  }

  async function checkProgress() {
    if (!sessionId || busy) return;
    setBusy(true);
    try {
      const latest = await requestJson<GameStateSummary>(`/api/game/${sessionId}/state`);
      setGameState(latest);
      const pending = pendingActionRef.current;
      if (pending && latest.state_version <= pending.expectedStateVersion) {
        setError("目前尚未看到新進度。若剛送出的行動仍在處理，請稍後再次確認。");
      } else {
        setPlayerChoices(await requestJson<PlayerChoice[]>(`/api/game/${sessionId}/choices`));
        pendingActionRef.current = null;
        if (pending) setInput("");
        setError("");
        setNotice("已同步最新遊戲進度，請確認目前可選的行動。");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暫時無法確認遊戲進度，請稍後再試。");
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    stopCharacterVoice();
    const id = window.crypto.randomUUID();
    window.localStorage.setItem(GAME_SESSION_STORAGE_KEY, id);
    setDialogueOpen(false);
    setRestartConfirm(false);
    setHelpOpen(false);
    setWorldMapOpen(false);
    setJournalOpen(false);
    setAcquiredItems([]);
    setNearTarget(null);
    setActiveLandmark(false);
    pendingApproach.current = null;
    setActiveNpcId("andre");
    setInput("");
    setInputType("text");
    setIntroOpen(true);
    setIntroReplay(false);
    setPrologueQueue([]);
    setOpeningPending(false);
    setOpeningDialogue(false);
    setOpeningReplay(false);
    setNpcReaction(null);
    pendingActionRef.current = null;
    void initialize(id);
  }

  function handleForwardReached() {
    if (!forwardChoice || busy) return;
    setNotice("你沿著鳴霖的道路向前走……");
    void sendAction(
      forwardChoice.message,
      "text",
      forwardChoice.target_npc_id,
      forwardChoice.action_mode,
      forwardChoice.destination_scene_id,
      forwardChoice.story_choice_id,
      forwardChoice.item_use_id ?? null,
    );
  }

  return (
    <main className="game-page">
      <audio
        ref={music.audioRef}
        src={sceneMusic.src}
        loop
        preload="none"
        onPlay={music.onPlay}
        onPause={music.onPause}
        onError={music.onError}
      />
      <section className="map-stage" aria-label={`斜俯視的${scene.region_name}遊戲地圖`}>
        {sessionId && <MinglinGame key={`${sessionId}:${scene.scene_id}:${sceneImageUrl}:${scene.tilemap_url}`} backgroundUrl={sceneImageUrl} sceneId={scene.scene_id} tilemapUrl={scene.tilemap_url} sceneName={scene.display_name} npcNames={Object.fromEntries(Object.entries(profiles).map(([id, profile]) => [id, profile.name])) as Record<NpcId, string>} reaction={npcReaction} visibleNpcIds={visibleNpcIds} interactiveNpcIds={interactiveNpcIds} forwardTriggerEnabled={storyNode === "minglin_path_open" && Boolean(forwardChoice)} paused={introOpen || prologueQueue.length > 0 || openingDialogue || dialogueOpen || helpOpen || worldMapOpen || journalOpen || restartConfirm || endingCardOpen || busy || initializing || !ready} onNearChange={setNearTarget} onInteract={openDialogue} onReachForward={handleForwardReached} onZoomChange={setMapZoom} onSpringProximityChange={setSpringProximity} />}
        <div className="scene-vignette" aria-hidden="true" />
        <AlanHud hud={alanHud} sessionId={sessionId} stateVersion={stateVersion} compactAroundCouncil={scene.scene_id === "minglin"} voiceEnabled={speech.canPlay} onAskStart={speech.prepare} onReplay={() => { if (alanHud) speakCharacterWithTts("alan", alanHud.message); }} onSpeakReply={text => speakCharacterWithTts("alan", text)} />

        <header className="location-banner" aria-label="目前場景">
          <svg className="compass-mark" viewBox="0 0 72 72" fill="none" aria-hidden="true">
            <circle cx="36" cy="36" r="24" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="36" cy="36" r="16" stroke="currentColor" strokeWidth="0.8" />
            <path d="M36 3l6 27 27 6-27 6-6 27-6-27L3 36l27-6L36 3Z" stroke="currentColor" strokeWidth="1.7" />
            <path d="M36 22l4 10 10 4-10 4-4 10-4-10-10-4 10-4 4-10Z" fill="currentColor" />
          </svg>
          <div className="location-copy"><strong>{scene.display_name}</strong><span>{scene.region_name} · {scene.subtitle} · 2D 探索</span></div>
          <span className="location-ornament" aria-hidden="true">✧</span>
        </header>

        <WorldMap sceneId={scene.scene_id} sceneName={scene.region_name === scene.display_name ? scene.display_name : `${scene.region_name}・${scene.display_name}`} expanded={worldMapOpen} onExpandedChange={open => {setWorldMapOpen(open);if(open){stopCharacterVoice();setDialogueOpen(false);setJournalOpen(false);}}} navigation={navigation} onTravel={requestChoice} near={nearTarget===primaryTarget} busy={busy} />

        <div className="game-toolbar">
        {speaking && <button type="button" className="journal-toggle speech-stop" onClick={stopCharacterVoice} aria-label="停止角色語音">■ 停止語音</button>}
        <button type="button" className={`music-toggle character-speech-toggle ${speech.canPlay ? "is-playing" : ""}`}
          onClick={speech.toggle} disabled={!ttsSupported || speech.available !== true}
          aria-pressed={speech.canPlay}
          aria-label={speech.available !== true ? "角色語音尚未啟用" : speech.enabled ? "關閉角色語音" : "開啟角色語音"}
          title={speech.available !== true ? "此瀏覽器不支援角色語音，仍可閱讀對話。" : speech.enabled ? "使用免費瀏覽器語音自動朗讀；點擊關閉角色語音" : "點擊開啟免費瀏覽器語音，之後的新回覆會自動朗讀"}>
          {speech.available === null ? "確認語音中" : speech.available === false ? "語音未啟用" : speech.enabled ? "角色語音開" : "角色語音關"}
        </button>
        <button className="journal-toggle" onClick={()=>{stopCharacterVoice();setJournalOpen(true);setAcquiredItems([]);setDialogueOpen(false);setWorldMapOpen(false);}}>手記 {findings.length} · 道具 {gameState?.player.items?.length ?? 0} <kbd>J</kbd></button>
        {isSpring && <button type="button" className="music-toggle spring-audio-toggle"
          onClick={springAudio.toggle}
          aria-pressed={springAudio.enabled && springAudio.status === "playing"}
          title="泉水與裂響音效；可與背景音樂分別開關"
          aria-label={springAudio.enabled && springAudio.status === "playing" ? "關閉泉眼環境音效" : "開啟泉眼環境音效"}>
          {springAudio.status === "unavailable" ? "重試泉眼音效" : springAudio.enabled && springAudio.status === "playing" ? "◖ 泉眼音效開" : "◖ 開啟泉眼音效"}
        </button>}
        <button
          type="button"
          className={`music-toggle ${music.playing ? "is-playing" : ""}`}
          onClick={() => void music.toggle()}
          aria-label={music.error ? `${music.error}點擊重試` : music.playing ? `關閉${sceneMusic.title}背景音樂` : `播放${sceneMusic.title}背景音樂`}
          aria-pressed={music.playing}
          title={music.error || (music.playing ? `關閉${sceneMusic.title}背景音樂` : `播放${sceneMusic.title}背景音樂`)}
        >♫ {music.error ? "重試音樂" : music.playing ? "音樂開" : "播放音樂"}</button>
        </div>

        {acquiredItems.length > 0 && !journalOpen && <aside className="item-acquired" role="status" aria-live="polite">
          <strong>取得道具 · 已放入手記</strong>
          <ul>{acquiredItems.map(item => <li key={item.item_id}>
            {item.image_url && <img src={item.image_url} alt="" width={48} height={48} />}
            <span>{item.name}</span>
          </li>)}</ul>
          <button type="button" onClick={() => {setJournalOpen(true);setAcquiredItems([]);setDialogueOpen(false);}}>打開 J 手記 →</button>
        </aside>}

        <aside className="quest-banner" aria-label="目前任務">
          <span className="quest-emblem" aria-hidden="true">◇</span>
          <span><small>第 {turnNumber} 回合 · {generationMode === "external_model" ? "AI 互動" : "規則式劇情"}</small><strong>{questLabel}</strong></span>
          <button ref={helpButtonRef} type="button" className="help-button" onClick={() => setHelpOpen(true)} aria-label="查看操作說明" title="操作說明">?</button>
          <button type="button" className="restart-button" onClick={() => setRestartConfirm(true)} disabled={busy} aria-label="重新開始遊戲" title="重新開始">↺</button>
        </aside>

        {!dialogueOpen && nearTarget === "landmark" && (
          <button type="button" className={`near-prompt ${isSpring ? "spring-near-prompt" : ""}`} onClick={interactWithTarget}>
            <kbd>E</kbd> {gameState?.world_scene.interaction_label ?? "調查地標"}
            {isSpring && <small>觀察灰燼與異常聲響</small>}
          </button>
        )}

        {isSpring && springAudio.cracking && <div className="spring-sound-caption" aria-label="環境聲音字幕">
          <strong>喀……喀——</strong><span>泉底傳來斷續的裂響</span>
        </div>}

        <div className="zoom-controls" aria-label="地圖縮放">
          <button type="button" onClick={() => zoomMap({ kind: "step", amount: MAP_ZOOM_STEP })} disabled={!ready || mapZoom >= MAX_MAP_ZOOM} aria-label="放大地圖" title="放大地圖">＋</button>
          <button type="button" className="zoom-level" onClick={() => zoomMap({ kind: "reset" })} disabled={!ready || mapZoom <= MIN_MAP_ZOOM} aria-label="恢復地圖原始大小" title="恢復原始大小">{Math.round(mapZoom * 100)}%</button>
          <button type="button" onClick={() => zoomMap({ kind: "step", amount: -MAP_ZOOM_STEP })} disabled={!ready || mapZoom <= MIN_MAP_ZOOM} aria-label="縮小地圖" title="縮小地圖">−</button>
        </div>

        {!dialogueOpen && <div className="exploration-status"><p>{completedEnding ? `旅程已完成：${completedEnding}結局。` : navigation?.objective ?? (minglinOpeningAndre ? "先與安德烈交談。" : "走近維達利亞，開始調查。")}</p><small>{notice || "WASD／點地面移動 · E 互動 · M 地圖 · J 手記與道具 · H 說明 · 滾輪縮放"}</small>{completedEnding ? <button type="button" onClick={() => setEndingCardOpen(true)}>重看「{completedEnding}」結局 →</button> : <button type="button" onClick={() => setHelpOpen(true)}>不知道怎麼走？看目前可做的事</button>}</div>}
        {!dialogueOpen && speech.error && !error && <div className="speech-notice" role="status">{speech.error}</div>}

        {ready && !introOpen && !helpOpen && !worldMapOpen && !journalOpen && !(dialogueOpen && activeLandmark) && visibleSceneNotice.length > 0 && (
          <aside className="scene-message" aria-label="場景訊息">
            <div className="scene-message-heading"><strong>{scene.display_name}・場景訊息</strong><button type="button" onClick={() => setSceneNotice([])} aria-label="關閉場景訊息">✕</button></div>
            <div className="scene-message-content" role="status">
              {visibleSceneNotice.map(message => <p key={message.id}><span>{message.speaker}：</span>{message.text}</p>)}
            </div>
          </aside>
        )}

        {ready && error && !dialogueOpen && <div className="game-error-banner" role="alert">
          <p>{error}</p>
          <div>
            <button type="button" onClick={() => void checkProgress()} disabled={busy}>確認進度</button>
            <button type="button" onClick={() => setError("")} aria-label="關閉錯誤提示">關閉</button>
          </div>
        </div>}

        <div className="touch-controls" aria-label="移動控制">
          <button type="button" className="touch-turn-left" onClick={() => turnPlayer(-1)} aria-label="向左轉身">↶</button>
          <button type="button" className="touch-up" onClick={() => movePlayer({ dx: 0, dy: -1 })} aria-label="向上移動">▲</button>
          <button type="button" className="touch-turn-right" onClick={() => turnPlayer(1)} aria-label="向右轉身">↷</button>
          <button type="button" className="touch-left" onClick={() => movePlayer({ dx: -1, dy: 0 })} aria-label="向左移動">◀</button>
          <button type="button" className="touch-down" onClick={() => movePlayer({ dx: 0, dy: 1 })} aria-label="向下移動">▼</button>
          <button type="button" className="touch-right" onClick={() => movePlayer({ dx: 1, dy: 0 })} aria-label="向右移動">▶</button>
        </div>

        {dialogueOpen && <section className={`dialogue-panel is-open ${activeLandmark ? "is-landmark" : ""} ${springInvestigation ? "spring-investigation" : ""}`} aria-label={activeLandmark ? scene.display_name : `與${profile.name}對話`}>
          {!activeLandmark && <div key={`${displayNpcId}:${npcReaction?.sequence ?? 0}`} className={`dialogue-portrait npc-${displayNpcId} reaction-${portraitReaction}`} data-reaction={portraitReaction}>
            <Image src={profile.portrait_url} alt={`${profile.name}肖像`} fill sizes="(max-width: 640px) 90px, 175px" />
          </div>}
          <div className="dialogue-main">
            <div className="dialogue-heading">
              <div>{springInvestigation && <span className="spring-eyebrow">現場調查</span>}<h1>{springInvestigation ? "泉眼的異常" : activeLandmark ? scene.display_name : profile.name}</h1>{!activeLandmark && <span className="dialogue-title">{profile.title}</span>}{springInvestigation ? <span className="spring-place">命脈之泉</span> : <><span className="turn-indicator">第 {String(turnNumber).padStart(2, "0")} 回合</span><span className={`generation-badge mode-${generationMode}`}>{generationMode === "external_model" ? "AI 互動" : "規則式劇情"}</span></>}</div>
              <button type="button" className="close-dialogue" onClick={() => { stopCharacterVoice(); setDialogueOpen(false); }} aria-label="關閉對話">✕</button>
            </div>

              <>
                <div className="dialogue-history" aria-live="polite">
                  {visibleMessages.length === 0 && <p className="line-npc">{springInvestigation ? "灰燼沒有沉入泉底，而是貼著水面逆流。你俯身傾聽，流水聲中傳來一陣尖銳、短促的裂響。" : activeLandmark ? scene.description : profile.greeting}</p>}
                  {visibleMessages.map((message) => <p key={message.id} className={`line-${message.kind}`}><span>{message.speaker}：</span>{message.text}</p>)}
                  {busy && ready && <p className="thinking">{activeLandmark ? scene.scene_id === "veta_source" ? "維塔正在思索……" : "正在整理調查結果……" : `${profile.name}正在思索……`}</p>}
                  <div ref={endRef} />
                </div>
                <p className="dialogue-next">{storyNode === "minglin_path_open" ? "讀完後按右上角 ✕，從安德烈右側繞過，沿道路前往議會庭。" : storyNode === "minglin_arrival" && activeNpcId === "andre" ? "回答安德烈的盤問。不知道怎麼回答？可以在右上角「詢問連線」向艾倫求助。" : !activeLandmark && activeNpcId === "dasso" && npcChoices.some(choice => choice.choice_id === "dasso_ask_1" || choice.choice_id === "dasso_tell_observation") ? "提示：告知達索你在聖火觀察到的現象。" : navigation?.objective}</p>
                {(visibleChoices.length > 0 || dassoReportShortcut) && (
                  <div className="dialogue-choices" aria-label="可選行動">
                    {dassoReportShortcut && <button type="button" disabled={!ready || busy} onClick={() => openDialogue("dasso")}>去告訴達索你看到的現象</button>}
                    {visibleChoices.map((choice) => (
                      <button key={choice.choice_id} className={`${trackedChoice===choice.choice_id ? "is-tracked" : ""} ${springInvestigation && ["study_spring_ash", "study_spring_echo"].includes(choice.choice_id) ? "spring-clue-choice" : ""}`} type="button" disabled={!ready || busy} onClick={() => selectChoice(choice)}>
                        {choice.label}
                        {springInvestigation && choice.choice_id === "study_spring_ash" && <small>仔細觀察它漂向哪裡</small>}
                        {springInvestigation && choice.choice_id === "study_spring_echo" && <small>辨別水聲之下的異響</small>}
                      </button>
                    ))}
                  </div>
                )}
                {completedEnding && <button className="ending-view-button" type="button" onClick={() => setEndingCardOpen(true)}>讀完結尾，查看「{completedEnding}」結局畫面 →</button>}
                {error && <p className="dialogue-error" role="alert">{error}</p>}
                {speech.error && <p className="speech-feedback" role="status">{speech.error}</p>}
                {(!activeLandmark || scene.scene_id === "veta_source") && !completedEnding && <form className="dialogue-form" onSubmit={submit}>
                  <label htmlFor="dialogue-input" className="sr-only">對{activeLandmark ? "維塔" : profile.name}說話</label>
                  <input id="dialogue-input" value={input} onChange={(event) => { setInput(event.target.value); setInputType("text"); }} placeholder={ready ? (listening ? "正在聆聽……" : "說出你的想法……") : "等待後端連線……"} disabled={!ready || busy || listening} maxLength={2000} />
                  <button type="button" className={`voice-button ${listening ? "is-listening" : ""}`} onClick={toggleListening} disabled={!ready || busy || !voiceSupported} aria-label={listening ? "停止語音辨識" : "使用麥克風輸入"} title={voiceSupported ? "語音轉文字" : "瀏覽器不支援語音辨識"}>{listening ? "■" : "🎙"}</button>
                  <button type="button" className={`voice-button ${speaking ? "is-speaking" : ""}`} onClick={() => void speakLastResponse()} disabled={!ttsSupported || !speech.canPlay || !replayLines.length} aria-label={speaking ? "停止播放 NPC 回覆" : "播放 NPC 語音"} title={!speech.canPlay ? "角色語音關閉或尚未啟用" : speaking ? "停止播放" : "使用免費瀏覽器語音播放"}>{speaking ? "■" : "🔊"}</button>
                  <button type="submit" disabled={!ready || busy || !input.trim()}>送出 ↗</button>
                </form>}
              </>
          </div>
        </section>}

        {journalOpen && <InvestigationJournal inventory={gameState?.player.items ?? []} findings={findings} objective={navigation?.objective ?? "走近地標開始調查。"} onClose={()=>setJournalOpen(false)} near={nearTarget===primaryTarget} onReport={reportChoice ? ()=>requestChoice(reportChoice) : undefined} itemUseChoices={itemUseChoices} onUseItem={choice=>{setJournalOpen(false);setActiveLandmark(false);setDialogueOpen(true);selectChoice(choice);}} />}

        {initializing && (
          <div className="game-overlay" role="status" aria-live="polite">
            <div className="game-overlay-card"><span className="overlay-rune">✧</span><h2>正在醒於鳴霖林間</h2><p>後頸的通訊微微發熱，遠處傳來地脈崩解的聲音……</p><span className="loading-line" /></div>
          </div>
        )}

        {!initializing && !ready && (
          <div className="game-overlay" role="alert">
            <div className="game-overlay-card"><span className="overlay-rune">✧</span><h2>暫時無法進入遊戲</h2><p>{error || "遊戲服務暫時沒有回應。"}</p><button type="button" onClick={() => void initialize(sessionId)}>重新連線</button></div>
          </div>
        )}

        {helpOpen && (
          <div className="game-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}>
            <section className="game-overlay-card help-card" role="dialog" aria-modal="true" aria-label="操作說明">
              <button type="button" className="overlay-close" onClick={() => setHelpOpen(false)} aria-label="關閉說明">✕</button>
              <span className="overlay-rune">✧</span><h2>旅人指南</h2>
              {(gameState?.act_story || gameState?.scene_story) && <div className="current-guidance scene-story-guidance" aria-label="這裡的故事">
                <h3>這裡的故事{gameState?.scene_story ? `・${gameState.scene_story.title}` : ""}</h3>
                {gameState?.act_story && <p><strong>{gameState.act_story.title}</strong>：{gameState.act_story.narration}</p>}
                {gameState?.scene_story && <p>{gameState.scene_story.narration}</p>}
              </div>}
              <div className="current-guidance" aria-label="目前劇情引導">
                <h3>現在要做什麼</h3>
                <p>{navigation?.objective ?? "走近人物或地標，查看目前可做的事。"}</p>
                {guidedChoices.length > 0 && <><strong>目前可做的事</strong><ul>{guidedChoices.map(choice => <li key={choice.choice_id}>{choice.label}</li>)}</ul></>}
                <p className="guidance-how">{storyNode === "minglin_path_open" ? "從安德烈右側繞過，沿道路往前走到議會庭入口；抵達時就能與維達利亞互動。" : hasTravelChoices ? "點旅途地圖查看亮起的路線；到達後點人物或地標，就能看見當下的固定選項。想聊天也可以自由輸入。" : "點場景中的人物或地標，就能看見當下的固定選項。想聊天也可以自由輸入。"}</p>
                {hasTravelChoices && <button type="button" onClick={() => { setHelpOpen(false); setWorldMapOpen(true); }}>開啟旅途地圖</button>}
              </div>
              <dl><div><dt>移動</dt><dd>左鍵點道路，或使用 WASD／方向鍵；手機可用畫面上的方向按鈕。</dd></div><div><dt>互動</dt><dd>點人物會自動走近並開啟對話；點地標可調查，靠近後也可按 E 互動。</dd></div><div><dt>旅途地圖</dt><dd>點左上角地圖或按 M 查看各地與可走路線；青色光點是目前位置，目的地依劇情逐步開放。</dd></div><div><dt>手記道具</dt><dd>按 J 或點右上「手記」查看調查線索與背包。道具可使用時，會在道具旁出現「使用」按鈕；使用結果會記入手記。</dd></div><div><dt>縮放</dt><dd>滑鼠滾輪或右側 ＋／－；手機可雙指縮放。點倍率可恢復全景。</dd></div><div><dt>轉身</dt><dd>右鍵點想面對的方向，或按 Q／R 原地轉身；手機可用 ↶／↷。</dd></div><div><dt>音樂</dt><dd>右上角按鈕可播放或關閉背景音樂。</dd></div><div><dt>說明</dt><dd>按 H 或點任務框內的「?」可重看本指南；按 Esc 關閉目前視窗。</dd></div></dl>
              <div className="overlay-actions">
                <button type="button" className="secondary-button" onClick={() => { stopCharacterVoice(); setHelpOpen(false); setIntroReplay(true); setIntroOpen(true); }}>重看前導</button>
                <button type="button" className="secondary-button" onClick={replayOpening}>重看艾倫開場</button>
                <button type="button" onClick={() => setHelpOpen(false)}>繼續探索</button>
              </div>
            </section>
          </div>
        )}

        {prologueQueue.length > 0 && !introOpen && (
          <div className="game-overlay" role="presentation">
            <section className="game-overlay-card prologue-card" role="dialog" aria-modal="true" aria-label="場景前導">
              <span className="overlay-rune">✧</span>
              <small className="prologue-kind">{prologueQueue[0].kind === "act" ? "新的一幕" : "抵達新地點"}</small>
              <h2>{prologueQueue[0].title}</h2>
              <p>{prologueQueue[0].narration}</p>
              <p className="prologue-direction">{prologueQueue[0].direction}</p>
              <p className="prologue-hint">之後可按 ? 在旅人指南重看。</p>
              <div className="overlay-actions"><button type="button" onClick={() => setPrologueQueue(queue => queue.slice(1))}>{prologueQueue.length > 1 ? "下一張" : "開始探索"}</button></div>
            </section>
          </div>
        )}

        {openingDialogue && !introOpen && prologueQueue.length === 0 && <OpeningDialogue replay={openingReplay} onComplete={closeOpening} />}

        {restartConfirm && (
          <div className="game-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRestartConfirm(false); }}>
            <section className="game-overlay-card" role="dialog" aria-modal="true" aria-label="重新開始遊戲">
              <span className="overlay-rune">✧</span><h2>重新開始旅程？</h2><p>角色會回到鳴霖林間，從安德烈的引導重新開始。</p>
              <div className="overlay-actions"><button type="button" className="secondary-button" onClick={() => setRestartConfirm(false)}>繼續目前旅程</button><button type="button" onClick={restart}>重新開始</button></div>
            </section>
          </div>
        )}

        {endingCardOpen && completedEnding && <EndingCard ending={completedEnding} onClose={() => setEndingCardOpen(false)} />}

        {introOpen && <StoryIntro onComplete={closeIntro} musicPlaying={music.playing} onToggleMusic={() => { void music.toggle(); }} />}
      </section>
    </main>
  );
}
