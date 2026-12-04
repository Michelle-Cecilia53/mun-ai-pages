"use strict";

const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const storageKey = "mun-ai-pages-v1";
const phases = ["正式辩论", "自由磋商", "决议起草", "表决", "闭幕"];
const seats = {
  FRA: ["法国", "适应资金应与公开的项目进展报告绑定，便于各方核查承诺是否落实。"],
  BRA: ["巴西", "森林保护项目应尊重当地社区的选择，并为持续参与提供资金。"],
  KEN: ["肯尼亚", "我方建议设立地方项目直达资金渠道，减少跨层审批造成的等待。"],
  CHN: ["中国", "技术合作可以扩大适应能力。各方应保留根据本国情况落实的空间。"],
  IND: ["印度", "建议先明确资金来源，再讨论报告频率，避免执行成本挤占项目预算。"],
  USA: ["美国", "可从自愿试点开始，并在两年后根据公开指标审查实施效果。"],
};
const codes = Object.keys(seats);
const avatarFields = {
  hair: ["发型", { swept: "侧分", bob: "齐耳短发", buzz: "寸头", waves: "波浪发", bun: "高发髻" }],
  hairColor: ["发色", { ink: "黑色", brown: "棕色", auburn: "红棕色", silver: "银色" }],
  skin: ["肤色", { light: "浅色", golden: "金色调", warm: "中等", bronze: "古铜色", deep: "深色" }],
  jacket: ["外套", { navy: "海军蓝", wine: "酒红色", teal: "深青色", ivory: "象牙白", charcoal: "炭灰色" }],
  expression: ["表情", { calm: "平静", focused: "专注", smile: "微笑", skeptical: "怀疑" }],
  accessory: ["配饰", { none: "无配饰", glasses: "眼镜", pin: "胸针", headset: "耳麦" }],
  backdrop: ["立绘背景", { midnight: "午夜蓝", plum: "梅紫色", petrol: "深蓝绿色" }],
};
const defaultAvatar = { hair: "swept", hairColor: "ink", skin: "warm", jacket: "navy", expression: "calm", accessory: "none", backdrop: "midnight" };
const gestures = { ready: ["在席待命", ""], hand: ["已举手", "举"], speech: ["已发言", "言"], draft: ["正在起草决议", "笔"], talk: ["正在磋商", "议"], vote: ["已提交表决", "票"] };
const intents = { question: "追问", challenge: "反驳", support: "支持" };
const opening = [
  { country: "KEN", text: seats.KEN[1] },
  { country: "BRA", text: seats.BRA[1] },
  { country: "FRA", text: seats.FRA[1] },
];

function seed() {
  return {
    mode: "practice", country: "FRA", avatar: defaultAvatar, phase: 0,
    messages: opening, queue: [], offers: [], log: [], votes: {}, outcome: null,
    draft: "联合国大会：气候适应与公平转型\n\n1. 建议设立地方主导适应项目的资金试点。\n2. 建议发布透明、可核查的进展报告。",
    revision: 1,
  };
}

function storedState() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && Array.isArray(saved.messages) && Object.hasOwn(seats, saved.country)) {
      const avatar = Object.fromEntries(Object.entries(avatarFields).map(([key, [, values]]) => [
        key, Object.hasOwn(values, saved.avatar?.[key]) ? saved.avatar[key] : defaultAvatar[key],
      ]));
      return { ...seed(), ...saved, avatar };
    }
  } catch { /* The demo can still run without browser storage. */ }
  return seed();
}

let state = storedState();
let index = state.messages.length - 1;
let floor = "";
let playback = 0;
let elapsedUntil = 0;
let remaining = 90;
let reply = null;
let capture = null;
let dictated = "";
let draftLanguage = "";
let translator = null;
let translationPair = "";
let translationVersion = 0;
let translationStatus = 0;
let reading = null;

function persist() {
  try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch { /* Keep the session usable in memory. */ }
}

function list(container, items, empty) {
  container.replaceChildren(...(items.length ? items : [empty]).map((item) => {
    const row = document.createElement("li");
    row.textContent = item;
    return row;
  }));
}

function portrait(avatar) {
  const element = document.createElement("span");
  element.className = "avatar-portrait";
  element.setAttribute("aria-hidden", "true");
  for (const key of Object.keys(avatarFields)) element.dataset[key] = avatar[key];
  for (const part of ["jacket", "shirt", "neck", "face", "eyes", "mouth", "hair", "accessory"]) {
    const layer = document.createElement("span");
    layer.className = "avatar-" + part;
    element.append(layer);
  }
  return element;
}

function avatarFor(country) {
  if (country === state.country) return state.avatar;
  const seat = codes.indexOf(country);
  return {
    ...defaultAvatar,
    hair: Object.keys(avatarFields.hair[1])[seat % 5],
    skin: Object.keys(avatarFields.skin[1])[(seat * 3 + 2) % 5],
    jacket: Object.keys(avatarFields.jacket[1])[(seat + 2) % 5],
    hairColor: Object.keys(avatarFields.hairColor[1])[seat % 4],
  };
}

function clock() {
  const seconds = elapsedUntil ? Math.max(0, Math.ceil((elapsedUntil - Date.now()) / 1000)) : remaining;
  $("counter").textContent = String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
  $("pause-clock").disabled = !floor || seconds === 0;
  $("pause-clock").textContent = elapsedUntil ? "暂停计时" : "继续计时";
}

function reaction(name, description) {
  const element = $("delegate-action");
  element.dataset.action = "ready";
  void element.offsetWidth;
  element.dataset.action = name;
  $("delegate-figure").dataset.gesture = gestures[name][1];
  $("action-status").textContent = gestures[name][0];
  if (description) state.log = [description, ...state.log].slice(0, 80);
}

function renderStage() {
  const record = state.messages[index];
  const activeCountry = capture ? state.country : record?.country ?? floor;
  const shot = $("stage-shot");
  $("stage-country").textContent = activeCountry || "GSL";
  $("speaker").textContent = seats[activeCountry]?.[0] ?? "等待发言";
  $("stage-label").textContent = capture ? "麦克风录入中" : floor && floor === activeCountry ? "当前发言席" : "发言回放";
  $("stage-figure").replaceChildren(portrait(avatarFor(activeCountry || state.country)));
  $("statement").replaceChildren();
  if (record?.reference && !capture) {
    const origin = document.createElement("small");
    origin.textContent = intents[record.intent] + " · " + record.reference;
    $("statement").append(origin);
  }
  const line = document.createElement("p");
  line.dir = "auto";
  line.textContent = capture ? "转写文字会在舞台下方实时显示。" : record?.text ?? "请主席邀请下一位代表。";
  $("statement").append(line);
  if (record?.evidence && !capture) {
    const evidence = document.createElement("small");
    evidence.textContent = "依据 · " + record.evidence;
    $("statement").append(evidence);
  }
  shot.classList.remove("is-changing");
  void shot.offsetWidth;
  shot.classList.add("is-changing");
  $("previous").disabled = index < 1;
  $("next").disabled = index >= state.messages.length - 1;
  $("play").textContent = playback ? "暂停回放" : "连续播放";
  for (const intent of Object.keys(intents)) $(intent).disabled = !record || state.phase > 1 || state.mode === "research";
  if (!capture && !dictated) void translateLine(record?.text ?? "", record?.language ?? "zh");
  clock();
}

function renderTools() {
  all("[data-mode]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.mode === state.mode)));
  $("phase").textContent = phases[state.phase];
  $("delegate-country").textContent = seats[state.country][0];
  $("delegate-figure").replaceChildren(portrait(state.avatar));
  $("delegation").value = state.country;
  $("raise").disabled = state.phase > 1 || state.queue.includes(state.country) || floor === state.country || state.mode === "research";
  $("prepare").disabled = state.phase > 1 || state.mode === "research";
  $("simulate").disabled = $("agent-next").disabled = state.phase > 1 || state.mode === "human";
  $("grant").disabled = !state.queue.length || state.phase > 1;
  $("advance").disabled = state.phase === phases.length - 1 || (state.phase === 3 && !state.outcome);
  $("draft").readOnly = $("save-draft").disabled = state.phase >= 3;
  $("offer-form").querySelector("button").disabled = state.phase > 2 || state.mode === "research";
  const count = Object.values(state.votes);
  all("[data-vote]").forEach((button) => {
    button.disabled = state.phase !== 3 || Boolean(state.outcome);
    button.setAttribute("aria-pressed", String(state.votes[state.country] === button.dataset.vote));
  });
  $("close-vote").disabled = state.phase !== 3 || Boolean(state.outcome) || !count.length;
  $("vote-note").textContent = state.outcome
    ? "最终结果 · " + state.outcome.favor + " 赞成 / " + state.outcome.against + " 反对 / " + state.outcome.abstain + " 弃权 · " + (state.outcome.passed ? "决议通过" : "草案未通过")
    : state.phase === 3 ? "已记录 " + count.length + " 张选票。通过需要至少五个代表席赞成。" : "进入表决阶段后可投票。";
  $("agent-note").textContent = state.mode === "human" ? "此模式由使用者在同一浏览器切换代表团。" : "发言来自各代表的预设政策立场。";
  list($("queue"), state.queue.map((code) => seats[code][0]), "暂无发言申请");
  list($("offers"), state.offers.map((entry) => seats[entry.from][0] + " → " + seats[entry.to][0] + " · " + entry.text), "暂无提案");
  list($("log"), state.log, "暂无会议事件");
  list($("transcript"), state.messages.map((record) => seats[record.country][0] + " · " + record.text), "暂无发言");
}

function update() {
  persist();
  renderTools();
  renderStage();
}

function tool(name) {
  all("[data-tool]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.tool === name)));
  all("[data-panel]").forEach((section) => { section.hidden = section.dataset.panel !== name; });
}

function stopPlayback() {
  clearInterval(playback);
  playback = 0;
}

function goTo(next) {
  stopPlayback();
  stopReading();
  index = next;
  renderStage();
}

function compose(intent) {
  if ($("prepare").disabled) return;
  stopPlayback();
  stopReading();
  reply = intent && state.messages[index] ? { intent, reference: seats[state.messages[index].country][0] + "：" + state.messages[index].text } : null;
  $("composer-title").textContent = reply ? intents[intent] : "准备发言";
  $("quoted").hidden = $("evidence-field").hidden = !reply;
  $("quoted").textContent = reply?.reference ?? "";
  $("evidence").value = "";
  $("composer").hidden = false;
  if (reply) reaction("talk");
  $("speech-text").focus();
}

function addSpeech(record) {
  state.messages = [...state.messages, record].slice(-100);
  index = state.messages.length - 1;
  reaction("speech", seats[record.country][0] + "提交了一段发言。");
  update();
}

function simulate() {
  if ($("simulate").disabled) return;
  stopPlayback();
  stopReading();
  const last = state.messages.at(-1)?.country;
  let seat = (codes.indexOf(last) + 1) % codes.length;
  if (state.mode === "practice" && codes[seat] === state.country) seat = (seat + 1) % codes.length;
  const country = codes[seat];
  floor = country;
  remaining = 90;
  elapsedUntil = Date.now() + 90000;
  addSpeech({ country, text: seats[country][1], language: "zh" });
}

all("[data-mode]").forEach((button) => button.addEventListener("click", () => {
  state.mode = button.dataset.mode;
  if (state.mode === "research") $("composer").hidden = true;
  persist();
  renderTools();
  renderStage();
  $("chamber").scrollIntoView();
}));
all("[data-tool]").forEach((button) => button.addEventListener("click", () => tool(button.dataset.tool)));
for (const code of codes) {
  $("delegation").add(new Option(seats[code][0], code));
  $("partner").add(new Option(seats[code][0], code));
}
$("partner").value = "KEN";
$("delegation").addEventListener("change", () => { state.country = $("delegation").value; update(); });
$("previous").onclick = () => goTo(index - 1);
$("next").onclick = () => goTo(index + 1);
$("play").onclick = () => {
  if (playback) { stopPlayback(); renderStage(); return; }
  stopReading();
  if (index < 0 || index >= state.messages.length - 1) index = 0;
  playback = setInterval(() => {
    if (index >= state.messages.length - 1) stopPlayback();
    else index += 1;
    renderStage();
  }, 5700);
  renderStage();
};
for (const intent of Object.keys(intents)) $(intent).onclick = () => compose(intent);
$("prepare").onclick = () => compose(null);
$("simulate").onclick = $("agent-next").onclick = simulate;
$("cancel-quote").onclick = () => { $("composer").hidden = true; };
$("composer").onsubmit = (event) => {
  event.preventDefault();
  if ($("prepare").disabled || !$("speech-text").value.trim()) return;
  const record = { country: state.country, text: $("speech-text").value.trim(), language: draftLanguage || $("spoken").value.split("-")[0] };
  if (reply) Object.assign(record, reply, { evidence: $("evidence").value.trim() });
  $("speech-text").value = "";
  $("composer").hidden = true;
  draftLanguage = "";
  addSpeech(record);
};
$("raise").onclick = () => {
  if ($("raise").disabled) return;
  state.queue.push(state.country);
  reaction("hand", seats[state.country][0] + "举手申请发言。");
  persist();
  renderTools();
};
$("grant").onclick = () => {
  if ($("grant").disabled) return;
  floor = state.queue.shift();
  remaining = 90;
  elapsedUntil = Date.now() + 90000;
  stopPlayback();
  stopReading();
  const previous = state.messages.findLastIndex((record) => record.country === floor);
  index = previous;
  reaction("ready", "主席向" + seats[floor][0] + "授予了发言席。");
  update();
};
$("pause-clock").onclick = () => {
  if (elapsedUntil) {
    remaining = Math.max(0, Math.ceil((elapsedUntil - Date.now()) / 1000));
    elapsedUntil = 0;
  } else elapsedUntil = Date.now() + remaining * 1000;
  clock();
};
setInterval(clock, 400);
$("advance").onclick = () => {
  if ($("advance").disabled) return;
  floor = "";
  elapsedUntil = 0;
  remaining = 90;
  state.phase += 1;
  reaction("ready", "会议进入" + phases[state.phase] + "。");
  if (state.phase === 1) tool("offers");
  if (state.phase === 2 || state.phase === 3) tool("draft");
  if (state.phase === 4) tool("log");
  $("composer").hidden = state.phase > 1;
  update();
};
$("draft").value = state.draft;
$("draft").onfocus = () => { if (!$("draft").readOnly) reaction("draft"); };
$("save-draft").onclick = () => {
  const draft = $("draft").value.trim();
  if ($("save-draft").disabled || !draft || state.draft === draft) return;
  state.draft = draft;
  state.revision += 1;
  reaction("draft", "已保存决议草案第 " + state.revision + " 版。");
  persist();
  renderTools();
};
all("[data-vote]").forEach((button) => button.addEventListener("click", () => {
  if (button.disabled) return;
  state.votes[state.country] = button.dataset.vote;
  reaction("vote", seats[state.country][0] + "提交了选票。");
  persist();
  renderTools();
}));
$("close-vote").onclick = () => {
  if ($("close-vote").disabled) return;
  const counts = { favor: 0, against: 0, abstain: 0 };
  for (const vote of Object.values(state.votes)) counts[vote] += 1;
  state.outcome = { ...counts, passed: counts.favor >= 5, revision: state.revision };
  reaction("vote", state.outcome.passed ? "决议通过。" : "草案未通过。");
  persist();
  renderTools();
};
$("offer-form").onsubmit = (event) => {
  event.preventDefault();
  const text = $("offer").value.trim();
  const to = $("partner").value;
  if (!text || to === state.country) {
    $("partner").setCustomValidity("请选择另一代表团。");
    $("partner").reportValidity();
    return;
  }
  state.offers = [...state.offers, { from: state.country, to, text }].slice(-30);
  $("offer").value = "";
  reaction("talk", seats[state.country][0] + "向" + seats[to][0] + "提出磋商条件。");
  persist();
  renderTools();
};
$("partner").onchange = () => $("partner").setCustomValidity("");
$("delegation").addEventListener("change", () => $("partner").setCustomValidity(""));

const avatarInputs = {};
for (const [key, [label, values]] of Object.entries(avatarFields)) {
  const field = document.createElement("label");
  field.textContent = label;
  const select = document.createElement("select");
  select.setAttribute("aria-label", label);
  for (const [value, description] of Object.entries(values)) select.add(new Option(description, value));
  select.onchange = previewAvatar;
  field.append(select);
  $("avatar-options").append(field);
  avatarInputs[key] = select;
}
const getAvatar = () => Object.fromEntries(Object.entries(avatarInputs).map(([key, input]) => [key, input.value]));
function previewAvatar() { $("avatar-preview").replaceChildren(portrait(getAvatar())); }
$("avatar-open").onclick = () => {
  for (const [key, input] of Object.entries(avatarInputs)) input.value = state.avatar[key];
  previewAvatar();
  $("avatar-dialog").showModal();
};
$("avatar-close").onclick = () => $("avatar-dialog").close();
$("avatar-form").onsubmit = (event) => {
  event.preventDefault();
  state.avatar = getAvatar();
  update();
  $("avatar-dialog").close();
};

function captions(...lines) {
  $("caption-box").hidden = !lines.some(Boolean);
  $("caption-box").replaceChildren(...lines.filter(Boolean).map((line) => {
    const item = document.createElement("p");
    item.dir = "auto";
    item.textContent = line;
    return item;
  }));
}

async function translateLine(text, language, interim = "", showOriginal = false) {
  const expected = language.split("-")[0] + ":" + $("target").value;
  const request = ++translationVersion;
  captions(showOriginal ? text : "", interim);
  if (!translator || expected !== translationPair || !text) return;
  try {
    const translated = await translator.translate(text);
    if (request === translationVersion) captions(showOriginal ? text : "", interim, "译文 · " + translated);
  } catch {
    if (request === translationVersion) $("caption-status").textContent = "该段字幕翻译失败，原文仍可阅读。";
  }
}

$("translate").onclick = async () => {
  if (!window.Translator) {
    $("caption-status").textContent = "当前浏览器不支持设备端字幕翻译。";
    return;
  }
  const sourceLanguage = $("spoken").value.split("-")[0];
  const targetLanguage = $("target").value;
  if (sourceLanguage === targetLanguage) {
    $("caption-status").textContent = "请选择与发言不同的字幕语言。";
    return;
  }
  const request = ++translationStatus;
  $("caption-status").textContent = "正在准备翻译模型…";
  try {
    const nextTranslator = await window.Translator.create({ sourceLanguage, targetLanguage });
    if (request !== translationStatus) { nextTranslator.destroy(); return; }
    translator?.destroy();
    translator = nextTranslator;
    translationPair = sourceLanguage + ":" + targetLanguage;
    $("caption-status").textContent = "该语言对的翻译已开启。";
    const record = state.messages[index];
    void translateLine(dictated || record?.text || "", dictated ? sourceLanguage : record?.language ?? sourceLanguage, "", Boolean(dictated));
  } catch {
    if (request === translationStatus) $("caption-status").textContent = "浏览器无法加载该语言对，仍可查看原文字幕。";
  }
};

$("microphone").onclick = () => {
  if (capture) { capture.stop(); return; }
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!Recognition) {
    $("caption-status").textContent = "当前浏览器不支持麦克风转写。";
    return;
  }
  stopPlayback();
  stopReading();
  const engine = new Recognition();
  const language = $("spoken").value;
  engine.lang = language;
  engine.continuous = true;
  engine.interimResults = true;
  engine.onresult = ({ results }) => {
    const chunks = Array.from(results);
    dictated = chunks.filter((chunk) => chunk.isFinal).map((chunk) => chunk[0].transcript).join(" ").slice(0, 1000);
    const interim = chunks.filter((chunk) => !chunk.isFinal).map((chunk) => chunk[0].transcript).join(" ");
    draftLanguage = language.split("-")[0];
    void translateLine(dictated, language, interim, true);
    if (dictated.length >= 1000) engine.stop();
  };
  engine.onerror = () => { $("caption-status").textContent = "识别失败，请检查麦克风权限或改为手动输入。"; };
  engine.onend = () => {
    capture = null;
    $("spoken").disabled = false;
    $("microphone").textContent = "开启麦克风";
    $("use-dictation").hidden = !dictated;
    renderStage();
  };
  try {
    dictated = "";
    capture = engine;
    $("microphone").textContent = "停止麦克风";
    $("use-dictation").hidden = true;
    $("spoken").disabled = true;
    engine.start();
    $("caption-status").textContent = "正在听取发言。";
    renderStage();
  } catch {
    engine.onend();
    $("caption-status").textContent = "无法开启麦克风。";
  }
};
$("use-dictation").onclick = () => {
  if ($("prepare").disabled) return;
  compose(null);
  $("speech-text").value = dictated;
  $("use-dictation").hidden = true;
  dictated = "";
};

function stopReading() {
  if (reading) {
    reading = null;
    window.speechSynthesis.cancel();
  }
  $("speak").textContent = "朗读当前发言";
}

$("speak").onclick = () => {
  if (reading) { stopReading(); return; }
  const record = state.messages[index];
  const language = record?.language ?? "zh";
  const voice = window.speechSynthesis?.getVoices().find((item) => item.localService && item.lang.split("-")[0] === language);
  if (!record || !voice || capture) {
    $("caption-status").textContent = "本机没有合适的朗读语音，或麦克风正在录入。";
    return;
  }
  stopPlayback();
  const message = new SpeechSynthesisUtterance(record.text);
  message.voice = voice;
  message.lang = voice.lang;
  message.onend = message.onerror = () => { if (reading === message) stopReading(); };
  reading = message;
  $("speak").textContent = "停止朗读";
  window.speechSynthesis.speak(message);
};

renderTools();
renderStage();
