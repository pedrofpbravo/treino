// Treino: UI layer. Same architecture as MercadoJa: one main module,
// direct DOM, hash-free tab navigation, optimistic writes through db.js.
// Firestore's local cache gives latency compensation: every write below
// fires the relevant onSnapshot immediately, so the UI re-renders from a
// single source of truth and still feels instant (and works offline).

// Open the app with #debug to preview every screen and flow with sample
// in-memory data (six weeks of history), no Firebase needed.
import * as realDb from "./db.js";
import * as fakeDb from "./fakedb.js";
const db = location.hash === "#debug" ? fakeDb : realDb;
import {
  normalize,
  resolveProg3xEntries,
  resolveProg4x,
  resolveWorkoutBackfill,
  resolveDateMove,
  BACKFILL_2026_10_04,
  PROG4X_PROGRAM_ID,
  PROG4X_PROGRAM_NAME,
  todayStr,
  fmtDate,
  fmtDateFull,
  fmtDateWeekday,
  draftHasRecordableSets,
  pendingRecoveries,
  parseDraftKey,
  addDaysStr,
  weekStartStr,
  weekRangeLabel,
  chartPeriodCount,
  logDocId,
  prefillSets,
  resolveWorkoutExercise,
  swapBackSuggestion,
  draftHasExerciseSets,
  effectiveDayEntries,
  draftSetDone,
  draftAllDone,
  recordedSets,
  draftFromLog,
  isWarmupSet,
  workingSets,
  warmupEntryIds,
  warmupSet,
  WARMUP_MAX_PER_DAY,
  WARMUP_REST_SECS,
  cycleProgress,
  cycleHistory,
  cycleMuscleSets,
  monthBounds,
  monthMuscleSets,
  weeklyAverage,
  entryReps,
  normalizeDecimalInput,
  parseDecimal,
  parseRefWeight,
  fmtWeightNum,
  flipSetsWeights,
  referenceWeightFor,
  flagSuspiciousSets,
  MAX_SETS,
  clampTargetSets,
  targetLabel,
  setsLabel,
  groupSessions,
  progressionSeries,
  refProposals,
  loadInsights,
  exercisesFromLogs,
  exerciseHistory,
  weeklyFrequency,
  weeklyMuscleSets,
  dailyMuscleSets,
  weeklyCardio,
  dailyCardio,
  monthlyCardio,
  sortByOrder,
  sortProgramsFavoriteFirst,
  favoriteProgramId,
  sortExercises,
  searchExercisesByText,
  GYMS,
  DEFAULT_GYM,
  isGymId,
  gymName,
  logGym,
  logsForGym,
  exerciseRefWeight,
  exerciseNote,
  flipRefWeightText,
  normalizePulley,
  oppositePulley,
  buildPulleyTwinData,
  pulleyTwinOf,
  pulleyQuickSwap,
  TECH_NOTE_MAX,
  entryTechFields,
  normalizeTechnique,
  techniqueLabel,
  sanitizeSupersets,
  supersetInfo,
  canLinkSuperset,
  moveEntry,
  removeEntryAt,
  syncTechniqueSets,
  refreshAutoDrops,
  nextDropWeight,
  resolveUl4xTechniques,
  resolveMuscleReview,
} from "./logic.js";
import { lineChart, barChart } from "./charts.js";

// Shown in Ajustes so anyone can tell which deploy a phone is running.
// Keep in sync with CACHE in sw.js.
const APP_VERSION = "v8.2";

const $ = (id) => document.getElementById(id);

const COLLAPSED_KEY = "gym:collapsed";
let collapsedCards = new Set();
try {
  const stored = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || "[]");
  collapsedCards = new Set(Array.isArray(stored) ? stored.filter((key) => typeof key === "string") : []);
} catch {
  collapsedCards = new Set();
}

function saveCollapsedCards() {
  localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsedCards]));
}

// ---------- workout drafts ----------
// A workout in progress lives ONLY here (localStorage) until "Finalizar
// treino" writes it to Firestore: expanding/collapsing cards and checking
// sets never touch the history. Shape:
// { "date|dayId": { exerciseId: sets[], __subs: { originalId: substituteId } } }.
// v7.9: drafts from previous dates are KEPT when they hold checked sets and
// that day was never finished: they are offered for registration under their
// real date (see maybePromptRecovery). Only empty ones, or ones whose session
// is already finished, are pruned.

const DRAFTS_KEY = "gym:drafts";
let drafts = {};
try {
  const stored = JSON.parse(localStorage.getItem(DRAFTS_KEY) || "{}");
  if (stored && typeof stored === "object" && !Array.isArray(stored)) drafts = stored;
} catch {
  drafts = {};
}

function saveDrafts() {
  localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
}

function pruneDrafts(today) {
  let changed = false;
  Object.keys(drafts).forEach((key) => {
    if (key.startsWith(`${today}|`)) return;
    // Old draft: keep it while it has recordable sets and no finished session.
    // Before the sessions snapshot arrives only the "nothing to record" kind
    // can be judged, so everything else waits.
    let keep = draftHasRecordableSets(drafts[key]);
    if (keep && sessionsSnapshotReady) {
      const sep = key.indexOf("|");
      const date = key.slice(0, sep);
      const dayId = key.slice(sep + 1);
      if (sep < 0 || finishedSession(date, dayId)) keep = false;
    }
    if (keep) return;
    delete drafts[key];
    changed = true;
  });
  if (changed) saveDrafts();
}

const draftKeyOf = (date, dayId) => `${date}|${dayId}`;

// v8.0: a draft carries the gym it is being trained at as reserved metadata
// (`__gym`, like `__subs`/`__entries`): it never counts as exercise sets.
// Drafts from before the gym selector have none: a draft dated today follows
// the current gym, an older one (recovery flow) is Campo Belo.
const newDayDraft = () => ({ __gym: state.gym });
const draftIsEmpty = (dayDraft) => Object.keys(dayDraft).every((key) => key === "__gym");
const draftGym = (dayDraft, date) =>
  isGymId(dayDraft?.__gym) ? dayDraft.__gym : date === todayStr() ? state.gym : DEFAULT_GYM;

function dayDraftFor(date, dayId) {
  const dayDraft = drafts[draftKeyOf(date, dayId)];
  return dayDraft && typeof dayDraft === "object" && !Array.isArray(dayDraft) ? dayDraft : null;
}

function draftSetsFor(date, dayId, exerciseId) {
  const sets = dayDraftFor(date, dayId)?.[exerciseId];
  return Array.isArray(sets) ? sets : null;
}

function setDraftSets(date, dayId, exerciseId, sets) {
  const key = draftKeyOf(date, dayId);
  if (!drafts[key]) drafts[key] = newDayDraft();
  drafts[key][exerciseId] = sets;
  saveDrafts();
}

function setDraftSubstitution(date, dayId, originalExerciseId, substituteExerciseId) {
  const key = draftKeyOf(date, dayId);
  if (substituteExerciseId) {
    if (!dayDraftFor(date, dayId)) drafts[key] = newDayDraft();
    const subs = drafts[key].__subs;
    if (!subs || typeof subs !== "object" || Array.isArray(subs)) drafts[key].__subs = {};
    drafts[key].__subs[originalExerciseId] = substituteExerciseId;
  } else {
    const dayDraft = dayDraftFor(date, dayId);
    if (dayDraft?.__subs && typeof dayDraft.__subs === "object") {
      delete dayDraft.__subs[originalExerciseId];
      if (Object.keys(dayDraft.__subs).length === 0) delete dayDraft.__subs;
    }
    if (dayDraft && draftIsEmpty(dayDraft)) delete drafts[key];
  }
  saveDrafts();
}

function setDraftEntries(date, dayId, entries) {
  const key = draftKeyOf(date, dayId);
  if (entries != null) {
    if (!dayDraftFor(date, dayId)) drafts[key] = newDayDraft();
    drafts[key].__entries = entries;
  } else {
    const dayDraft = dayDraftFor(date, dayId);
    if (dayDraft) delete dayDraft.__entries;
    if (dayDraft && draftIsEmpty(dayDraft)) delete drafts[key];
  }
  saveDrafts();
}

function discardDraftSets(date, dayId, exerciseId) {
  const key = draftKeyOf(date, dayId);
  const dayDraft = dayDraftFor(date, dayId);
  if (!dayDraft) return;
  delete dayDraft[exerciseId];
  if (draftIsEmpty(dayDraft)) delete drafts[key];
}

function dayDraftStarted(date, dayId) {
  return draftHasExerciseSets(dayDraftFor(date, dayId));
}

function workoutStarted(date, dayId) {
  const stored = localStorage.getItem("gym:workoutStart");
  if (!stored) return false;
  const separator = stored.indexOf("|");
  if (separator < 0 || stored.slice(0, separator) !== date) {
    localStorage.removeItem("gym:workoutStart");
    return false;
  }
  return stored === `${date}|${dayId}`;
}

// ---------- gym (v8.0) ----------

const GYM_KEY = "gym:academia";
function readStoredGym() {
  try {
    const stored = localStorage.getItem(GYM_KEY);
    return isGymId(stored) ? stored : DEFAULT_GYM;
  } catch {
    return DEFAULT_GYM;
  }
}

// ---------- state ----------

const state = {
  gym: readStoredGym(), // current gym id (see GYMS in logic.js)
  muscles: [], // sorted by order
  exercises: [],
  exercisesById: new Map(),
  programs: [], // sorted by order
  days: [],
  logs: [],
  logsById: new Map(),
  sessions: [],
  cardioTypes: [], // sorted by order
  cardio: [],
  tab: "treino",
  programId: localStorage.getItem("gym:program") || null,
  dayId: localStorage.getItem("gym:day") || null,
  search: "",
  muscleFilter: null, // id of the selected muscle group, null = Todos
  histView: "sessoes",
  cardioChartView: "week",
  seriesView: "week",
  seriesWeekOffset: 0,
  seriesDayOffset: 0,
  seriesMonthOffset: 0,
  seriesCycleOffset: 0, // 0 = newest cycle; grows towards older ones
  seriesOpenMuscleId: null,
  progExerciseId: null,
  editingExerciseId: null,
  editingDayId: null,
  dayEditScope: "permanent",
  detailExerciseId: null,
  detailEffectiveExerciseId: null,
  exlogExerciseId: null, // exercise shown in the full-log sheet
  techToday: null, // {dayId, exerciseId, entries}: open "Técnica de hoje" sheet
  progressionRows: [], // progression sheet: [{exerciseId, name, from, to, delta, on}]
  reorderMode: false,
  draftEntries: [], // day sheet: [{exerciseId, targetSets, repMin, repMax}]
  draftPrimaryMuscleId: null,
  draftSecondary: new Set(), // exercise sheet muscle picks
  draftSimilarIds: new Set(), // immediate-save links shown in the exercise sheet
  seededMuscles: false,
  seededExercises: false,
  seededPrograms: false,
  seededCardioTypes: false,
  listenersStarted: false,
  lastTreinoRenderDate: null,
};

// ---------- tiny UI helpers ----------

let toastTimer = null;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2600);
}

function openSheet(id) {
  $("sheet-backdrop").hidden = false;
  $(id).hidden = false;
}

// A cycle celebration that came due while the progression sheet was open
// waits here and is shown as soon as that sheet closes (see closeSheets).
let deferredCycle = null;

function closeSheets() {
  const hadProgression = !$("sheet-progression").hidden;
  state.exlogExerciseId = null;
  state.techToday = null;
  state.detailExerciseId = null;
  state.detailEffectiveExerciseId = null;
  state.progressionRows = [];
  $("sheet-backdrop").hidden = true;
  document.querySelectorAll(".sheet").forEach((s) => (s.hidden = true));
  if (hadProgression && deferredCycle) {
    const pending = deferredCycle;
    deferredCycle = null;
    showCompletedCycle(pending.program, pending.progress);
  }
  // v7.9: the recovery pop-up cannot be lost; whatever closed it, it comes
  // back once nothing else is open (after the cycle sheet, if one just opened).
  if (!recoveryHold) maybePromptRecovery();
}

// ---------- unfinished-workout recovery (v7.9) ----------

let recovery = null; // { key, date, dayId, target, discardArmed } while the pop-up is open
let recoveryHold = false; // set while a finish flow is mid-transition

const anySheetOpen = () => [...document.querySelectorAll(".sheet")].some((s) => !s.hidden);

function maybePromptRecovery() {
  if (
    !exerciseSnapshotReady || !programsSnapshotReady || !daysSnapshotReady ||
    !logsSnapshotReady || !sessionsSnapshotReady || !moveLower1101Settled
  ) {
    return;
  }
  if (anySheetOpen()) return;
  const next = pendingRecoveries(drafts, todayStr(), state.sessions)[0];
  if (!next) {
    recovery = null;
    return;
  }
  showRecovery(next);
}

// Finish target: which day and date a finish flow acts on. Same-day finishing
// targets the open day today; recovery targets an old draft's own day and date.
function currentFinishTarget() {
  const day = currentDay();
  if (!day) return null;
  const date = todayStr();
  return {
    day,
    program: currentProgram(),
    date,
    key: null,
    recovery: false,
    entries: null,
    gym: draftGym(dayDraftFor(date, day.id), date),
  };
}

function recoveryTarget({ key, date, dayId }) {
  const dayDraft = dayDraftFor(date, dayId);
  const catalogDay = state.days.find((d) => d.id === dayId) || null;
  const draftIds = Object.keys(dayDraft || {}).filter((id) => !id.startsWith("__"));
  const baseEntries = catalogDay
    ? effectiveDayEntries(catalogDay, dayDraft)
    : draftIds.map((exerciseId) => ({
        exerciseId,
        targetSets: Array.isArray(dayDraft[exerciseId]) ? dayDraft[exerciseId].length : 1,
      }));
  const known = new Set(baseEntries.map((entry) => entry.exerciseId));
  // Sets of an exercise no longer in the day still get recorded.
  const entries = [
    ...baseEntries,
    ...draftIds
      .filter((id) => !known.has(id))
      .map((exerciseId) => ({
        exerciseId,
        targetSets: Array.isArray(dayDraft[exerciseId]) ? dayDraft[exerciseId].length : 1,
      })),
  ];
  const day = catalogDay || { id: dayId, name: "Treino", programId: null, entries };
  const program = day.programId ? state.programs.find((p) => p.id === day.programId) || null : null;
  return { day, program, date, key, recovery: true, entries, gym: draftGym(dayDraft, date) };
}

function showRecovery(rec) {
  const target = recoveryTarget(rec);
  const isNew = !recovery || recovery.key !== rec.key;
  recovery = { ...rec, target, discardArmed: isNew ? false : recovery.discardArmed };

  $("recover-sub").textContent =
    `${target.day.name} · ${fmtDateWeekday(rec.date)}` +
    (target.gym !== DEFAULT_GYM ? ` · ${gymName(target.gym)}` : "");
  const ul = $("recover-list");
  ul.innerHTML = "";
  let recordable = 0;
  buildFinishPlans(target).forEach(({ resolved, recorded }) => {
    if (recorded.length === 0) return;
    const li = document.createElement("li");
    li.className = "row-line";
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = resolved.missingSubstitute
      ? `${resolved.originalExercise?.name || resolved.originalExerciseId} (substituto removido)`
      : resolved.exercise?.name || resolved.exerciseId;
    const sub = document.createElement("span");
    sub.className = "row-sub";
    sub.textContent = setsLabel(recorded) || "feito";
    li.append(name, sub);
    ul.appendChild(li);
    if (!resolved.missingSubstitute) recordable++;
  });

  const registerBtn = $("btn-recover-register");
  registerBtn.textContent = `Registrar em ${fmtDate(rec.date)}`;
  registerBtn.disabled = recordable === 0;
  renderRecoverDiscard();
  openSheet("sheet-recover");
}

function renderRecoverDiscard() {
  const armed = !!recovery?.discardArmed;
  const btn = $("btn-recover-discard");
  btn.textContent = armed ? "Toque de novo para descartar" : "Descartar";
  btn.classList.toggle("danger", armed);
}

function discardRecovery() {
  if (!recovery) return;
  if (!recovery.discardArmed) {
    recovery.discardArmed = true;
    renderRecoverDiscard();
    return;
  }
  const { key } = recovery;
  recovery = null;
  delete drafts[key];
  saveDrafts();
  recoveryHold = true;
  closeSheets();
  recoveryHold = false;
  renderTreino();
  maybePromptRecovery();
  toast("Treino descartado.");
}

function registerRecovery() {
  if (!recovery) return;
  reviewAndFinishWorkout(recovery.target);
}

function muscleName(id) {
  return state.muscles.find((m) => m.id === id)?.name || "";
}

function muscleSummary(ex) {
  const extras = (ex.secondaryMuscleIds || []).map(muscleName).filter(Boolean);
  const main = muscleName(ex.primaryMuscleId);
  if (!main) return extras.join(", ");
  return extras.length > 0 ? `${main} · ${extras.join(", ")}` : main;
}

const currentProgram = () => state.programs.find((p) => p.id === state.programId) || null;
const currentDay = () => state.days.find((d) => d.id === state.dayId) || null;
const daysOf = (programId) =>
  sortByOrder(state.days.filter((d) => d.programId === programId));
const sessionId = (date, dayId) => `sess-${date}-${dayId}`;
const finishedSession = (date, dayId) =>
  state.sessions.find((session) => session.id === sessionId(date, dayId)) || null;

function refWeightLabel(refWeight) {
  if (!refWeight) return "";
  const value = String(refWeight).trim();
  const parsed = parseRefWeight(value);
  return /^[-\u2212]?\d+(?:[.,]\d+)?$/.test(value) && parsed !== null
    ? `${fmtWeightNum(parsed)}kg`
    : value;
}

// The weight field holds a magnitude: assisted (counterweight) exercises show
// a fixed minus sign before it and store the negative value.
function numericRefWeight(id, assisted = false) {
  const normalized = normalizeDecimalInput($(id).value.trim());
  const value = parseDecimal(normalized);
  if (normalized === "" || value === null) return "";
  const magnitude = Math.max(0, value);
  return String(assisted && magnitude > 0 ? -magnitude : magnitude);
}

// Text for the refWeight field: the magnitude for assisted exercises with a
// plain numeric reference, the stored text otherwise.
function refWeightFieldValue(ex, gymId = state.gym) {
  const raw = String(exerciseRefWeight(ex, gymId) || "");
  if (ex?.assisted === true && /^[-\u2212]?\d+(?:[.,]\d+)?$/.test(raw.trim())) {
    return String(Math.abs(parseRefWeight(raw)));
  }
  return raw;
}

// Edit sheets (v8.0): the ref and note fields belong to the CURRENT gym. In
// another gym their labels say so and a hint shows Campo Belo's values.
function applyGymFieldLabels(prefix, ex) {
  const other = state.gym !== DEFAULT_GYM;
  const suffix = other ? ` (${gymName(state.gym)})` : "";
  // the quick-detail sheet shares a row with Séries/Reps: shorter label there
  const refLabel = prefix === "det" ? "Peso ref." : "Peso de referência";
  $(`${prefix}-refweight-label`).textContent = `${refLabel}${suffix}`;
  $(`${prefix}-note-label`).textContent = other
    ? `Comentário (${gymName(state.gym)})`
    : "Comentário (posição da máquina, ajustes…)";
  const hint = $(`${prefix}-gym-hint`);
  hint.hidden = !other || !ex;
  if (hint.hidden) return;
  const ref = refWeightLabel(exerciseRefWeight(ex, DEFAULT_GYM));
  const note = exerciseNote(ex, DEFAULT_GYM).replace(/\n/g, " · ");
  hint.textContent = `${gymName(DEFAULT_GYM)}: ${ref || "—"}${note ? ` · ${note}` : ""}`;
}

// The ref/note part of an exercise save. The current gym's values come from
// the form; the other gym's fields are never part of the write (the per-gym
// maps are written key by key in db.updateExercise). Only a change of the
// "Assistido" flag also flips the sign of the other gyms' stored refs, so every
// gym keeps the same sign convention.
function buildGymRefData(ex, refText, noteText, newAssisted) {
  const gym = state.gym;
  const toggled = !!ex && (ex.assisted === true) !== newAssisted;
  const flippedOthers = (map) => {
    const out = {};
    Object.keys(map || {}).forEach((id) => {
      if (id === gym) return;
      const flipped = flipRefWeightText(map[id], newAssisted);
      if (flipped !== map[id]) out[id] = flipped;
    });
    return out;
  };
  if (gym === DEFAULT_GYM) {
    const data = { refWeight: refText, note: noteText };
    if (toggled) {
      const others = flippedOthers(ex.gymRefWeights);
      if (Object.keys(others).length > 0) data.gymRefWeights = others;
    }
    return data;
  }
  const data = { gymRefWeights: { [gym]: refText }, gymNotes: { [gym]: noteText } };
  if (toggled) {
    const base = flipRefWeightText(ex.refWeight, newAssisted);
    if (base !== ex.refWeight) data.refWeight = base;
    Object.assign(data.gymRefWeights, flippedOthers(ex.gymRefWeights));
  }
  return data;
}

// Wires an exercise sheet's "Assistido" checkbox to its minus adornment.
function syncAssistedMinus(checkboxId, minusId) {
  $(minusId).hidden = !$(checkboxId).checked;
}

// Turning `assisted` on or off: offers to flip the sign of the old logs (and of
// the weights of that exercise in local drafts). window.confirm, like the
// other confirmations of the app. No logs with the old sign -> no question.
function offerAssistedConversion(ex, newAssisted) {
  if (!ex || (ex.assisted === true) === newAssisted) return;
  const updates = [];
  state.logs
    .filter((log) => log.exerciseId === ex.id)
    .forEach((log) => {
      const { sets, changed } = flipSetsWeights(log.sets, newAssisted);
      if (changed) updates.push({ id: log.id, sets });
    });
  if (updates.length === 0) return;
  const word = newAssisted ? "negativo" : "positivo";
  if (!confirm(`Converter ${updates.length} registros antigos para ${word}?`)) return;
  db.flipExerciseWeights(ex.id, updates).catch(() => toast("Erro ao converter registros."));
  let draftsChanged = false;
  Object.values(drafts).forEach((dayDraft) => {
    if (!dayDraft || typeof dayDraft !== "object") return;
    Object.keys(dayDraft).forEach((key) => {
      if (key.startsWith("__") || !Array.isArray(dayDraft[key])) return;
      const effective = dayDraft.__subs?.[key] || key;
      if (effective !== ex.id) return;
      const { sets, changed } = flipSetsWeights(dayDraft[key], newAssisted);
      if (changed) {
        dayDraft[key] = sets;
        draftsChanged = true;
      }
    });
  });
  if (draftsChanged) {
    saveDrafts();
    renderTreino();
  }
}

// ---------- treino ----------

// Per-program day memory: localStorage["gym:dayByProgram"] = {programId: dayId}.
function readDayByProgram() {
  try {
    const parsed = JSON.parse(localStorage.getItem("gym:dayByProgram") || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// The one place that assigns state.dayId: keeps `gym:day` (last day overall) and
// `gym:dayByProgram` (last day per program) in sync. A null day is stored as ""
// in `gym:day` and never recorded in the per-program map.
function setSelectedDay(dayId) {
  state.dayId = dayId || null;
  localStorage.setItem("gym:day", state.dayId || "");
  if (state.dayId && state.programId) {
    const map = readDayByProgram();
    map[state.programId] = state.dayId;
    try {
      localStorage.setItem("gym:dayByProgram", JSON.stringify(map));
    } catch {
      // storage full or blocked: the memory is only a convenience
    }
  }
}

// Selects a program in the Treino tab plus its remembered day (else its first
// day) and re-renders. Returns false when the program does not exist.
function selectProgram(programId) {
  if (!state.programs.some((p) => p.id === programId)) return false;
  state.reorderMode = false;
  state.programId = programId;
  state.seriesCycleOffset = 0; // Séries > Ciclo opens on the newest cycle of the new program
  localStorage.setItem("gym:program", programId);
  const days = daysOf(programId);
  const remembered = readDayByProgram()[programId];
  setSelectedDay(days.some((d) => d.id === remembered) ? remembered : days[0]?.id || null);
  renderTreino();
  return true;
}

// Selects the favorite program (if any). Used once per page load at boot and
// available to later flows (e.g. right after a migration creates a favorite).
function selectFavoriteProgram() {
  const id = favoriteProgramId(state.programs);
  return id ? selectProgram(id) : false;
}

// Cold boot: once the first non-empty programs snapshot and the days snapshot
// are both in, open the favorite program. Runs once per page load, whether or
// not a favorite exists, so later switches and later favorite changes never
// move the user.
function applyFavoriteOnBoot() {
  if (favoriteAppliedOnBoot || state.programs.length === 0 || !daysSnapshotReady) return;
  favoriteAppliedOnBoot = true;
  selectFavoriteProgram();
}

function selectDefaults() {
  const previousProgramId = state.programId;
  const previousDayId = state.dayId;
  // Heal stale localStorage selections (deleted program/day).
  if (!currentProgram()) {
    state.programId = state.programs[0]?.id || null;
    state.seriesCycleOffset = 0;
    localStorage.setItem("gym:program", state.programId || "");
  }
  const days = state.programId ? daysOf(state.programId) : [];
  if (!days.some((d) => d.id === state.dayId)) {
    setSelectedDay(days[0]?.id || null);
  }
  if (state.programId !== previousProgramId || state.dayId !== previousDayId) {
    state.reorderMode = false;
  }
}

// ---------- gym picker (Treino header) ----------

function setGymPickerOpen(open) {
  $("gym-list").hidden = !open;
  $("gym-btn").setAttribute("aria-expanded", String(open));
}

function renderGymPicker() {
  $("gym-btn").textContent = `📍 ${gymName(state.gym)} ▾`;
  const list = $("gym-list");
  list.innerHTML = "";
  GYMS.forEach((gym) => {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(gym.id === state.gym));
    const row = document.createElement("button");
    row.type = "button";
    row.className = "filter-option" + (gym.id === state.gym ? " selected" : "");
    const name = document.createElement("span");
    name.textContent = gym.name;
    const check = document.createElement("span");
    check.className = "filter-check";
    check.textContent = gym.id === state.gym ? "✓" : "";
    row.append(name, check);
    row.addEventListener("click", () => setGym(gym.id));
    li.appendChild(row);
    list.appendChild(li);
  });
}

// While today's workout is not finished its open draft follows the selector.
function syncOpenDraftGym() {
  const today = todayStr();
  let changed = false;
  Object.keys(drafts).forEach((key) => {
    const parsed = parseDraftKey(key);
    const dayDraft = drafts[key];
    if (!parsed || parsed.date !== today || !dayDraft || typeof dayDraft !== "object") return;
    if (finishedSession(parsed.date, parsed.dayId)) return;
    if (dayDraft.__gym !== state.gym) {
      dayDraft.__gym = state.gym;
      changed = true;
    }
  });
  if (changed) saveDrafts();
}

function setGym(gymId) {
  setGymPickerOpen(false);
  if (!isGymId(gymId) || gymId === state.gym) return;
  state.gym = gymId;
  try { localStorage.setItem(GYM_KEY, gymId); } catch { /* preference only */ }
  syncOpenDraftGym();
  renderTreino();
  renderExercises();
  renderHist();
}

function renderTreino() {
  renderGymPicker();
  selectDefaults();
  const today = todayStr();
  state.lastTreinoRenderDate = today;
  pruneDrafts(today);

  const select = $("program-select");
  select.innerHTML = "";
  state.programs.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.name;
    if (p.id === state.programId) opt.selected = true;
    select.appendChild(opt);
  });

  const chipsEl = $("day-chips");
  chipsEl.innerHTML = "";
  const days = state.programId ? daysOf(state.programId) : [];
  const progress = cycleProgress(state.programId, days, state.sessions);
  const trainedDays = progress.trained;
  days.forEach((day) => {
    const chip = document.createElement("button");
    chip.type = "button";
    const inProgress =
      !trainedDays.has(day.id) &&
      (workoutStarted(today, day.id) || dayDraftStarted(today, day.id));
    chip.className = "chip" + (day.id === state.dayId ? " on" : "") + (inProgress ? " doing" : "");
    chip.textContent = trainedDays.has(day.id) ? `✓ ${day.name}` : day.name;
    chip.addEventListener("click", () => {
      state.reorderMode = false;
      setSelectedDay(day.id);
      renderTreino();
    });
    chipsEl.appendChild(chip);
  });
  const addChip = document.createElement("button");
  addChip.type = "button";
  addChip.className = "chip";
  addChip.textContent = "＋ dia";
  addChip.disabled = !state.programId;
  addChip.addEventListener("click", () => openDaySheet(null));
  chipsEl.appendChild(addChip);

  $("btn-edit-day").hidden = !state.dayId;
  const reorderBtn = $("btn-reorder");
  const activeDay = currentDay();
  const activeEntries = activeDay
    ? effectiveDayEntries(activeDay, dayDraftFor(today, activeDay.id))
    : [];
  const canReorder = activeEntries.length >= 2;
  if (!canReorder) state.reorderMode = false;
  reorderBtn.hidden = !canReorder;
  reorderBtn.classList.toggle("on", state.reorderMode);
  reorderBtn.setAttribute("aria-pressed", String(state.reorderMode));
  renderWorkout(progress);
}

function openCardioSheet() {
  const select = $("cardio-type");
  select.innerHTML = "";
  state.cardioTypes.forEach((type) => {
    const option = document.createElement("option");
    option.value = type.id;
    option.textContent = type.name;
    select.appendChild(option);
  });
  updateCardioTypeNote();
  $("cardio-minutes").value = "";
  $("cardio-note").value = "";
  openSheet("sheet-cardio");
}

function updateCardioTypeNote() {
  const type = state.cardioTypes.find((item) => item.id === $("cardio-type").value);
  const note = $("cardio-type-note");
  note.textContent = type?.note || "";
  note.hidden = !type?.note;
}

function submitCardio(e) {
  e.preventDefault();
  const type = state.cardioTypes.find((item) => item.id === $("cardio-type").value);
  const minutes = Math.floor(Number($("cardio-minutes").value));
  if (!type || !(minutes > 0)) return;
  db.createCardio({
    date: todayStr(),
    typeId: type.id,
    typeName: type.name,
    minutes,
    note: $("cardio-note").value.trim(),
  })
    .then(() => {
      closeSheets();
      toast("Cardio registrado.");
    })
    .catch(() => toast("Erro ao registrar cardio."));
}

// The reminder duplicates the session-row button, so it is only worth showing
// once that button has scrolled out of view. finishBtnVisible starts true when
// IntersectionObserver exists (the button is on screen at the top of the tab);
// without the API it stays false and the reminder falls back to always showing.
let reminderAllowed = false;
let finishBtnVisible = typeof IntersectionObserver === "function";
let finishBtnObserver = null;

function watchFinishButton() {
  if (finishBtnObserver || typeof IntersectionObserver !== "function") return;
  finishBtnObserver = new IntersectionObserver((entries) => {
    finishBtnVisible = entries.some((entry) => entry.isIntersecting);
    updateReminderVisibility();
  });
  finishBtnObserver.observe($("btn-finish-workout"));
}

function updateReminderVisibility() {
  const reminder = $("workout-finish-reminder");
  if (reminder) reminder.hidden = !reminderAllowed || finishBtnVisible;
}

function ensureWorkoutReminder(listEl) {
  let reminder = $("workout-finish-reminder");
  if (reminder) return reminder;

  reminder = document.createElement("div");
  reminder.id = "workout-finish-reminder";
  reminder.className = "workout-reminder";

  const text = document.createElement("span");
  text.className = "workout-reminder-text";
  const finish = document.createElement("button");
  finish.type = "button";
  finish.className = "workout-reminder-finish";
  finish.textContent = "Finalizar";
  finish.addEventListener("click", toggleWorkout);
  reminder.append(text, finish);
  listEl.before(reminder);
  watchFinishButton();
  return reminder;
}

function renderWorkout(cycle = null) {
  const listEl = $("workout-list");
  const reminder = ensureWorkoutReminder(listEl);
  listEl.innerHTML = "";
  listEl.classList.toggle("reordering", state.reorderMode);
  const day = currentDay();
  const today = todayStr();
  const finishBtn = $("btn-finish-workout");
  const startedByTap = workoutStarted(today, day?.id);
  finishBtn.hidden = !day;

  $("workout-noday").hidden = !!day || state.programs.length === 0;
  if (!day) {
    reminderAllowed = false;
    updateReminderVisibility();
    $("workout-empty").hidden = true;
    $("day-progress").textContent = "";
    if (state.programs.length === 0) {
      $("workout-noday").hidden = false;
      $("workout-noday").textContent = "Crie um programa em Gerenciar.";
    }
    return;
  }

  const dayDraft = dayDraftFor(today, day.id);
  const entries = effectiveDayEntries(day, dayDraft);
  $("workout-empty").hidden = entries.length > 0;

  const resolvedEntries = entries.map((entry) => ({
    entry,
    resolved: resolveWorkoutExercise(entry, dayDraft, state.exercisesById),
  }));
  const excludedIds = new Set(
    resolvedEntries.map(({ resolved }) => resolved.exerciseId).filter(Boolean)
  );
  const progress = cycle || cycleProgress(day.programId, daysOf(day.programId), state.sessions);
  const excludedLogKeys = new Set(
    progress.completed?.date === today
      ? (progress.completed.days || []).map(({ date, dayId }) => `${date}|${dayId}`)
      : []
  );
  const suggestionContext = {
    cycleStartDate: progress.currentCycleStart,
    excludedIds,
    excludedLogKeys,
    dayEntryIds: new Set(entries.map((entry) => entry.exerciseId)), // pulley swap: a twin already in the day is not offered
  };

  const warmupIds = warmupEntryIds(entries, state.exercisesById);
  const ssInfos = supersetInfo(entries);
  let done = 0;
  resolvedEntries.forEach(({ entry, resolved }, index) => {
    if (draftAllDone(draftSetsFor(today, day.id, entry.exerciseId))) done++;
    const ss = ssInfos[index];
    if (ss?.first) {
      const head = document.createElement("div");
      head.className = "ss-head";
      head.textContent = `${ss.kind} ${ss.letter}`;
      listEl.appendChild(head);
    }
    listEl.appendChild(buildWorkoutCard(entry, day, resolved, suggestionContext, warmupIds, ss));
  });
  $("day-progress").textContent =
    entries.length > 0 ? `${done}/${entries.length} feitos hoje` : "";
  const hasLogs = state.logs.some((log) =>
    log.date === today && log.programId === day.programId && log.dayId === day.id
  );
  const isFinished = !!finishedSession(today, day.id);
  const isStarted = startedByTap || dayDraftStarted(today, day.id) || hasLogs;
  finishBtn.textContent = isFinished
    ? "Treino finalizado ✓"
    : isStarted ? "Finalizar treino" : "Iniciar treino";
  finishBtn.classList.toggle("active", isStarted && !isFinished);
  finishBtn.classList.toggle("completed", isFinished);
  const allDone = done === entries.length && entries.length > 0;
  reminderAllowed = isStarted && !isFinished;
  updateReminderVisibility();
  reminder.classList.toggle("complete", allDone);
  reminder.querySelector(".workout-reminder-text").textContent = allDone
    ? "Todos os exercícios feitos"
    : "Treino em andamento";
  makeDraggableList(listEl);
}

// Edit-mode reorder for workout cards. A placeholder stays in the flex list
// while the lifted card follows the pointer, so mouse and touch share the same
// compact implementation. renderWorkout() calls this on every render, so the
// listeners are wired to the persistent #workout-list only once; the day is
// re-resolved at drop time (a captured one would go stale across renders).
function makeDraggableList(list) {
  if (list.dataset.dragWired) return;
  list.dataset.dragWired = "1";
  let pending = null;
  let drag = null;

  const clearPending = () => {
    if (!pending) return;
    pending = null;
  };

  const lift = () => {
    if (!pending || !pending.card.isConnected) return;
    const { card, pointerId, y } = pending;
    const rect = card.getBoundingClientRect();
    const placeholder = document.createElement("div");
    placeholder.className = "workout-placeholder";
    placeholder.style.height = `${rect.height}px`;
    card.before(placeholder);
    card.classList.add("dragging");
    Object.assign(card.style, {
      position: "fixed",
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      margin: "0",
    });
    drag = { card, placeholder, pointerId, offsetY: y - rect.top };
    pending = null;
    // Pointer capture can throw if the pointer ended during setup; finish() still
    // cleans up via the drag object, so the card can never stay stuck.
    try { card.setPointerCapture?.(pointerId); } catch { /* keep dragging uncaptured */ }
  };

  const movePlaceholder = (clientY) => {
    const center = clientY - drag.offsetY + drag.card.offsetHeight / 2;
    const cards = [...list.querySelectorAll(".workout-card:not(.dragging)")];
    const before = cards.find((card) => center < card.getBoundingClientRect().top + card.offsetHeight / 2);
    if (before) list.insertBefore(drag.placeholder, before);
    else list.appendChild(drag.placeholder);
  };

  const finish = () => {
    clearPending();
    if (!drag) return;
    const { card, placeholder } = drag;
    placeholder.replaceWith(card);
    card.classList.remove("dragging");
    card.removeAttribute("style");
    card.dataset.suppressClick = "true";
    setTimeout(() => delete card.dataset.suppressClick, 400);
    drag = null;

    const day = currentDay();
    if (!day) return;
    const today = todayStr();
    const dayDraft = dayDraftFor(today, day.id);
    const currentEntries = effectiveDayEntries(day, dayDraft);
    const newOrder = [...list.querySelectorAll(".workout-card")].map((item) => item.dataset.exerciseId);
    const fromIdx = currentEntries.findIndex((entry) => entry.exerciseId === card.dataset.exerciseId);
    const toIdx = newOrder.indexOf(card.dataset.exerciseId);
    // moveEntry clears the superset links around the moved card (and keeps
    // every other entry field: technique, techNote, warmup)
    const entries = fromIdx >= 0 && toIdx >= 0 ? moveEntry(currentEntries, fromIdx, toIdx) : currentEntries;
    if (entries.some((entry, index) => entry.exerciseId !== currentEntries[index].exerciseId)) {
      if (Array.isArray(dayDraft?.__entries)) {
        setDraftEntries(today, day.id, entries);
        renderTreino();
      } else {
        db.updateDay(day.id, { name: day.name, entries }).catch(() => toast("Erro ao salvar ordem."));
      }
    }
  };

  list.addEventListener("pointerdown", (e) => {
    if (!state.reorderMode) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target.closest("button, input, select, textarea, a, .sets-editor")) return;
    const card = e.target.closest(".workout-card");
    if (!card || !list.contains(card)) return;
    clearPending();
    pending = {
      card,
      pointerId: e.pointerId,
      y: e.clientY,
    };
    lift();
  });

  list.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    drag.card.style.top = `${e.clientY - drag.offsetY}px`;
    movePlaceholder(e.clientY);
  }, { passive: false });

  // iOS needs a non-passive touch listener to stop page scrolling after lift.
  list.addEventListener("touchmove", (e) => {
    if (drag) e.preventDefault();
  }, { passive: false });
  list.addEventListener("pointerup", finish);
  list.addEventListener("pointercancel", finish);
  list.addEventListener("pointerleave", (e) => {
    if (pending && e.pointerId === pending.pointerId) clearPending();
  });
}

// Compact card, uniform height: name + target, reference line, one-line
// note. The card body toggles its sets; the gear opens the detail sheet.
// The card renders from the local draft, never from saved logs: "done"
// (peach fill) needs every set checked, the in-progress accent edge needs
// at least one; a merely opened card looks idle.
function buildWorkoutCard(entry, day, resolved, suggestionContext, warmupIds, ssInfo = null) {
  const today = todayStr();
  const ex = resolved.exercise;
  const sets = draftSetsFor(today, day.id, entry.exerciseId);
  const started = !!sets;
  // The warm-up set never counts toward the badge, the edge or "feito".
  const working = started ? workingSets(sets) : [];
  const doneCount = working.filter(draftSetDone).length;
  const isDone = started && draftAllDone(sets);
  const inProgress = started && doneCount > 0 && !isDone;
  const collapsedKey = `${day.id}|${entry.exerciseId}`;
  const isCollapsed = started && collapsedCards.has(collapsedKey);

  const card = document.createElement("div");
  card.className = "workout-card" + (isDone ? " done" : inProgress ? " in-progress" : "") + (isCollapsed ? " collapsed" : "") +
    (ssInfo ? ` ss${ssInfo.first ? " ss-first" : ""}${ssInfo.last ? " ss-last" : ""}` : "");
  card.dataset.exerciseId = entry.exerciseId;
  card.setAttribute("aria-expanded", String(!isCollapsed));

  const top = document.createElement("div");
  top.className = "wc-top";

  const main = document.createElement("div");
  main.className = "wc-main";

  const nameLine = document.createElement("div");
  nameLine.className = "wc-nameline";
  if (ssInfo) {
    const tag = document.createElement("span");
    tag.className = "ss-tag";
    tag.textContent = ssInfo.tag;
    nameLine.appendChild(tag);
  }
  const name = document.createElement("span");
  name.className = "wc-name";
  name.textContent = ex?.name || "(exercício removido)";
  nameLine.appendChild(name);
  const cardPulley = pulleyBadge(ex);
  if (cardPulley) nameLine.appendChild(cardPulley);
  if (ex?.helpFlag === true) nameLine.appendChild(helpFlagIcon());
  if (ex?.assisted === true) {
    const assistedMark = document.createElement("span");
    assistedMark.className = "wc-assisted";
    assistedMark.textContent = "⇣";
    assistedMark.setAttribute("role", "img");
    assistedMark.title = "Assistido (contrapeso)";
    assistedMark.setAttribute("aria-label", "Assistido (contrapeso)");
    card.appendChild(assistedMark);
  }
  const target = targetLabel(entry);
  if (target) {
    const t = document.createElement("span");
    t.className = "wc-target";
    t.textContent = target;
    nameLine.appendChild(t);
  }
  main.appendChild(nameLine);

  if (resolved.substituted) {
    const substitution = document.createElement("span");
    substitution.className = "wc-substitution";
    substitution.textContent = `no lugar de: ${resolved.originalExercise?.name || entry.exerciseId}`;
    main.appendChild(substitution);
  }

  // Reference line carries the status badge on its right: the name line stays
  // free so a long exercise name is not truncated by a badge.
  const ref = document.createElement("span");
  ref.className = "wc-ref";
  const refText = document.createElement("span");
  refText.className = "wc-ref-text";
  const refWeight = refWeightLabel(exerciseRefWeight(ex, state.gym));
  refText.textContent = refWeight ? `Ref: ${refWeight}` : "";
  if (!refWeight) {
    if (state.gym === DEFAULT_GYM || !ex) {
      refText.innerHTML = "&nbsp;";
    } else {
      // another gym without its own ref: dash + muted Campo Belo value
      refText.textContent = "Ref: —";
      const cbRef = refWeightLabel(exerciseRefWeight(ex, DEFAULT_GYM));
      if (cbRef) {
        const hint = document.createElement("span");
        hint.className = "wc-ref-hint";
        hint.textContent = `CB: ${cbRef}`;
        refText.append(" ", hint);
      }
    }
  }
  ref.appendChild(refText);
  // technique pill and the pulley quick swap live on this line (no extra row)
  const techText = techniqueLabel(entry.technique);
  if (techText) {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "wc-tech";
    pill.textContent = techText;
    pill.setAttribute("aria-label", `Técnica de hoje: ${techText}`);
    pill.addEventListener("click", (e) => {
      e.stopPropagation();
      if (state.reorderMode) return;
      openTechToday(entry.exerciseId);
    });
    ref.appendChild(pill);
  }
  // v8.0: quick swap to the other-pulley twin, only while NO set (warm-up
  // included) is checked: a swap discards the card's draft.
  const quickSwap = !sets?.some(draftSetDone)
    ? pulleyQuickSwap(resolved, state.exercisesById, suggestionContext.dayEntryIds)
    : null;
  if (quickSwap) {
    const swapBtn = document.createElement("button");
    swapBtn.type = "button";
    swapBtn.className = "wc-pulley-swap";
    swapBtn.textContent = quickSwap.pulley ? `⇄ Polia ${quickSwap.pulley}` : `⇄ ${quickSwap.twin.name}`;
    swapBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      applyPulleySwapToday(day, entry.exerciseId, quickSwap);
    });
    ref.appendChild(swapBtn);
  }
  if (started) {
    const status = document.createElement("span");
    status.className = "wc-status";
    status.textContent = isDone ? "✓ feito" : `${doneCount}/${working.length} séries`;
    ref.appendChild(status);
  }
  main.appendChild(ref);

  // always rendered (possibly empty) so every card has the same height
  const note = document.createElement("span");
  note.className = "wc-note";
  const cardNote = [entry.techNote, exerciseNote(ex, state.gym)]
    .filter((part) => typeof part === "string" && part.trim())
    .join(" · ");
  note.textContent = cardNote ? cardNote.replace(/\n/g, " · ") : "";
  if (!cardNote) note.innerHTML = "&nbsp;";
  main.appendChild(note);

  top.append(main);

  const caret = document.createElement("span");
  caret.className = "wc-caret";
  caret.textContent = "⌄";
  caret.setAttribute("aria-hidden", "true");
  top.appendChild(caret);

  if (ex) {
    const gear = document.createElement("button");
    gear.type = "button";
    gear.className = "wc-gear";
    gear.textContent = "⚙";
    gear.setAttribute("aria-label", `Ajustes de ${ex.name}`);
    gear.addEventListener("click", (e) => {
      e.stopPropagation();
      openDetailSheet(entry.exerciseId);
    });
    top.appendChild(gear);
  }

  card.appendChild(top);

  if (!started && !resolved.substituted && !resolved.missingSubstitute) {
    const suggestion = swapBackSuggestion({
      entryExerciseId: entry.exerciseId,
      logs: state.logs,
      cycleStartDate: suggestionContext.cycleStartDate,
      exercisesById: state.exercisesById,
      excludedIds: suggestionContext.excludedIds,
      excludedLogKeys: suggestionContext.excludedLogKeys,
    });
    if (suggestion) {
      const suggest = document.createElement("div");
      suggest.className = "wc-suggest";
      const text = document.createElement("span");
      text.textContent =
        `Sugestão: fazer ${suggestion.originalName} no lugar de ${ex?.name || entry.exerciseId} hoje`;
      const swap = document.createElement("button");
      swap.type = "button";
      swap.textContent = "Trocar";
      swap.addEventListener("click", (e) => {
        e.stopPropagation();
        setDraftSubstitution(todayStr(), day.id, entry.exerciseId, suggestion.originalId);
        renderTreino();
        toast(`Trocado por ${suggestion.originalName}`);
      });
      suggest.append(text, swap);
      card.appendChild(suggest);
    }
  }

  card.addEventListener("click", (e) => {
    if (state.reorderMode) return;
    if (card.dataset.suppressClick) return;
    if (e.target.closest(".sets-editor, .wc-gear, .wc-tech")) return;
    if (!started) {
      if (collapsedCards.delete(collapsedKey)) saveCollapsedCards();
      clearFinishedTimer();
      // Local draft only, no Firestore write. Seed from today's already-saved
      // log when there is one (finished + reopened day), else from the target.
      const savedLog = state.logsById.get(
        logDocId({ date: today, dayId: day.id, exerciseId: resolved.exerciseId })
      );
      let seed;
      if (savedLog && Array.isArray(savedLog.sets) && savedLog.sets.length > 0) {
        seed = draftFromLog(savedLog);
      } else {
        const refNum = parseRefWeight(exerciseRefWeight(ex, state.gym));
        seed = prefillSets(entry, refNum);
        // one light warm-up set first, for the day's 1 to 2 warm-up exercises
        if (warmupIds?.has(entry.exerciseId) && ex?.assisted !== true) seed.unshift(warmupSet(refNum, entryReps(entry)));
      }
      setDraftSets(today, day.id, entry.exerciseId, seed);
      renderTreino();
      return;
    }

    const collapsed = card.classList.toggle("collapsed");
    card.setAttribute("aria-expanded", String(!collapsed));
    if (collapsed) collapsedCards.add(collapsedKey);
    else collapsedCards.delete(collapsedKey);
    saveCollapsedCards();
  });

  if (started) {
    card.appendChild(buildSetsEditor(entry, day, sets, ex?.assisted === true, {
      pulley: normalizePulley(ex?.pulley),
      refNum: parseRefWeight(exerciseRefWeight(ex, state.gym)),
      ssInfo,
    }));
  }
  return card;
}

// v8.0: card quick swap between pulley twins. Reuses the "substituir hoje"
// draft mechanism: a twin becomes the day's substitute of the entry, and going
// back to the entry's own exercise clears the substitution. The card has no
// checked set here (the button is hidden otherwise), so only the idle draft of
// the card is dropped; it is re-seeded from the twin's own ref when tapped.
function applyPulleySwapToday(day, originalExerciseId, quickSwap) {
  const today = todayStr();
  discardDraftSets(today, day.id, originalExerciseId);
  setDraftSubstitution(today, day.id, originalExerciseId, quickSwap.revert ? null : quickSwap.targetId);
  collapsedCards.delete(`${day.id}|${originalExerciseId}`);
  saveCollapsedCards();
  renderTreino();
  toast(`Trocado por ${quickSwap.twin.name}`);
}

// ---------- quick-detail sheet (tap on a workout card) ----------
// Edits the things you touch mid-workout: this day's target (sets x reps),
// the reference weight and the machine-adjustment note. Name and muscles
// are edited in the Exercícios tab.

function setTitleWithPulley(titleEl, text, ex) {
  titleEl.textContent = text;
  const badge = pulleyBadge(ex);
  if (badge) titleEl.appendChild(badge);
}

function openDetailSheet(exerciseId) {
  const day = currentDay();
  const today = todayStr();
  const dayDraft = day ? dayDraftFor(today, day.id) : null;
  const entry = effectiveDayEntries(day, dayDraft).find((e) => e.exerciseId === exerciseId);
  if (!day || !entry) return;
  const resolved = resolveWorkoutExercise(entry, dayDraft, state.exercisesById);
  const ex = resolved.exercise;
  if (!ex) return;
  state.detailExerciseId = exerciseId;
  state.detailEffectiveExerciseId = resolved.exerciseId;
  setTitleWithPulley($("sheet-detail-title"), ex.name, ex);
  $("detail-muscles").textContent = muscleSummary(ex);
  $("det-sets").value = clampTargetSets(entry.targetSets || 3);
  $("det-reps").value = entryReps(entry);
  $("det-refweight").value = refWeightFieldValue(ex);
  $("det-note").value = exerciseNote(ex, state.gym);
  applyGymFieldLabels("det", ex);
  $("det-pulley").value = normalizePulley(ex.pulley) || "";
  $("det-helpflag").checked = ex.helpFlag === true;
  $("det-assisted").checked = ex.assisted === true;
  syncAssistedMinus("det-assisted", "det-refweight-minus");
  $("detail-history-sub").textContent = historySummary(resolved.exerciseId);
  $("detail-tech-sub").textContent = techTodaySummary(entry);
  renderDetailSubstitute(entry, resolved);
  openSheet("sheet-detail");
}

function renderDetailSubstitute(entry, resolved) {
  const select = $("detail-substitute-select");
  const undo = $("btn-detail-substitute-undo");
  const hint = $("detail-substitute-hint");
  select.innerHTML = "";

  if (resolved.requestedSubstituteId) {
    select.hidden = true;
    undo.hidden = false;
    hint.hidden = false;
    hint.textContent = resolved.missingSubstitute
      ? "O substituto foi removido. Volte ao original para continuar."
      : `${resolved.exercise.name} no lugar de ${resolved.originalExercise?.name || entry.exerciseId}.`;
    return;
  }

  undo.hidden = true;
  const twinId = resolved.originalExercise?.pulleyTwinId || null;
  const similar = [...new Set([...(resolved.originalExercise?.similarIds || []), ...(twinId ? [twinId] : [])])]
    .map((id) => state.exercisesById.get(id))
    .filter((exercise) => exercise && exercise.id !== entry.exerciseId);
  if (similar.length === 0) {
    select.hidden = true;
    hint.hidden = false;
    hint.textContent = "Cadastre similares na aba Exercícios.";
    return;
  }

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Escolha um exercício…";
  select.appendChild(placeholder);
  // the other-pulley twin goes first
  const sortedSimilar = sortExercises(similar);
  sortedSimilar.sort((a, b) => (b.id === twinId) - (a.id === twinId));
  sortedSimilar.forEach((exercise) => {
    const option = document.createElement("option");
    option.value = exercise.id;
    option.textContent = exercise.name;
    select.appendChild(option);
  });
  select.value = "";
  select.hidden = false;
  hint.hidden = true;
}

function chooseSubstituteToday(substituteExerciseId) {
  const day = currentDay();
  const originalExerciseId = state.detailExerciseId;
  if (!day || !originalExerciseId || !substituteExerciseId) return;
  const select = $("detail-substitute-select");
  if (effectiveDayEntries(day, dayDraftFor(todayStr(), day.id))
    .some((entry) => entry.exerciseId === substituteExerciseId)) {
    select.value = "";
    toast("Esse exercício já faz parte do dia.");
    return;
  }

  const today = todayStr();
  const sets = draftSetsFor(today, day.id, originalExerciseId);
  if (sets?.some(draftSetDone) && !confirm("Descartar as séries do exercício original?")) {
    select.value = "";
    return;
  }

  discardDraftSets(today, day.id, originalExerciseId);
  setDraftSubstitution(today, day.id, originalExerciseId, substituteExerciseId);
  collapsedCards.delete(`${day.id}|${originalExerciseId}`);
  saveCollapsedCards();
  renderTreino();
  openDetailSheet(originalExerciseId);
  toast("Substituição aplicada hoje.");
}

function restoreOriginalToday() {
  const day = currentDay();
  const originalExerciseId = state.detailExerciseId;
  if (!day || !originalExerciseId) return;
  const today = todayStr();
  const sets = draftSetsFor(today, day.id, originalExerciseId);
  if (sets?.some(draftSetDone) && !confirm("Descartar as séries do exercício substituto?")) return;

  discardDraftSets(today, day.id, originalExerciseId);
  setDraftSubstitution(today, day.id, originalExerciseId, null);
  collapsedCards.delete(`${day.id}|${originalExerciseId}`);
  saveCollapsedCards();
  renderTreino();
  openDetailSheet(originalExerciseId);
  toast("Exercício original restaurado.");
}

function submitDetailForm(e) {
  e.preventDefault();
  const day = currentDay();
  const today = todayStr();
  const dayDraft = day ? dayDraftFor(today, day.id) : null;
  const entry = effectiveDayEntries(day, dayDraft)
    .find((item) => item.exerciseId === state.detailExerciseId);
  if (!day || !entry) return;
  const resolved = resolveWorkoutExercise(entry, dayDraft, state.exercisesById);
  const ex = resolved.exercise;
  if (!ex) return;

  const targetSets = clampTargetSets($("det-sets").value);
  const reps = Math.max(1, Math.floor(Number($("det-reps").value)) || 10);
  const keepWarmup = (en) => (typeof en.warmup === "boolean" ? { warmup: en.warmup } : {});
  const entries = (day.entries || []).map((en) =>
    en.exerciseId === entry.exerciseId
      ? { exerciseId: entry.exerciseId, targetSets, reps, ...keepWarmup(en), ...entryTechFields(en) }
      : en
  );
  db.updateDay(day.id, { name: day.name, entries }).catch(() => toast("Erro ao salvar."));
  if (Array.isArray(dayDraft?.__entries) &&
      dayDraft.__entries.some((en) => en.exerciseId === entry.exerciseId)) {
    const draftEntries = dayDraft.__entries.map((en) =>
      en.exerciseId === entry.exerciseId
        ? { exerciseId: entry.exerciseId, targetSets, reps, ...keepWarmup(en), ...entryTechFields(en) }
        : en
    );
    setDraftEntries(today, day.id, draftEntries);
  }

  db.updateExercise(ex.id, {
    name: ex.name,
    primaryMuscleId: ex.primaryMuscleId,
    secondaryMuscleIds: ex.secondaryMuscleIds || [],
    similarIds: ex.similarIds || [],
    ...buildGymRefData(
      ex,
      numericRefWeight("det-refweight", $("det-assisted").checked),
      $("det-note").value.trim(),
      $("det-assisted").checked
    ),
    helpFlag: $("det-helpflag").checked,
    assisted: $("det-assisted").checked,
    pulley: $("det-pulley").value || null,
  }).catch(() => toast("Erro ao salvar."));
  offerAssistedConversion(ex, $("det-assisted").checked);

  closeSheets();
}

// ---------- full log of one exercise ----------
// Opened from the quick-detail sheet (Treino) or the edit sheet (Exercícios).
// It stacks ON TOP of the sheet that opened it (higher z-index), so closing
// it returns to that sheet with whatever was typed there still in place.
// Every session ever logged, newest first, one line per set: this is the
// screen for reading progression set by set.

function exerciseLogName(exerciseId) {
  const ex = state.exercisesById.get(exerciseId);
  if (ex) return ex.name;
  // deleted exercise: the log snapshots still carry the name
  return state.logs.find((log) => log.exerciseId === exerciseId)?.exerciseName || "Exercício";
}

function historySummary(exerciseId) {
  const n = state.logs.filter((log) => log.exerciseId === exerciseId).length;
  if (n === 0) return "Nenhum registro ainda";
  return n === 1 ? "1 sessão registrada" : `${n} sessões registradas`;
}

// Small muted "· Moema" after a session title; nothing for Campo Belo.
function appendGymTag(el, gymId) {
  if (!gymId || gymId === DEFAULT_GYM) return;
  const tag = document.createElement("span");
  tag.className = "gym-tag";
  tag.textContent = ` · ${gymName(gymId)}`;
  el.appendChild(tag);
}

// ---------- technique of today (v8.1): edit one entry's technique from the card ----------
// Works on a copy of today's effective entries; "Salvar para hoje" writes the
// override (`__entries`) to the local draft only. Nothing permanent, no Firestore.

function techTodaySummary(entry) {
  const text = [
    techniqueLabel(entry.technique),
    entry.supersetWithNext === true ? "bi/tri-set" : "",
    entry.techNote || "",
  ].filter(Boolean).join(" · ");
  return text || "nenhuma";
}

// No entry point from the bi/tri-set header (accepted): the gear sheet covers
// exercises without a technique pill.
function openTechToday(exerciseId) {
  const day = currentDay();
  if (!day) return;
  const entries = effectiveDayEntries(day, dayDraftFor(todayStr(), day.id)).map((entry) => ({ ...entry }));
  const idx = entries.findIndex((entry) => entry.exerciseId === exerciseId);
  if (idx < 0) return;
  state.techToday = { dayId: day.id, exerciseId, entries };
  const resolved = resolveWorkoutExercise(entries[idx], dayDraftFor(todayStr(), day.id), state.exercisesById);
  let label = resolved.exercise?.name || exerciseId;
  if (resolved.substituted) label += ` (no lugar de ${resolved.originalExercise?.name || exerciseId})`;
  $("sheet-tech-today-title").textContent = `Técnica de hoje · ${label}`;
  renderTechToday();
  openSheet("sheet-tech-today");
}

function renderTechToday() {
  const ctx = state.techToday;
  if (!ctx) return;
  const idx = ctx.entries.findIndex((entry) => entry.exerciseId === ctx.exerciseId);
  const body = $("tech-today-body");
  body.innerHTML = "";
  if (idx >= 0) body.appendChild(buildEntryTechRow(ctx.entries[idx], idx, ctx.entries, renderTechToday));
}

function closeTechToday() {
  state.techToday = null;
  $("sheet-tech-today").hidden = true;
  // opened from the pill there is no sheet underneath: drop the backdrop too
  if (!anySheetOpen()) closeSheets();
}

function applyTechToday(clear) {
  const ctx = state.techToday;
  const day = currentDay();
  if (!ctx || !day || day.id !== ctx.dayId) return closeTechToday();
  const entries = ctx.entries.map((entry) => ({ ...entry }));
  const idx = entries.findIndex((entry) => entry.exerciseId === ctx.exerciseId);
  if (idx < 0) return closeTechToday();
  if (clear) {
    delete entries[idx].technique;
    delete entries[idx].supersetWithNext;
    delete entries[idx].techNote;
    // the previous entry no longer links into a technique-less exercise
    if (idx > 0) delete entries[idx - 1].supersetWithNext;
  }
  const clean = sanitizeSupersets(entries);
  const links = (list) => list.filter((entry) => entry.supersetWithNext === true).length;
  const sig = (entry) => JSON.stringify(entryTechFields(entry));
  const current = effectiveDayEntries(day, dayDraftFor(todayStr(), day.id));
  // nothing changed: write nothing (no __entries, no draft)
  if (!clear && clean.map(sig).join("|") === current.map(sig).join("|")) return closeTechToday();
  const groupBroken = links(clean) < links(current);
  // the copies keep every field (warmup, targets, technique): only this entry changed
  setDraftEntries(todayStr(), day.id, clean);
  closeTechToday();
  if (!$("sheet-detail").hidden) {
    const saved = clean.find((entry) => entry.exerciseId === ctx.exerciseId);
    if (saved) $("detail-tech-sub").textContent = techTodaySummary(saved);
  }
  renderTreino();
  toast(clear ? `Técnica removida só para hoje${groupBroken ? " · grupo desfeito" : ""}` : "Técnica salva para hoje");
}

function openExerciseLog(exerciseId) {
  if (!exerciseId) return;
  state.exlogExerciseId = exerciseId;
  renderExerciseLog();
  openSheet("sheet-exlog");
  $("sheet-exlog").scrollTop = 0;
}

function closeExerciseLog() {
  state.exlogExerciseId = null;
  $("sheet-exlog").hidden = true;
}

function renderExerciseLog() {
  const exerciseId = state.exlogExerciseId;
  if (!exerciseId) return;

  const sessions = exerciseHistory(state.logs, exerciseId);
  $("sheet-exlog-title").textContent = exerciseLogName(exerciseId);
  $("exlog-sub").textContent =
    sessions.length === 0
      ? ""
      : `${historySummary(exerciseId)} · de ${fmtDate(sessions[sessions.length - 1].date)} a ${fmtDate(sessions[0].date)}`;

  const listEl = $("exlog-list");
  listEl.innerHTML = "";
  sessions.forEach((session) => {
    const group = document.createElement("section");
    group.className = "group";

    const head = document.createElement("div");
    head.className = "group-head session-head";
    const line1 = document.createElement("span");
    line1.textContent = [fmtDateFull(session.date), session.dayName].filter(Boolean).join(" · ");
    appendGymTag(line1, session.gym);
    head.appendChild(line1);
    if (session.programName) {
      const line2 = document.createElement("span");
      line2.className = "session-prog";
      line2.textContent = session.programName;
      head.appendChild(line2);
    }

    const ul = document.createElement("ul");
    ul.className = "group-items" + (session.sets.some((set) => set.warmup) ? " has-warmup" : "");
    if (session.sets.length === 0) {
      const li = document.createElement("li");
      li.className = "exlog-set";
      li.textContent = "Sem séries registradas";
      ul.appendChild(li);
    }
    // warm-up first and unnumbered; working sets are numbered from 1
    const orderedSets = [
      ...session.sets.filter((set) => set.warmup),
      ...session.sets.filter((set) => !set.warmup),
    ];
    let workingNumber = 0;
    orderedSets.forEach((set) => {
      const li = document.createElement("li");
      li.className = "exlog-set" + (set.done ? "" : " pending");

      const n = document.createElement("span");
      n.className = "exlog-set-n";
      n.textContent = set.warmup ? "Aquecimento" : `Série ${++workingNumber}`;

      const val = document.createElement("span");
      val.className = "exlog-set-val";
      const reps = document.createElement("span");
      reps.className = "exlog-set-reps";
      reps.textContent = set.weight ? `${set.reps}×` : `${set.reps} reps`;
      val.appendChild(reps);
      if (set.weight) {
        const weight = document.createElement("span");
        weight.className = "exlog-set-weight";
        weight.textContent = set.weight;
        val.appendChild(weight);
      }
      if (set.extra) {
        const extra = document.createElement("span");
        extra.className = "exlog-set-extra";
        extra.textContent = set.extra;
        val.appendChild(extra);
      }
      if (!set.done) {
        const flag = document.createElement("span");
        flag.className = "exlog-set-pending";
        flag.textContent = "pendente";
        val.appendChild(flag);
      }

      li.append(n, val);
      ul.appendChild(li);
    });

    group.append(head, ul);
    listEl.appendChild(group);
  });

  $("exlog-empty").hidden = sessions.length > 0;
}

// ---------- finish workout (summary of today's session) ----------

// The summary previews exactly what "Concluir treino" will record: the
// checked sets of each started exercise. An exercise with no checked set is
// not listed and will not be written to the history.
function openFinishSheet() {
  const day = currentDay();
  if (!day) return;
  const today = todayStr();
  const dayDraft = dayDraftFor(today, day.id);
  const entries = effectiveDayEntries(day, dayDraft);
  const items = entries
    .map((en) => {
      const sets = draftSetsFor(today, day.id, en.exerciseId);
      const recorded = recordedSets(sets);
      if (recorded.length === 0) return null;
      const resolved = resolveWorkoutExercise(en, dayDraft, state.exercisesById);
      return {
        name: resolved.missingSubstitute
          ? `${resolved.originalExercise?.name || en.exerciseId} (substituto removido)`
          : resolved.exercise?.name || en.exerciseId,
        recorded,
        complete: !resolved.missingSubstitute && draftAllDone(sets),
      };
    })
    .filter(Boolean);
  const done = items.filter((item) => item.complete).length;
  const session = finishedSession(today, day.id);

  $("finish-sub").textContent =
    `${fmtDateFull(today)} · ${day.name} · ${done} de ${entries.length} exercícios`;

  const ul = $("finish-list");
  ul.innerHTML = "";
  items.forEach((item) => {
    const li = document.createElement("li");
    li.className = "row-line";
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = item.name;
    const sub = document.createElement("span");
    sub.className = "row-sub";
    sub.textContent = setsLabel(item.recorded) || "feito";
    if (!item.complete) {
      const flag = document.createElement("span");
      flag.className = "exlog-set-pending";
      flag.textContent = "incompleto";
      sub.appendChild(flag);
    }
    li.append(name, sub);
    ul.appendChild(li);
  });

  const confirmBtn = $("btn-finish-confirm");
  confirmBtn.hidden = !!session;
  confirmBtn.disabled = done === 0;
  $("finish-min-hint").hidden = done > 0 || !!session;
  $("btn-finish-reopen").hidden = !session;

  openSheet("sheet-finish");
}

function toggleWorkout() {
  const day = currentDay();
  if (!day) return;
  const today = todayStr();
  const hasLogs = state.logs.some((log) =>
    log.date === today && log.programId === day.programId && log.dayId === day.id
  );
  const started = dayDraftStarted(today, day.id) || hasLogs || workoutStarted(today, day.id);
  if (!finishedSession(today, day.id) && !started) {
    localStorage.setItem("gym:workoutStart", `${today}|${day.id}`);
    renderWorkout();
    return;
  }
  openFinishSheet();
}

function buildFinishPlans(target) {
  const { day, date } = target;
  const dayDraft = dayDraftFor(date, day.id);
  return (target.entries || effectiveDayEntries(day, dayDraft)).map((entry) => ({
    entry,
    resolved: resolveWorkoutExercise(entry, dayDraft, state.exercisesById),
    recorded: recordedSets(draftSetsFor(date, day.id, entry.exerciseId)),
  }));
}

// The target of a weight check that is waiting for "Confirmar mesmo assim".
let pendingFinishTarget = null;

function reviewAndFinishWorkout(target) {
  // (the sheet button passes a click event: only a real target object counts)
  if (!target || !target.day) target = currentFinishTarget();
  if (!target) return;
  const today = target.date;
  const gym = target.gym || DEFAULT_GYM;
  const gymLogs = logsForGym(state.logs, gym);
  const suspicious = [];

  buildFinishPlans(target).forEach(({ resolved, recorded }) => {
    if (recorded.length === 0 || resolved.missingSubstitute) return;
    const ex = resolved.exercise;
    const reference = referenceWeightFor(gymLogs, resolved.exerciseId, today, exerciseRefWeight(ex, gym));
    flagSuspiciousSets(workingSets(recorded), reference).forEach(({ index, weight }) => {
      suspicious.push({
        name: ex?.name || resolved.exerciseId,
        series: index + 1,
        weight,
        reference,
      });
    });
  });

  if (suspicious.length === 0) {
    confirmFinishWorkout(target);
    return;
  }
  pendingFinishTarget = target;

  const list = $("finish-check-list");
  list.innerHTML = "";
  suspicious.forEach((item) => {
    const li = document.createElement("li");
    li.className = "row-line";
    li.textContent =
      `${item.name} · Série ${item.series} · ${fmtWeightNum(item.weight)}kg ` +
      `(ref: ${fmtWeightNum(item.reference)}kg)`;
    list.appendChild(li);
  });
  openSheet("sheet-finish-check");
}

function confirmFinishWorkout(target) {
  if (!target || !target.day) target = currentFinishTarget();
  if (!target) return;
  const { day, program, recovery: isRecovery } = target;
  const today = target.date;
  const gym = target.gym || DEFAULT_GYM;
  const plans = buildFinishPlans(target);
  const protectedExerciseIds = new Set(
    plans
      .filter(({ resolved }) => !resolved.missingSubstitute)
      .map(({ resolved }) => resolved.exerciseId)
      .filter(Boolean)
  );
  const substitutionRelatedIds = new Set();
  plans.forEach(({ resolved }) => {
    if (resolved.originalExerciseId) substitutionRelatedIds.add(resolved.originalExerciseId);
    if (resolved.requestedSubstituteId) substitutionRelatedIds.add(resolved.requestedSubstituteId);
    (resolved.originalExercise?.similarIds || []).forEach((id) => substitutionRelatedIds.add(id));
  });

  // Re-finishing after a substitution/undo removes stale logs for the known
  // alternatives while preserving every exercise that is effective today.
  state.logs
    .filter((log) =>
      log.date === today &&
      log.dayId === day.id &&
      substitutionRelatedIds.has(log.exerciseId) &&
      !protectedExerciseIds.has(log.exerciseId)
    )
    .forEach((log) => db.deleteLog(log.id).catch(() => toast("Erro ao atualizar exercícios do treino.")));

  // This is the only moment a workout reaches the history: one log per
  // exercise with at least one checked set, holding the checked sets only.
  // Deterministic ids make re-finishing after a reopen an overwrite, not a
  // duplicate. Fire-and-forget like every other write: the local cache
  // applies them immediately and syncs later, so finishing works offline.
  let missingSubstitutes = 0;
  plans.forEach(({ entry, resolved, recorded }) => {
    if (recorded.length === 0) return;
    if (resolved.missingSubstitute) {
      missingSubstitutes++;
      return;
    }
    const ex = resolved.exercise;
    db.saveLog({
      date: today,
      programId: program?.id || day.programId,
      dayId: day.id,
      exerciseId: resolved.exerciseId,
      substitutedForId: resolved.substituted ? resolved.originalExerciseId : null,
      exerciseName: ex?.name || resolved.exerciseId,
      dayName: day.name,
      programName: program?.name || "",
      gym,
      sets: recorded,
    }).catch(() => toast("Erro ao salvar exercícios do treino."));
  });

  // The reference weight is never raised silently: when at least 2 checked
  // working sets of an exercise beat its reference, the progression sheet
  // asks first (see openProgressionSheet).
  const proposals = refProposals(
    plans
      .filter(({ resolved, recorded }) =>
        recorded.length > 0 && !resolved.missingSubstitute && resolved.exercise)
      .map(({ resolved, recorded }) => ({
        exerciseId: resolved.exerciseId,
        name: resolved.exercise.name || resolved.exerciseId,
        refWeight: exerciseRefWeight(resolved.exercise, gym),
        assisted: resolved.exercise.assisted === true,
        sets: recorded,
      }))
  ).map((proposal) => ({ ...proposal, gym }));
  const pendingSessionId = sessionId(today, day.id);
  pendingFinishToastId = pendingSessionId;
  pendingFinishSkippedCount = missingSubstitutes;
  pendingFinishRecoveryDate = isRecovery ? today : null;
  db.finishSession({
    date: today,
    programId: program?.id || day.programId,
    dayId: day.id,
    dayName: day.name,
    programName: program?.name || "",
    gym,
  }).catch(() => {
    if (pendingFinishToastId === pendingSessionId) {
      pendingFinishToastId = null;
      pendingFinishSkippedCount = 0;
    }
    toast("Erro ao finalizar treino.");
  });
  if (localStorage.getItem("gym:workoutStart") === `${today}|${day.id}`) {
    localStorage.removeItem("gym:workoutStart");
  }
  if (isRecovery) {
    // A recovered workout is not today's: the draft is consumed, and the
    // running rest timer (today's) is left alone.
    delete drafts[target.key];
    saveDrafts();
    recovery = null;
  } else {
    cancelTimer();
  }
  pendingFinishTarget = null;
  // The recovery prompt must not pop up between the sheets of this flow.
  recoveryHold = true;
  closeSheets();
  recoveryHold = false;
  // Post-finish order: the summary sheet closes, the progression question
  // opens on top (right now, synchronously) and the "Semana concluída" cycle
  // sheet, which arrives later with the sessions snapshot, waits for it.
  if (proposals.length > 0) openProgressionSheet(proposals);
  else maybePromptRecovery();
}

function progressionLabel(row) {
  const where = row.gym && row.gym !== DEFAULT_GYM ? ` (${gymName(row.gym)})` : "";
  return row.from === null
    ? `${row.name}${where} · sem ref → ${fmtWeightNum(row.to)}kg`
    : `${row.name}${where} · ${fmtWeightNum(row.from)} → ${fmtWeightNum(row.to)}kg (+${row.delta}kg)`;
}

function openProgressionSheet(proposals) {
  state.progressionRows = proposals.map((proposal) => ({ ...proposal, on: true }));
  const list = $("progression-list");
  list.innerHTML = "";
  state.progressionRows.forEach((row) => {
    const li = document.createElement("li");
    li.className = "row-line progression-row";
    const label = document.createElement("label");
    label.className = "progression-label";
    const text = document.createElement("span");
    text.className = "progression-text";
    text.textContent = progressionLabel(row);
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "switch";
    toggle.checked = true;
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", `Atualizar referência de ${row.name}`);
    toggle.addEventListener("change", () => {
      row.on = toggle.checked;
    });
    label.append(text, toggle);
    li.appendChild(label);
    list.appendChild(li);
  });
  openSheet("sheet-progression");
}

// "Atualizar ref": writes refWeight for the toggled rows through the normal
// exercise update path. "Manter" and the backdrop just close (closeSheets).
function applyProgression() {
  const rows = state.progressionRows.filter((row) => row.on);
  let updated = 0;
  rows.forEach((row) => {
    const ex = state.exercisesById.get(row.exerciseId);
    if (!ex) return;
    updated++;
    const base = {
      name: ex.name,
      primaryMuscleId: ex.primaryMuscleId,
      secondaryMuscleIds: ex.secondaryMuscleIds || [],
      similarIds: ex.similarIds || [],
    };
    // Campo Belo keeps refWeight; any other gym writes only its own key.
    const gym = row.gym || DEFAULT_GYM;
    const fields = gym === DEFAULT_GYM
      ? { ...base, refWeight: String(row.to), note: ex.note || "" }
      : { ...base, gymRefWeights: { [gym]: String(row.to) } };
    db.updateExercise(ex.id, fields).catch(() => toast("Erro ao atualizar peso de referência."));
  });
  closeSheets();
  if (updated > 0) toast("Referência atualizada.");
}

function unfinishWorkout() {
  const day = currentDay();
  if (!day) return;
  db.unfinishSession(sessionId(todayStr(), day.id))
    .catch(() => toast("Erro ao reabrir treino."));
  closeSheets();
}

// The sets editor lives inside a started card and mutates the local draft in
// place; nothing is written to Firestore until "Finalizar treino".
function buildSetsEditor(entry, day, sets, assisted = false, extra = {}) {
  const wrap = document.createElement("div");
  wrap.className = "sets-editor";
  const collapsedKey = `${day.id}|${entry.exerciseId}`;
  const ssInfo = extra.ssInfo || null;
  const dropCtx = { assisted, pulley: extra.pulley || null, refNum: extra.refNum ?? null };

  // technique (drop set / rest-pause): carrying sets get their sub-rows
  if (syncTechniqueSets(entry.technique, sets, dropCtx)) saveDrafts();

  const syncCollapsedState = () => {
    if (draftAllDone(sets)) collapsedCards.add(collapsedKey);
    else collapsedCards.delete(collapsedKey);
    saveCollapsedCards();
  };

  const save = () => {
    saveDrafts();
    renderTreino();
  };

  // The warm-up set is the first row, labelled "Aq"; working sets are numbered
  // from 1 and are the only ones MAX_SETS and the remove lock count.
  const workingTotal = workingSets(sets).length;
  let workingNumber = 0;
  sets.forEach((set, idx) => {
    const isWarm = isWarmupSet(set);
    if (!isWarm) workingNumber++;
    const setName = isWarm ? "aquecimento" : `série ${workingNumber}`;

    const row = document.createElement("div");
    row.className = "set-row" + (isWarm ? " warmup" : "");

    const n = document.createElement("span");
    n.className = "set-n";
    n.textContent = isWarm ? "Aq" : `Série ${workingNumber}`;

    const done = document.createElement("button");
    done.type = "button";
    done.className = "set-check" + (set.done ? " on" : "");
    done.textContent = "✓";
    done.setAttribute("aria-label", set.done ? `Desmarcar ${setName}` : `Concluir ${setName}`);
    done.addEventListener("click", () => {
      sets[idx].done = !sets[idx].done;
      if (sets[idx].done) {
        // superset: rest only after the LAST exercise of the group
        if (ssInfo && !ssInfo.last) clearFinishedTimer();
        else startTimer(isWarm ? WARMUP_REST_SECS : DEFAULT_REST_SECS);
      }
      syncCollapsedState();
      save();
    });

    const repsLab = document.createElement("label");
    repsLab.className = "set-reps";
    const reps = document.createElement("input");
    reps.type = "number";
    reps.min = "0";
    reps.step = "1";
    reps.inputMode = "numeric";
    reps.placeholder = "reps";
    reps.value = set.reps ?? "";
    reps.addEventListener("change", () => {
      const v = Math.floor(Number(reps.value));
      sets[idx].reps = reps.value === "" || !Number.isFinite(v) ? null : Math.max(0, v);
      save();
    });
    repsLab.append(reps, document.createTextNode("reps"));

    const wLab = document.createElement("label");
    wLab.className = "set-weight";
    const weight = document.createElement("input");
    weight.type = "text";
    weight.inputMode = "decimal";
    weight.autocomplete = "off";
    weight.placeholder = "kg";
    weight.value = set.weight == null || set.weight === "" ? "" : assisted ? Math.abs(set.weight) : set.weight;
    weight.addEventListener("input", () => {
      const normalized = normalizeDecimalInput(weight.value);
      if (normalized !== weight.value) weight.value = normalized;
    });
    weight.addEventListener("change", () => {
      const value = parseDecimal(weight.value);
      // assisted: the field is a magnitude, stored negative (0 stays 0)
      sets[idx].weight = value === null ? null : assisted ? (value > 0 ? -value : 0) : Math.max(0, value);
      refreshAutoDrops(sets[idx], dropCtx);
      save();
    });
    if (assisted) {
      const minus = document.createElement("span");
      minus.className = "set-minus";
      minus.textContent = "\u2212";
      wLab.append(minus);
    }
    wLab.append(weight, document.createTextNode("kg"));

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "set-remove";
    rm.textContent = "✕";
    rm.setAttribute("aria-label", `Remover ${setName}`);
    rm.disabled = !isWarm && workingTotal <= 1;
    rm.addEventListener("click", () => {
      sets.splice(idx, 1);
      syncCollapsedState();
      save();
    });

    row.append(done, n, repsLab, wLab, rm);
    wrap.appendChild(row);

    if (!isWarm && set.technique && Array.isArray(set.drops)) {
      set.drops.forEach((drop, di) => {
        wrap.appendChild(buildDropRow(set, drop, di, assisted, dropCtx, save));
      });
    }
  });

  const add = document.createElement("button");
  add.type = "button";
  add.className = "btn-add-set";
  add.textContent = "＋ série";
  add.disabled = workingTotal >= MAX_SETS;
  add.addEventListener("click", () => {
    const working = workingSets(sets);
    if (working.length >= MAX_SETS) return;
    const prev = working[working.length - 1];
    sets.push({ reps: prev?.reps ?? entryReps(entry), weight: prev?.weight ?? null, done: false });
    syncCollapsedState();
    save();
  });
  wrap.appendChild(add);

  return wrap;
}

// One sub-row of a technique set: a drop (reps + weight) or a rest-pause
// mini-set (reps only, same weight). No check of its own: the parent set's
// check covers it.
function buildDropRow(set, drop, di, assisted, dropCtx, save) {
  const isDrop = set.technique === "dropset";
  const row = document.createElement("div");
  row.className = "set-row sub-row";

  const spacer = document.createElement("span");
  spacer.className = "set-sub-spacer";

  const n = document.createElement("span");
  n.className = "set-n";
  n.textContent = isDrop ? `↓ ${di + 1}` : `rp ${di + 1}`;

  const repsLab = document.createElement("label");
  repsLab.className = "set-reps";
  const reps = document.createElement("input");
  reps.type = "number";
  reps.min = "0";
  reps.step = "1";
  reps.inputMode = "numeric";
  reps.placeholder = "reps";
  reps.value = drop.reps ?? "";
  reps.setAttribute("aria-label", isDrop ? `Reps da redução ${di + 1}` : `Reps do mini-set ${di + 1}`);
  reps.addEventListener("change", () => {
    const v = Math.floor(Number(reps.value));
    drop.reps = reps.value === "" || !Number.isFinite(v) ? null : Math.max(0, v);
    save();
  });
  repsLab.append(reps, document.createTextNode("reps"));
  row.append(spacer, n, repsLab);

  if (isDrop) {
    const wLab = document.createElement("label");
    wLab.className = "set-weight";
    const weight = document.createElement("input");
    weight.type = "text";
    weight.inputMode = "decimal";
    weight.autocomplete = "off";
    weight.placeholder = "kg";
    weight.value = drop.weight == null || drop.weight === "" ? "" : assisted ? Math.abs(drop.weight) : drop.weight;
    weight.setAttribute("aria-label", `Peso da redução ${di + 1}`);
    weight.addEventListener("input", () => {
      const normalized = normalizeDecimalInput(weight.value);
      if (normalized !== weight.value) weight.value = normalized;
    });
    weight.addEventListener("change", () => {
      const value = parseDecimal(weight.value);
      drop.weight = value === null ? null : assisted ? (value > 0 ? -value : 0) : Math.max(0, value);
      delete drop.auto; // typed by hand: stops following the set weight
      refreshAutoDrops(set, dropCtx);
      save();
    });
    if (assisted) {
      const minus = document.createElement("span");
      minus.className = "set-minus";
      minus.textContent = "\u2212";
      wLab.append(minus);
    }
    wLab.append(weight, document.createTextNode("kg"));
    row.appendChild(wLab);
  } else {
    const same = document.createElement("span");
    same.className = "set-sub-note";
    same.textContent = set.weight == null ? "mesmo peso" : `@ ${fmtWeightNum(set.weight)}kg`;
    row.appendChild(same);
  }

  const tail = document.createElement("span");
  tail.className = "set-sub-tail";
  row.appendChild(tail);
  return row;
}

// ---------- day sheet (new / edit) ----------

function openDaySheet(dayId, { scope = "permanent" } = {}) {
  state.editingDayId = dayId || null;
  const day = dayId ? state.days.find((d) => d.id === dayId) : null;
  state.dayEditScope = scope === "today" && day ? "today" : "permanent";
  const todayOnly = state.dayEditScope === "today";
  $("sheet-day-title").textContent = todayOnly
    ? "Editar exercícios de hoje"
    : day ? "Editar dia" : "Novo dia";
  $("day-scope-hint").hidden = !todayOnly;
  $("day-name-field").hidden = todayOnly;
  $("day-name").value = day ? day.name : "";
  state.draftEntries = (
    todayOnly
      ? effectiveDayEntries(day, dayDraftFor(todayStr(), day.id))
      : day?.entries || []
  ).map((entry) => ({ ...entry }));
  techOpenIds = new Set();
  if (!todayOnly) {
    // show the resolved state (explicit field or default rule) in the toggles
    const resolvedWarmups = warmupEntryIds(state.draftEntries, state.exercisesById);
    state.draftEntries.forEach((entry) => {
      entry.warmup = resolvedWarmups.has(entry.exerciseId);
    });
  }
  $("day-ex-search").value = "";
  $("day-ex-results").hidden = true;
  $("btn-day-delete").hidden = todayOnly || !day;
  renderDayEntries();
  openSheet("sheet-day");
}

// Day editor: exercise ids whose "Técnica" row is expanded (editor-local).
let techOpenIds = new Set();

// The "Técnica" controls of one entry (expandable row under it): technique
// select, count, "em", Bi/Tri-set toggle and the free note. Edits the draft
// entry in place; selects re-render the list, the note input does not.
function buildEntryTechRow(entry, idx, entries = state.draftEntries, rerender = renderDayEntries) {
  const box = document.createElement("div");
  box.className = "entry-tech-row";
  const technique = normalizeTechnique(entry.technique);

  const mkSelect = (options, value, label, onChange) => {
    const select = document.createElement("select");
    select.setAttribute("aria-label", label);
    options.forEach(([val, text]) => {
      const option = document.createElement("option");
      option.value = val;
      option.textContent = text;
      select.appendChild(option);
    });
    select.value = value;
    select.addEventListener("change", () => onChange(select.value));
    return select;
  };

  const line = document.createElement("div");
  line.className = "entry-tech-line";
  line.appendChild(mkSelect(
    [["", "Nenhuma"], ["dropset", "Drop set"], ["restpause", "Rest-pause"]],
    technique?.type || "",
    "Técnica",
    (value) => {
      if (!value) delete entry.technique;
      else entry.technique = { type: value, count: technique?.count || 2, on: technique?.on || "last" };
      rerender();
    }
  ));
  if (technique) {
    line.appendChild(mkSelect(
      [["1", "×1"], ["2", "×2"], ["3", "×3"]],
      String(technique.count),
      technique.type === "dropset" ? "Número de reduções" : "Número de mini-sets",
      (value) => {
        entry.technique = { ...technique, count: Number(value) };
        rerender();
      }
    ));
    line.appendChild(mkSelect(
      [["last", "última série"], ["all", "todas"]],
      technique.on,
      "Em quais séries",
      (value) => {
        entry.technique = { ...technique, on: value };
        rerender();
      }
    ));
  }
  box.appendChild(line);

  const ss = document.createElement("button");
  ss.type = "button";
  ss.className = "entry-ss" + (entry.supersetWithNext === true ? " on" : "");
  ss.textContent = "Bi/Tri-set com o próximo";
  ss.setAttribute("aria-pressed", String(entry.supersetWithNext === true));
  const canLink = entry.supersetWithNext === true || canLinkSuperset(entries, idx);
  ss.disabled = !canLink;
  if (!canLink) {
    ss.title = idx >= entries.length - 1 ? "Último exercício do dia" : "Máximo de 3 exercícios por grupo";
  }
  ss.addEventListener("click", () => {
    if (entry.supersetWithNext === true) delete entry.supersetWithNext;
    else entry.supersetWithNext = true;
    rerender();
  });
  box.appendChild(ss);

  const note = document.createElement("input");
  note.type = "text";
  note.className = "entry-tech-note";
  note.placeholder = "Obs. técnica (ex.: cadência 3-0-1)";
  note.maxLength = TECH_NOTE_MAX;
  note.value = entry.techNote || "";
  note.setAttribute("aria-label", "Observação da técnica");
  note.addEventListener("input", () => {
    const text = note.value.trim().slice(0, TECH_NOTE_MAX);
    if (text) entry.techNote = text;
    else delete entry.techNote;
  });
  box.appendChild(note);
  return box;
}

function renderDayEntries() {
  // a link on the last entry (or beyond 3 in a row) never survives an edit
  state.draftEntries = sanitizeSupersets(state.draftEntries);
  const ul = $("day-entries");
  ul.innerHTML = "";
  state.draftEntries.forEach((entry, idx) => {
    const li = document.createElement("li");
    li.className = "entry-line";

    const name = document.createElement("span");
    name.className = "entry-name";
    name.textContent = state.exercisesById.get(entry.exerciseId)?.name || "(removido)";

    const numInput = (value, min, onChange, max = null, clamp = null) => {
      const input = document.createElement("input");
      input.type = "number";
      input.min = String(min);
      if (max !== null) input.max = String(max);
      input.step = "1";
      input.inputMode = "numeric";
      input.value = value;
      input.addEventListener("change", () => {
        const v = Math.floor(Number(input.value));
        const next = clamp
          ? clamp(input.value)
          : Number.isFinite(v) ? Math.max(min, v) : min;
        if (clamp) input.value = String(next);
        onChange(next);
      });
      return input;
    };
    const sets = numInput(
      clampTargetSets(entry.targetSets),
      1,
      (v) => (entry.targetSets = v),
      MAX_SETS,
      clampTargetSets
    );
    const reps = numInput(entryReps(entry), 1, (v) => (entry.reps = v));

    const x1 = document.createElement("span");
    x1.className = "x";
    x1.textContent = "×";

    const up = document.createElement("button");
    up.type = "button";
    up.className = "icon-btn";
    up.textContent = "▲";
    up.disabled = idx === 0;
    up.addEventListener("click", () => {
      state.draftEntries = moveEntry(state.draftEntries, idx, idx - 1);
      renderDayEntries();
    });

    const down = document.createElement("button");
    down.type = "button";
    down.className = "icon-btn";
    down.textContent = "▼";
    down.disabled = idx === state.draftEntries.length - 1;
    down.addEventListener("click", () => {
      state.draftEntries = moveEntry(state.draftEntries, idx, idx + 1);
      renderDayEntries();
    });

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "icon-btn del";
    rm.textContent = "✕";
    rm.setAttribute("aria-label", "Remover do dia");
    rm.addEventListener("click", () => {
      state.draftEntries = removeEntryAt(state.draftEntries, idx);
      techOpenIds.delete(entry.exerciseId);
      renderDayEntries();
    });

    if (state.dayEditScope === "today") {
      li.append(name, sets, x1, reps, up, down, rm);
    } else {
      const aq = document.createElement("button");
      aq.type = "button";
      aq.className = "entry-aq";
      aq.textContent = "Aq";
      const isOn = warmupEntryIds(state.draftEntries, state.exercisesById).has(entry.exerciseId);
      aq.classList.toggle("on", isOn);
      aq.setAttribute("aria-pressed", String(isOn));
      aq.setAttribute("aria-label", `Série de aquecimento em ${name.textContent}`);
      aq.addEventListener("click", () => toggleEntryWarmup(entry.exerciseId));
      if (state.exercisesById.get(entry.exerciseId)?.assisted === true) {
        // assisted exercises never get a warm-up set
        aq.disabled = true;
        aq.style.visibility = "hidden";
      }
      li.append(name, sets, x1, reps, aq, up, down, rm);
    }

    // "Técnica" row: a one-line summary that expands the controls
    const hasTech = !!normalizeTechnique(entry.technique) || entry.supersetWithNext === true || !!entry.techNote;
    const open = techOpenIds.has(entry.exerciseId);
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "entry-tech-toggle" + (hasTech ? " on" : "");
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = hasTech
      ? [
          techniqueLabel(entry.technique),
          entry.supersetWithNext === true ? "bi/tri-set" : "",
          entry.techNote || "",
        ].filter(Boolean).join(" · ")
      : "＋ técnica";
    toggle.addEventListener("click", () => {
      if (open) techOpenIds.delete(entry.exerciseId);
      else techOpenIds.add(entry.exerciseId);
      renderDayEntries();
    });
    li.appendChild(toggle);
    if (open) li.appendChild(buildEntryTechRow(entry, idx));
    ul.appendChild(li);
  });
}

// Permanent day editor: flips the warm-up flag of one entry. The first flip
// materializes the resolved state (default rule included) as explicit flags on
// every entry; a third warm-up in the same day is refused.
function toggleEntryWarmup(exerciseId) {
  const current = warmupEntryIds(state.draftEntries, state.exercisesById);
  const turningOn = !current.has(exerciseId);
  if (turningOn && current.size >= WARMUP_MAX_PER_DAY) {
    toast("Máximo de 2 aquecimentos por dia.");
    return;
  }
  state.draftEntries.forEach((entry) => {
    entry.warmup = entry.exerciseId === exerciseId ? turningOn : current.has(entry.exerciseId);
  });
  renderDayEntries();
}

function renderDayExResults() {
  const box = $("day-ex-results");
  const q = normalize($("day-ex-search").value);
  box.innerHTML = "";
  const chosen = new Set(state.draftEntries.map((e) => e.exerciseId));
  const all = q
    ? searchExercisesByText(state.exercises, state.muscles, q).filter((r) => !chosen.has(r.exercise.id))
    : [];
  const limit = all.some((r) => r.match !== "name") ? 12 : 6;
  const matches = all.slice(0, limit);
  box.hidden = matches.length === 0;
  matches.forEach(({ exercise: ex, match, muscleId }) => {
    const row = document.createElement("div");
    row.className = "picker-result";
    const name = document.createElement("span");
    name.textContent = ex.name;
    const sub = document.createElement("span");
    sub.className = "sub";
    sub.textContent = match === "name"
      ? muscleName(ex.primaryMuscleId)
      : `${muscleName(muscleId)} · ${match === "primary" ? "principal" : "secundário"}`;
    // pointerdown beats the input's blur, so the tap always lands
    row.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      state.draftEntries.push({ exerciseId: ex.id, targetSets: 3, reps: 10 });
      $("day-ex-search").value = "";
      box.hidden = true;
      renderDayEntries();
      $("day-ex-search").focus();
    });
    row.append(name, sub);
    box.appendChild(row);
  });
}

function submitDayForm(e) {
  e.preventDefault();
  // Permanent save writes an explicit warmup true/false on EVERY entry; the
  // today-only override just carries whatever flag the entry already had.
  const resolvedWarmups = warmupEntryIds(state.draftEntries, state.exercisesById);
  const entries = sanitizeSupersets(state.draftEntries.map((en) => ({
    exerciseId: en.exerciseId,
    targetSets: clampTargetSets(en.targetSets),
    reps: entryReps(en),
    ...(state.dayEditScope === "today"
      ? (typeof en.warmup === "boolean" ? { warmup: en.warmup } : {})
      : { warmup: resolvedWarmups.has(en.exerciseId) }),
    ...entryTechFields(en),
  })));
  if (state.dayEditScope === "today") {
    const day = state.days.find((item) => item.id === state.editingDayId);
    if (!day) return;
    const today = todayStr();
    const dayDraft = dayDraftFor(today, day.id);
    const keptExerciseIds = new Set(entries.map((entry) => entry.exerciseId));
    effectiveDayEntries(day, dayDraft)
      .filter((entry) => !keptExerciseIds.has(entry.exerciseId))
      .forEach((entry) => {
        discardDraftSets(today, day.id, entry.exerciseId);
        setDraftSubstitution(today, day.id, entry.exerciseId, null);
      });
    setDraftEntries(today, day.id, entries);
    closeSheets();
    renderTreino();
    return;
  }

  const name = $("day-name").value.trim();
  if (!name || !state.programId) return;
  let op;
  if (state.editingDayId) {
    op = db.updateDay(state.editingDayId, { name, entries });
  } else {
    const maxOrder = daysOf(state.programId).reduce((m, d) => Math.max(m, d.order ?? 0), -1);
    op = db.addDay(state.programId, name, maxOrder + 1, entries);
  }
  op.catch(() => toast("Erro ao salvar o dia."));
  closeSheets();
}

// ---------- programs sheet ----------

function renderProgramsList() {
  const ul = $("programs-list");
  ul.innerHTML = "";
  state.programs.forEach((prog) => {
    const li = document.createElement("li");
    li.className = "row-line";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.value = prog.name;
    nameInput.maxLength = 60;
    nameInput.addEventListener("change", () => {
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.value = prog.name;
        return;
      }
      db.renameProgram(prog.id, name).catch(() => toast("Erro ao renomear."));
    });

    const sub = document.createElement("span");
    sub.className = "row-sub";
    const n = daysOf(prog.id).length;
    sub.textContent = `${n} ${n === 1 ? "dia" : "dias"}`;

    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-btn del";
    del.textContent = "✕";
    del.setAttribute("aria-label", "Excluir programa");
    del.addEventListener("click", () => {
      const dayIds = daysOf(prog.id).map((d) => d.id);
      if (
        confirm(
          `Excluir o programa "${prog.name}" e seus ${dayIds.length} dias?\nO histórico de treinos é mantido.`
        )
      ) {
        db.deleteProgram(prog.id, dayIds).catch(() => toast("Erro ao excluir."));
      }
    });

    li.append(nameInput, sub, del);
    ul.appendChild(li);
  });
}

// ---------- exercícios tab ----------

// Pseudo-filter id for the "Com bandeira" option of the muscle popover.
const FLAG_FILTER = "__flag";

function helpFlagIcon() {
  const icon = document.createElement("span");
  icon.className = "help-flag";
  icon.textContent = "🚩";
  icon.setAttribute("role", "img");
  icon.setAttribute("aria-label", "Pedir ajuda ao professor");
  return icon;
}

// Small "macro"/"micro" pill (v8.0); null for an exercise without a pulley type.
function pulleyBadge(ex) {
  const pulley = normalizePulley(ex?.pulley);
  if (!pulley) return null;
  const badge = document.createElement("span");
  badge.className = "pulley-badge";
  badge.textContent = pulley;
  return badge;
}

function passesMuscleFilter(ex) {
  if (!state.muscleFilter) return true;
  if (state.muscleFilter === FLAG_FILTER) return ex.helpFlag === true;
  const ids = [ex.primaryMuscleId, ...(ex.secondaryMuscleIds || [])];
  return ids.includes(state.muscleFilter);
}

// Text search (name or muscle) composed with the muscle popover filter (AND).
// Returns the matching exercises plus, for those that entered by muscle, the
// reason ("primary"/"secondary") used for the small tag on the row.
function searchedExercises() {
  if (!normalize(state.search)) {
    return { list: state.exercises.filter(passesMuscleFilter), reasons: new Map() };
  }
  const found = searchExercisesByText(state.exercises, state.muscles, state.search)
    .filter((r) => passesMuscleFilter(r.exercise));
  const reasons = new Map();
  found.forEach((r) => {
    if (r.match !== "name") reasons.set(r.exercise.id, r.match);
  });
  return { list: found.map((r) => r.exercise), reasons };
}

function setMuscleFilterOpen(open) {
  $("muscle-filter-list").hidden = !open;
  $("muscle-filter-btn").setAttribute("aria-expanded", String(open));
}

// Pill button + popover list (single selection). Rebuilt on every muscle
// snapshot and after each pick; the open state lives in the DOM only.
function renderMuscleFilter() {
  if (
    state.muscleFilter &&
    state.muscleFilter !== FLAG_FILTER &&
    !state.muscles.some((m) => m.id === state.muscleFilter)
  ) {
    state.muscleFilter = null; // the selected group no longer exists
  }
  const options = [
    { id: null, name: "Todos" },
    { id: FLAG_FILTER, name: "🚩 Com bandeira" },
    ...state.muscles,
  ];
  const selected = options.find((m) => m.id === state.muscleFilter && m.id !== null);
  const btn = $("muscle-filter-btn");
  btn.textContent = `Músculo: ${selected ? selected.name : "Todos"} ▾`;
  btn.classList.toggle("on", Boolean(selected));

  const list = $("muscle-filter-list");
  list.innerHTML = "";
  options.forEach((m) => {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(m.id === state.muscleFilter));
    const row = document.createElement("button");
    row.type = "button";
    row.className = "filter-option" + (m.id === state.muscleFilter ? " selected" : "");
    const name = document.createElement("span");
    name.textContent = m.name;
    const check = document.createElement("span");
    check.className = "filter-check";
    check.textContent = m.id === state.muscleFilter ? "✓" : "";
    row.append(name, check);
    row.addEventListener("click", () => {
      state.muscleFilter = m.id;
      setMuscleFilterOpen(false);
      renderMuscleFilter();
      renderExercises();
      // Filtering can shrink the list below the current scroll offset; the
      // abrupt clamp reads as a broken layout. Deterministic: back to the top.
      window.scrollTo(0, 0);
    });
    li.appendChild(row);
    list.appendChild(li);
  });
}

function renderExercises() {
  const listEl = $("exercises-list");
  listEl.innerHTML = "";

  const searched = searchedExercises();
  const visible = sortExercises(searched.list);
  const byMuscle = new Map();
  visible.forEach((ex) => {
    const key = ex.primaryMuscleId || "none";
    if (!byMuscle.has(key)) byMuscle.set(key, []);
    byMuscle.get(key).push(ex);
  });

  const orderedIds = [
    ...state.muscles.map((m) => m.id),
    ...[...byMuscle.keys()].filter((id) => !state.muscles.some((m) => m.id === id)),
  ];

  orderedIds.forEach((musId) => {
    const items = byMuscle.get(musId);
    if (!items || items.length === 0) return;

    const group = document.createElement("section");
    group.className = "group";
    const head = document.createElement("div");
    head.className = "group-head";
    head.innerHTML = `<span></span><span class="count">${items.length}</span>`;
    head.querySelector("span").textContent = muscleName(musId) || "Outros";

    const ul = document.createElement("ul");
    ul.className = "group-items";
    items.forEach((ex) => {
      const li = document.createElement("li");
      li.className = "item-row";

      const main = document.createElement("div");
      main.className = "item-main";
      const name = document.createElement("span");
      name.className = "item-name";
      name.textContent = ex.name;
      const listPulley = pulleyBadge(ex);
      if (listPulley) name.append(" ", listPulley);
      if (ex.helpFlag === true) name.append(" ", helpFlagIcon());
      const reason = searched.reasons.get(ex.id);
      if (reason) {
        const tag = document.createElement("span");
        tag.className = "match-tag";
        tag.textContent = reason === "primary" ? "principal" : "secundário";
        name.append(" ", tag);
      }
      main.appendChild(name);
      const subParts = [];
      const extras = (ex.secondaryMuscleIds || []).map(muscleName).filter(Boolean);
      if (extras.length > 0) subParts.push(extras.join(", "));
      const refWeight = refWeightLabel(exerciseRefWeight(ex, state.gym));
      if (refWeight) subParts.push(`Ref: ${refWeight}`);
      const listNote = exerciseNote(ex, state.gym);
      if (listNote) subParts.push(listNote.split("\n")[0]);
      if (subParts.length > 0) {
        const sub = document.createElement("span");
        sub.className = "item-sub";
        sub.textContent = subParts.join(" · ");
        main.appendChild(sub);
      }

      li.appendChild(main);
      li.addEventListener("click", () => openExerciseSheet(ex.id));
      ul.appendChild(li);
    });

    group.append(head, ul);
    listEl.appendChild(group);
  });

  $("exercises-empty").hidden = visible.length > 0;
}

// ---------- exercise sheet (new / edit) ----------

const exerciseMuscleComboboxes = {};
let exerciseSimilarCombobox = null;

function muscleCombobox({ inputEl, listEl, tagsEl, multi, getPicked, getExcluded, onPick }) {
  const hideOptions = () => {
    listEl.hidden = true;
    inputEl.setAttribute("aria-expanded", "false");
  };

  const choose = (muscle) => {
    inputEl.value = multi ? "" : muscle.name;
    onPick(muscle.id, true);
    if (multi) {
      inputEl.focus();
      renderOptions();
    } else {
      hideOptions();
    }
  };

  const renderOptions = () => {
    const query = normalize(inputEl.value);
    const excluded = getExcluded ? getExcluded() : new Set();
    const picked = multi ? getPicked() : new Set();
    const matches = state.muscles.filter((muscle) =>
      !excluded.has(muscle.id) && !picked.has(muscle.id) && normalize(muscle.name).includes(query)
    );
    listEl.innerHTML = "";
    matches.forEach((muscle) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "muscle-option";
      option.setAttribute("role", "option");
      option.dataset.muscleId = muscle.id;
      option.textContent = muscle.name;
      // Preventing focus loss lets the choice land before iOS hides the list.
      option.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        choose(muscle);
      });
      listEl.appendChild(option);
    });
    if (matches.length === 0) {
      const empty = document.createElement("span");
      empty.className = "muscle-option empty";
      empty.textContent = "Nenhum músculo encontrado";
      listEl.appendChild(empty);
    }
    listEl.hidden = false;
    inputEl.setAttribute("aria-expanded", "true");
  };

  const renderTags = () => {
    tagsEl.innerHTML = "";
    if (!multi) return;
    getPicked().forEach((id) => {
      const muscle = state.muscles.find((item) => item.id === id);
      if (!muscle) return;
      const tag = document.createElement("span");
      tag.className = "muscle-tag";
      tag.appendChild(document.createTextNode(muscle.name));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Remover ${muscle.name}`);
      remove.addEventListener("click", () => onPick(id, false));
      tag.appendChild(remove);
      tagsEl.appendChild(tag);
    });
  };

  inputEl.addEventListener("focus", renderOptions);
  inputEl.addEventListener("input", renderOptions);
  inputEl.addEventListener("blur", () => {
    hideOptions();
    // Single mode: leftover typed text is not a pick; snap back to the pick.
    if (!multi) inputEl.value = muscleName(getPicked());
  });
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideOptions();
    if (e.key !== "Enter") return;
    const firstId = listEl.querySelector(".muscle-option[role=option]")?.dataset.muscleId;
    const muscle = state.muscles.find((item) => item.id === firstId);
    if (!muscle) return;
    e.preventDefault();
    choose(muscle);
  });

  return {
    render() {
      renderTags();
      if (document.activeElement === inputEl) renderOptions();
      else hideOptions();
    },
  };
}

function similarExerciseCombobox({ inputEl, listEl, tagsEl }) {
  const hideOptions = () => {
    listEl.hidden = true;
    inputEl.setAttribute("aria-expanded", "false");
  };

  const changeLink = (similarId, linked) => {
    const exerciseId = state.editingExerciseId;
    if (!exerciseId || exerciseId === similarId) return;
    const previous = new Set(state.draftSimilarIds);
    if (linked) state.draftSimilarIds.add(similarId);
    else state.draftSimilarIds.delete(similarId);
    inputEl.value = "";
    render();
    db.updateSimilarLink(exerciseId, similarId, linked).catch(() => {
      if (state.editingExerciseId === exerciseId) {
        state.draftSimilarIds = previous;
        render();
      }
      toast("Erro ao atualizar exercícios similares.");
    });
  };

  const renderOptions = () => {
    const query = normalize(inputEl.value);
    const matches = sortExercises(state.exercises.filter((exercise) =>
      exercise.id !== state.editingExerciseId &&
      !state.draftSimilarIds.has(exercise.id) &&
      normalize(exercise.name).includes(query)
    ));
    listEl.innerHTML = "";
    matches.forEach((exercise) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "muscle-option";
      option.setAttribute("role", "option");
      option.dataset.exerciseId = exercise.id;
      option.textContent = exercise.name;
      option.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        changeLink(exercise.id, true);
        inputEl.focus();
      });
      listEl.appendChild(option);
    });
    if (matches.length === 0) {
      const empty = document.createElement("span");
      empty.className = "muscle-option empty";
      empty.textContent = "Nenhum exercício encontrado";
      listEl.appendChild(empty);
    }
    listEl.hidden = false;
    inputEl.setAttribute("aria-expanded", "true");
  };

  const renderTags = () => {
    tagsEl.innerHTML = "";
    state.draftSimilarIds.forEach((id) => {
      const exercise = state.exercisesById.get(id);
      if (!exercise) return;
      const tag = document.createElement("span");
      tag.className = "muscle-tag";
      tag.appendChild(document.createTextNode(exercise.name));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Desvincular ${exercise.name}`);
      remove.addEventListener("click", () => changeLink(id, false));
      tag.appendChild(remove);
      tagsEl.appendChild(tag);
    });
  };

  const render = () => {
    renderTags();
    if (document.activeElement === inputEl) renderOptions();
    else hideOptions();
  };

  inputEl.addEventListener("focus", renderOptions);
  inputEl.addEventListener("input", renderOptions);
  inputEl.addEventListener("blur", hideOptions);
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideOptions();
    if (e.key !== "Enter") return;
    const firstId = listEl.querySelector(".muscle-option[role=option]")?.dataset.exerciseId;
    if (!firstId) return;
    e.preventDefault();
    changeLink(firstId, true);
  });

  return { render };
}

function renderExerciseSheetGrids() {
  const primary = state.draftPrimaryMuscleId;
  state.draftSecondary.delete(primary);
  Object.values(exerciseMuscleComboboxes).forEach((combobox) => combobox.render());
  exerciseSimilarCombobox?.render();
}

// Twin row / create button of the exercise sheet. The create button needs a
// saved pulley type (matching the select) and no twin; with a twin there is a
// row that opens the twin's sheet.
function renderPulleyTwinControls() {
  const ex = state.editingExerciseId ? state.exercisesById.get(state.editingExerciseId) : null;
  const twin = pulleyTwinOf(ex, state.exercisesById);
  const savedPulley = normalizePulley(ex?.pulley);
  const create = $("btn-pulley-twin-create");
  const open = $("btn-pulley-twin-open");
  open.hidden = !twin;
  if (twin) $("pulley-twin-sub").textContent = twin.name;
  const canCreate = !!ex && !twin && !!savedPulley && $("ex-pulley").value === savedPulley;
  create.hidden = !canCreate;
  if (canCreate) create.textContent = `Criar versão na polia ${oppositePulley(savedPulley)}`;
}

function createPulleyTwinFromSheet() {
  const ex = state.editingExerciseId ? state.exercisesById.get(state.editingExerciseId) : null;
  if (!ex || pulleyTwinOf(ex, state.exercisesById)) return;
  const twinData = buildPulleyTwinData(ex);
  if (!twinData) return;
  db.createPulleyTwin(ex.id, twinData).catch(() => toast("Erro ao criar a versão."));
  closeSheets();
  toast(`Criado: ${twinData.name}. Defina a referência dela.`);
}

function openPulleyTwinFromSheet() {
  const ex = state.editingExerciseId ? state.exercisesById.get(state.editingExerciseId) : null;
  const twin = pulleyTwinOf(ex, state.exercisesById);
  if (twin) openExerciseSheet(twin.id);
}

function openExerciseSheet(exerciseId) {
  state.editingExerciseId = exerciseId || null;
  const ex = exerciseId ? state.exercisesById.get(exerciseId) : null;

  setTitleWithPulley($("sheet-exercise-title"), ex ? "Editar exercício" : "Novo exercício", ex);
  $("ex-name").value = ex ? ex.name : "";

  state.draftPrimaryMuscleId = ex?.primaryMuscleId || null;
  $("ex-primary").value = muscleName(state.draftPrimaryMuscleId);
  $("ex-secondary").value = "";
  state.draftSecondary = new Set(ex?.secondaryMuscleIds || []);
  state.draftSimilarIds = new Set(ex?.similarIds || []);
  $("ex-similar-field").hidden = !ex;
  $("ex-similar").value = "";
  renderExerciseSheetGrids();

  $("ex-refweight").value = refWeightFieldValue(ex);
  $("ex-note").value = exerciseNote(ex, state.gym);
  applyGymFieldLabels("ex", ex);
  $("ex-pulley").value = normalizePulley(ex?.pulley) || "";
  renderPulleyTwinControls();
  $("ex-helpflag").checked = ex?.helpFlag === true;
  $("ex-assisted").checked = ex?.assisted === true;
  syncAssistedMinus("ex-assisted", "ex-refweight-minus");
  $("ex-error").hidden = true;
  $("btn-exercise-delete").hidden = !ex;
  $("btn-exercise-history").hidden = !ex;
  if (ex) $("exercise-history-sub").textContent = historySummary(ex.id);

  openSheet("sheet-exercise");
}

function submitExerciseForm(e) {
  e.preventDefault();
  const name = $("ex-name").value.trim();
  const primaryMuscleId = state.draftPrimaryMuscleId;
  const errEl = $("ex-error");
  if (!name || !primaryMuscleId) {
    errEl.textContent = "Preencha o nome e o músculo principal.";
    errEl.hidden = false;
    return;
  }
  const previous = state.editingExerciseId ? state.exercisesById.get(state.editingExerciseId) : null;
  const data = {
    name,
    primaryMuscleId,
    secondaryMuscleIds: [...state.draftSecondary].filter((id) => id !== primaryMuscleId),
    similarIds: [...state.draftSimilarIds],
    ...buildGymRefData(
      previous,
      numericRefWeight("ex-refweight", $("ex-assisted").checked),
      $("ex-note").value.trim(),
      $("ex-assisted").checked
    ),
    helpFlag: $("ex-helpflag").checked,
    assisted: $("ex-assisted").checked,
    pulley: $("ex-pulley").value || null,
  };
  const op = state.editingExerciseId
    ? db.updateExercise(state.editingExerciseId, data)
    : db.createExercise(data);
  op.catch(() => toast("Erro ao salvar exercício."));
  offerAssistedConversion(previous, data.assisted);
  closeSheets();
}

function deleteCurrentExercise() {
  const ex = state.exercisesById.get(state.editingExerciseId);
  if (!ex) return;
  const affected = state.days.filter((d) =>
    (d.entries || []).some((e) => e.exerciseId === ex.id)
  );
  const msg =
    affected.length > 0
      ? `Excluir "${ex.name}"?\nUsado em ${affected.length} ${affected.length === 1 ? "dia" : "dias"} de treino; será removido deles. O histórico é mantido.`
      : `Excluir "${ex.name}"?\nO histórico é mantido.`;
  if (!confirm(msg)) return;
  const dayPatches = affected.map((d) => {
    let list = d.entries || [];
    for (let i = list.findIndex((e) => e.exerciseId === ex.id); i >= 0; i = list.findIndex((e) => e.exerciseId === ex.id)) {
      list = removeEntryAt(list, i);
    }
    return { dayId: d.id, entries: sanitizeSupersets(list) };
  });
  const similarExerciseIds = [...new Set([
    ...(ex.similarIds || []),
    ...state.exercises
      .filter((exercise) => (exercise.similarIds || []).includes(ex.id))
      .map((exercise) => exercise.id),
  ])].filter((id) => id !== ex.id && state.exercisesById.has(id));
  const twinExerciseIds = [...new Set([
    ...(ex.pulleyTwinId ? [ex.pulleyTwinId] : []),
    ...state.exercises.filter((exercise) => exercise.pulleyTwinId === ex.id).map((exercise) => exercise.id),
  ])].filter((id) => id !== ex.id && state.exercisesById.has(id));
  db.deleteExercise(ex.id, dayPatches, similarExerciseIds, twinExerciseIds).catch(() => toast("Erro ao excluir."));
  closeSheets();
}

// ---------- swipe-to-delete rows ----------
// Wraps a row's content in a sliding layer over a fixed "Remover" button.
// Swipe left to reveal, tap the button to delete; only one row open at a
// time; a vertical scroll cancels the gesture.

let closeOpenSwipe = null;

function makeSwipeable(row, onDelete) {
  row.classList.add("swipe-row");
  const content = document.createElement("div");
  content.className = "swipe-content";
  while (row.firstChild) content.appendChild(row.firstChild);

  const action = document.createElement("button");
  action.type = "button";
  action.className = "swipe-action";
  action.textContent = "Remover";
  action.addEventListener("click", (e) => {
    e.stopPropagation();
    onDelete();
  });
  row.append(action, content);

  const OPEN_X = -96;
  const close = () => {
    content.style.transform = "";
    row.classList.remove("open");
    if (closeOpenSwipe === close) closeOpenSwipe = null;
  };

  let startX = 0;
  let startY = 0;
  let dx = 0;
  let dragging = false;

  row.addEventListener("touchstart", (e) => {
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    dx = 0;
    dragging = true;
    if (closeOpenSwipe && closeOpenSwipe !== close) closeOpenSwipe();
  }, { passive: true });

  row.addEventListener("touchmove", (e) => {
    if (!dragging) return;
    const dy = e.touches[0].clientY - startY;
    dx = e.touches[0].clientX - startX;
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 10) {
      // vertical scroll wins
      dragging = false;
      content.style.transform = row.classList.contains("open") ? `translateX(${OPEN_X}px)` : "";
      return;
    }
    const base = row.classList.contains("open") ? OPEN_X : 0;
    const x = Math.min(0, Math.max(OPEN_X - 24, base + dx));
    content.style.transform = `translateX(${x}px)`;
  }, { passive: true });

  row.addEventListener("touchend", () => {
    if (!dragging) return;
    dragging = false;
    if (Math.abs(dx) > 6) {
      row.dataset.suppressClick = "true";
      setTimeout(() => delete row.dataset.suppressClick, 400);
    }
    const base = row.classList.contains("open") ? OPEN_X : 0;
    if (base + dx < OPEN_X / 2) {
      content.style.transform = `translateX(${OPEN_X}px)`;
      row.classList.add("open");
      closeOpenSwipe = close;
    } else {
      close();
    }
  });

  // desktop fallback: right-click reveals the same button
  row.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (closeOpenSwipe && closeOpenSwipe !== close) closeOpenSwipe();
    content.style.transform = `translateX(${OPEN_X}px)`;
    row.classList.add("open");
    closeOpenSwipe = close;
  });
}

// ---------- séries ----------

function fmtSeriesNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function openExerciseFromHistory(exerciseId) {
  if (!exerciseId) return;
  if (state.exercisesById.has(exerciseId)) openExerciseSheet(exerciseId);
  else openExerciseLog(exerciseId);
}

function renderSeries() {
  if (!$("tab-series")) return;

  const view = state.seriesView;
  const isDay = view === "day";
  document.querySelectorAll("#series-view-seg .seg-btn").forEach((button) =>
    button.classList.toggle("active", button.dataset.view === view)
  );

  let muscleSets;
  let avgDays = 0; // month view: days behind the weekly average
  let emptyText = "Nenhuma série registrada nesta semana.";
  const cycleDaysEl = $("series-cycle-days");
  cycleDaysEl.hidden = true;
  $("series-prev").disabled = false;
  if (isDay) {
    const date = addDaysStr(todayStr(), state.seriesDayOffset);
    $("series-week-label").textContent = fmtDateFull(date);
    $("series-next").disabled = state.seriesDayOffset >= 0;
    $("series-prev").setAttribute("aria-label", "Dia anterior");
    $("series-next").setAttribute("aria-label", "Próximo dia");
    muscleSets = dailyMuscleSets(state.logs, state.exercisesById, date);
    emptyText = "Nenhuma série registrada neste dia.";
  } else if (view === "month") {
    const bounds = monthBounds(todayStr(), state.seriesMonthOffset);
    $("series-week-label").textContent = bounds.label;
    $("series-prev").disabled = false;
    $("series-next").disabled = state.seriesMonthOffset >= 0;
    $("series-prev").setAttribute("aria-label", "Mês anterior");
    $("series-next").setAttribute("aria-label", "Próximo mês");
    muscleSets = monthMuscleSets(state.logs, state.exercisesById, bounds);
    avgDays = bounds.daysCounted;
    emptyText = "Nenhuma série registrada neste mês.";
  } else if (view === "cycle") {
    const programName = state.programs.find((p) => p.id === state.programId)?.name || "";
    const cycles = cycleHistory(state.programId, state.days, state.sessions);
    const index = cycles.length - 1 - state.seriesCycleOffset;
    if (cycles.length === 0) {
      state.seriesCycleOffset = 0;
      $("series-week-label").textContent = programName || "Ciclo";
      $("series-prev").disabled = true;
      $("series-next").disabled = true;
      muscleSets = [];
      emptyText = "Nenhum ciclo deste programa ainda.";
    } else {
      if (index < 0) state.seriesCycleOffset = cycles.length - 1;
      const cycle = cycles[cycles.length - 1 - state.seriesCycleOffset];
      const total = daysOf(state.programId).length;
      $("series-week-label").textContent = cycle.complete
        ? `${programName} · ${fmtDate(cycle.start)} → ${fmtDate(cycle.end)} · ${cycle.durationDays} ${cycle.durationDays === 1 ? "dia" : "dias"}`
        : `${programName} · em andamento · ${cycle.days.length}/${total} dias · desde ${fmtDate(cycle.start)}`;
      $("series-prev").disabled = state.seriesCycleOffset >= cycles.length - 1;
      $("series-next").disabled = state.seriesCycleOffset <= 0;
      cycleDaysEl.textContent = cycle.days
        .map((day) => `${day.dayName || "Dia"} ${fmtDate(day.date)}`)
        .join(" · ");
      cycleDaysEl.hidden = false;
      muscleSets = cycleMuscleSets(state.logs, state.exercisesById, cycle);
      emptyText = "Nenhuma série registrada neste ciclo.";
    }
    $("series-prev").setAttribute("aria-label", "Ciclo anterior");
    $("series-next").setAttribute("aria-label", "Próximo ciclo");
  } else {
    const currentWeek = weekStartStr(todayStr());
    const weekStart = addDaysStr(currentWeek, state.seriesWeekOffset * 7);
    const weekEnd = addDaysStr(weekStart, 6);
    $("series-week-label").textContent = `${fmtDate(weekStart)} - ${fmtDate(weekEnd)}`;
    $("series-next").disabled = state.seriesWeekOffset >= 0;
    $("series-prev").setAttribute("aria-label", "Semana anterior");
    $("series-next").setAttribute("aria-label", "Próxima semana");
    muscleSets = weeklyMuscleSets(state.logs, state.exercisesById, weekStart);
  }

  const rows = muscleSets
    .filter((muscle) => muscle.total > 0)
    .map((muscle) => ({ ...muscle, name: muscleName(muscle.muscleId) || muscle.muscleId }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "pt"));

  const list = $("series-list");
  list.innerHTML = "";
  $("series-card").hidden = rows.length === 0;
  $("series-empty").hidden = rows.length > 0;
  $("series-empty").textContent = emptyText;
  if (!rows.some((muscle) => muscle.muscleId === state.seriesOpenMuscleId)) {
    state.seriesOpenMuscleId = null;
  }

  rows.forEach((muscle, index) => {
    const expanded = state.seriesOpenMuscleId === muscle.muscleId;
    const breakdownId = `series-breakdown-${index}`;
    const item = document.createElement("li");
    item.className = "series-item";

    const row = document.createElement("button");
    row.className = "series-row";
    row.type = "button";
    row.setAttribute("aria-expanded", String(expanded));
    row.setAttribute("aria-controls", breakdownId);
    const name = document.createElement("span");
    name.className = "series-muscle-name";
    name.textContent = muscle.name;
    const total = document.createElement("span");
    total.className = "series-total";
    total.textContent = fmtSeriesNumber(muscle.total);
    if (avgDays > 0) {
      total.textContent += muscle.total === 1 ? " série" : " séries";
      const avg = document.createElement("span");
      avg.className = "series-avg";
      const perWeek = Math.round(weeklyAverage(muscle.total, avgDays) * 10) / 10;
      avg.textContent = ` · ${perWeek}/sem`;
      total.append(avg);
    }
    row.append(name, total);
    row.addEventListener("click", () => {
      state.seriesOpenMuscleId = expanded ? null : muscle.muscleId;
      renderSeries();
    });

    const breakdown = document.createElement("div");
    breakdown.id = breakdownId;
    breakdown.className = "series-breakdown";
    breakdown.hidden = !expanded;
    [...muscle.exercises]
      .sort((a, b) => b.contribution - a.contribution || a.name.localeCompare(b.name, "pt"))
      .forEach((exercise) => {
        const detail = document.createElement("button");
        detail.type = "button";
        detail.className = "series-breakdown-row exercise-link";
        const setLabel = exercise.sets === 1 ? "série" : "séries";
        const contribution = fmtSeriesNumber(exercise.contribution);
        detail.textContent = exercise.factor === 1
          ? `${exercise.name} · ${exercise.sets} ${setLabel} · +${contribution}`
          : `${exercise.name} · ${exercise.sets} ${setLabel} · ×0.5 = +${contribution}`;
        detail.addEventListener("click", () => openExerciseFromHistory(exercise.exerciseId));
        breakdown.appendChild(detail);
      });

    item.append(row, breakdown);
    list.appendChild(item);
  });
}

// ---------- histórico ----------

// Charts open scrolled fully to the right (most recent item visible). A hidden
// tab or view has no layout (scrollWidth 0), so switchTab calls this again.
function scrollChartsToEnd(root) {
  root.querySelectorAll(".chart-scroll").forEach((el) => {
    el.scrollLeft = el.scrollWidth;
  });
}

function setChart(el, html) {
  el.innerHTML = html;
  scrollChartsToEnd(el);
  requestAnimationFrame(() => scrollChartsToEnd(el));
}

function renderHist() {
  $("hist-sessoes").hidden = state.histView !== "sessoes";
  $("hist-cardio").hidden = state.histView !== "cardio";
  $("hist-progresso").hidden = state.histView !== "progresso";
  $("hist-cargas").hidden = state.histView !== "cargas";
  document.querySelectorAll("#hist-seg .seg-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.view === state.histView)
  );
  if (state.histView === "sessoes") renderSessions();
  else if (state.histView === "cardio") renderCardio();
  else if (state.histView === "cargas") renderCargas();
  else renderProgress();
}

// Histórico > Cargas: stalled exercises and load progressions, all derived
// from the logs (loadInsights in logic.js), nothing stored.
function renderCargas() {
  $("cargas-gym").textContent = `📍 ${gymName(state.gym)}`;
  const { stalled, progressions } = loadInsights(
    logsForGym(state.logs, state.gym),
    state.exercisesById,
    todayStr()
  );

  const nameButton = (item, extraClass = "") => {
    const name = document.createElement("button");
    name.type = "button";
    name.className = `item-name exercise-link ${extraClass}`.trim();
    name.textContent = item.name;
    name.addEventListener("click", () => openExerciseFromHistory(item.exerciseId));
    return name;
  };

  const stalledList = $("cargas-stalled-list");
  stalledList.innerHTML = "";
  stalled.forEach((item) => {
    const li = document.createElement("li");
    li.className = "item-row cargas-row";
    const main = document.createElement("div");
    main.className = "item-main";
    const sub = document.createElement("span");
    sub.className = "item-sub";
    sub.textContent =
      `${fmtWeightNum(item.load)}kg desde ${fmtDate(item.since)} (${item.days} dias) · tente ` +
      `${fmtWeightNum(item.suggestion)}kg${item.assisted ? " (menos contrapeso)" : ""}`;
    main.append(nameButton(item), sub);
    li.appendChild(main);
    stalledList.appendChild(li);
  });
  stalledList.hidden = stalled.length === 0;
  $("cargas-stalled-empty").hidden = stalled.length > 0;

  const progressList = $("cargas-progress-list");
  progressList.innerHTML = "";
  progressions.forEach((item) => {
    const li = document.createElement("li");
    li.className = "item-row cargas-row";
    const line = document.createElement("div");
    line.className = "cargas-line";
    const date = document.createElement("span");
    date.className = "cargas-date";
    date.textContent = fmtDate(item.date);
    const change = document.createElement("span");
    change.className = "cargas-change";
    change.textContent = `${fmtWeightNum(item.from)} → ${fmtWeightNum(item.to)}kg (+${item.delta}kg)`;
    line.append(date, " · ", nameButton(item), " · ", change);
    li.appendChild(line);
    progressList.appendChild(li);
  });
  progressList.hidden = progressions.length === 0;
  $("cargas-progress-empty").hidden = progressions.length > 0;
}

function renderSessions() {
  const cardioDates = state.cardio.map((entry) => entry.date);
  const nWeeks = chartPeriodCount(
    [...state.logs.map((log) => log.date), ...cardioDates],
    todayStr(),
    "week",
    5,
    52
  );
  const weeks = weeklyFrequency(state.logs, nWeeks, todayStr(), cardioDates);
  setChart(
    $("freq-chart"),
    barChart(weeks.map((w) => ({ label: weekRangeLabel(w.start), value: w.count })))
  );

  const listEl = $("sessions-list");
  listEl.innerHTML = "";
  const sessions = groupSessions(state.logs);
  sessions.forEach((session) => {
    const group = document.createElement("section");
    group.className = "group";

    const head = document.createElement("div");
    head.className = "group-head session-head";
    const line1 = document.createElement("span");
    line1.textContent = `${fmtDateFull(session.date)} · ${session.dayName}`;
    appendGymTag(line1, session.gym);
    head.appendChild(line1);
    if (session.programName) {
      const line2 = document.createElement("span");
      line2.className = "session-prog";
      line2.textContent = session.programName;
      head.appendChild(line2);
    }

    const ul = document.createElement("ul");
    ul.className = "group-items";
    session.logs.forEach((log) => {
      const li = document.createElement("li");
      li.className = "item-row session-log-row";
      const main = document.createElement("div");
      main.className = "item-main";
      const name = document.createElement("button");
      name.type = "button";
      name.className = "item-name exercise-link";
      name.textContent = log.exerciseName || "(exercício)";
      name.addEventListener("click", (event) => {
        event.stopPropagation();
        if (li.dataset.suppressClick) return;
        openExerciseFromHistory(log.exerciseId);
      });
      main.appendChild(name);
      const sets = document.createElement("span");
      sets.className = "item-sub session-sets";
      sets.textContent = setsLabel(log.sets) || "feito";
      main.appendChild(sets);
      li.appendChild(main);
      // swipe left (or right-click on desktop) to remove a wrong entry
      makeSwipeable(li, () => {
        db.deleteLog(log.id).catch(() => toast("Erro ao remover."));
        toast("Registro removido.");
      });
      ul.appendChild(li);
    });

    group.append(head, ul);
    listEl.appendChild(group);
  });

  $("sessions-empty").hidden = sessions.length > 0;
}

function renderCardio() {
  const today = todayStr();
  const weeks = weeklyCardio(state.cardio, 12, today); // list below the chart
  const chartEl = $("cardio-chart");
  let controls = $("cardio-chart-controls");
  if (!controls) {
    controls = document.createElement("div");
    controls.id = "cardio-chart-controls";
    controls.className = "chips cardio-chart-controls";
    chartEl.before(controls);
  }
  controls.innerHTML = "";
  [["day", "Dia"], ["week", "Semana"], ["month", "Mês"]].forEach(([view, label]) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (state.cardioChartView === view ? " on" : "");
    chip.textContent = label;
    chip.addEventListener("click", () => {
      state.cardioChartView = view;
      renderCardio();
    });
    controls.appendChild(chip);
  });

  const cardioDates = state.cardio.map((entry) => entry.date);
  let bars;
  let title;
  if (state.cardioChartView === "day") {
    const nDays = chartPeriodCount(cardioDates, today, "day", 5, 35);
    bars = dailyCardio(state.cardio, nDays, today)
      .map((day) => ({ label: fmtDate(day.date), value: day.minutes }));
    title = "Cardio por dia";
  } else if (state.cardioChartView === "month") {
    const nMonths = chartPeriodCount(cardioDates, today, "month", 5, 24);
    bars = monthlyCardio(state.cardio, nMonths, today)
      .map((month) => ({ label: month.label, value: month.minutes }));
    title = "Cardio por mês";
  } else {
    const nWeeks = chartPeriodCount(cardioDates, today, "week", 5, 52);
    bars = weeklyCardio(state.cardio, nWeeks, today)
      .map((week) => ({ label: weekRangeLabel(week.weekStart), value: week.totalMinutes }));
    title = "Cardio por semana";
  }
  chartEl.closest(".chart-card").querySelector(".chart-title").textContent = title;
  setChart(chartEl, barChart(bars, { color: "var(--accent)" }));

  const list = $("cardio-history-list");
  list.innerHTML = "";
  const visibleWeeks = weeks.filter((week) => week.totalMinutes > 0).reverse();
  visibleWeeks.forEach((week) => {
    const group = document.createElement("section");
    group.className = "group";
    const head = document.createElement("div");
    head.className = "group-head cardio-week-head";
    const title = document.createElement("span");
    title.textContent = `Semana de ${fmtDate(week.weekStart)}`;
    const total = document.createElement("span");
    total.className = "count";
    total.textContent = `${week.totalMinutes} min`;
    head.append(title, total);

    const ul = document.createElement("ul");
    ul.className = "group-items";
    [...week.days].reverse().forEach((day) => {
      const entries = state.cardio.filter((entry) => entry.date === day.date);
      entries.forEach((entry) => {
        const li = document.createElement("li");
        li.className = "item-row cardio-entry-row";
        const main = document.createElement("div");
        main.className = "item-main";
        const title = document.createElement("span");
        title.className = "item-name";
        title.textContent = `${fmtDateFull(entry.date)} · ${entry.typeName || "Cardio"}`;
        main.appendChild(title);
        if (entry.note) {
          const note = document.createElement("span");
          note.className = "item-sub cardio-entry-note";
          note.textContent = entry.note;
          main.appendChild(note);
        }
        const minutes = document.createElement("span");
        minutes.className = "item-side";
        minutes.innerHTML = `<b>${entry.minutes} min</b>`;
        li.append(main, minutes);
        makeSwipeable(li, () => {
          db.deleteCardio(entry.id).catch(() => toast("Erro ao remover cardio."));
          toast("Cardio removido.");
        });
        ul.appendChild(li);
      });
    });
    group.append(head, ul);
    list.appendChild(group);
  });
  $("cardio-history-empty").hidden = visibleWeeks.length > 0;
}

function renderProgress() {
  $("prog-gym").textContent = `📍 ${gymName(state.gym)}`;
  const gymLogs = logsForGym(state.logs, state.gym);
  const options = exercisesFromLogs(gymLogs);
  const select = $("prog-exercise");
  if (!options.some((o) => o.exerciseId === state.progExerciseId)) {
    state.progExerciseId = options[0]?.exerciseId || null;
  }
  select.innerHTML = "";
  options.forEach((o) => {
    const opt = document.createElement("option");
    opt.value = o.exerciseId;
    opt.textContent = o.name;
    if (o.exerciseId === state.progExerciseId) opt.selected = true;
    select.appendChild(opt);
  });

  const series = state.progExerciseId
    ? progressionSeries(gymLogs, state.progExerciseId)
    : [];
  const chartEl = $("prog-chart");
  setChart(chartEl, lineChart(series.map((p) => ({ label: fmtDate(p.date), value: p.weight }))));
  chartEl.parentElement.hidden = series.length === 0;

  const table = $("prog-table");
  table.innerHTML = "";
  const recent = gymLogs
    .filter((l) => l.exerciseId === state.progExerciseId)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 10);
  recent.forEach((log) => {
    const li = document.createElement("li");
    const d = document.createElement("span");
    d.className = "d";
    d.textContent = `${fmtDate(log.date)} · ${log.dayName || ""}`;
    const v = document.createElement("b");
    v.textContent = setsLabel(log.sets) || "feito";
    li.append(d, v);
    table.appendChild(li);
  });
  $("prog-table-card").hidden = recent.length === 0;
  $("prog-empty").hidden = series.length > 0 || recent.length > 0;
}

// ---------- ajustes ----------

function muscleInUse(muscleId) {
  return state.exercises.some(
    (ex) =>
      ex.primaryMuscleId === muscleId ||
      (ex.secondaryMuscleIds || []).includes(muscleId)
  );
}

function renderMusclesManager() {
  const ul = $("muscles-list");
  ul.innerHTML = "";
  state.muscles.forEach((mus, idx) => {
    const li = document.createElement("li");
    li.className = "row-line";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.value = mus.name;
    nameInput.maxLength = 40;
    nameInput.addEventListener("change", () => {
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.value = mus.name;
        return;
      }
      db.renameMuscle(mus.id, name).catch(() => toast("Erro ao renomear."));
    });

    const up = document.createElement("button");
    up.type = "button";
    up.className = "icon-btn";
    up.textContent = "▲";
    up.disabled = idx === 0;
    up.setAttribute("aria-label", "Mover para cima");
    up.addEventListener("click", () =>
      db.swapMuscleOrder(mus, state.muscles[idx - 1]).catch(() => toast("Erro ao reordenar."))
    );

    const down = document.createElement("button");
    down.type = "button";
    down.className = "icon-btn";
    down.textContent = "▼";
    down.disabled = idx === state.muscles.length - 1;
    down.setAttribute("aria-label", "Mover para baixo");
    down.addEventListener("click", () =>
      db.swapMuscleOrder(mus, state.muscles[idx + 1]).catch(() => toast("Erro ao reordenar."))
    );

    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-btn del";
    del.textContent = "✕";
    del.setAttribute("aria-label", "Excluir grupo");
    del.addEventListener("click", () => {
      if (muscleInUse(mus.id)) {
        toast(`"${mus.name}" está em uso por exercícios. Edite-os antes de excluir.`);
        return;
      }
      if (confirm(`Excluir o grupo "${mus.name}"?`)) {
        db.deleteMuscle(mus.id).catch(() => toast("Erro ao excluir."));
      }
    });

    li.append(nameInput, up, down, del);
    ul.appendChild(li);
  });
}

function cardioTypeInUse(typeId) {
  return state.cardio.some((entry) => entry.typeId === typeId);
}

function renderCardioTypesManager() {
  const ul = $("cardio-types-list");
  ul.innerHTML = "";
  state.cardioTypes.forEach((type, idx) => {
    const li = document.createElement("li");
    li.className = "row-line";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.value = type.name;
    nameInput.maxLength = 40;
    const noteInput = document.createElement("input");
    noteInput.type = "text";
    noteInput.className = "cardio-type-note-input";
    noteInput.value = type.note || "";
    noteInput.maxLength = 200;
    noteInput.placeholder = "nota (posição, ajustes…)";

    const save = () => {
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.value = type.name;
        return;
      }
      db.updateCardioType(type.id, { name, note: noteInput.value.trim() })
        .catch(() => toast("Erro ao atualizar tipo."));
    };
    nameInput.addEventListener("change", save);
    noteInput.addEventListener("change", save);

    const fields = document.createElement("div");
    fields.className = "cardio-type-fields";
    fields.append(nameInput, noteInput);

    const up = document.createElement("button");
    up.type = "button";
    up.className = "icon-btn";
    up.textContent = "▲";
    up.disabled = idx === 0;
    up.setAttribute("aria-label", "Mover para cima");
    up.addEventListener("click", () =>
      db.swapCardioTypeOrder(type, state.cardioTypes[idx - 1]).catch(() => toast("Erro ao reordenar."))
    );

    const down = document.createElement("button");
    down.type = "button";
    down.className = "icon-btn";
    down.textContent = "▼";
    down.disabled = idx === state.cardioTypes.length - 1;
    down.setAttribute("aria-label", "Mover para baixo");
    down.addEventListener("click", () =>
      db.swapCardioTypeOrder(type, state.cardioTypes[idx + 1]).catch(() => toast("Erro ao reordenar."))
    );

    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-btn del";
    del.textContent = "✕";
    del.setAttribute("aria-label", "Excluir tipo");
    del.addEventListener("click", () => {
      if (cardioTypeInUse(type.id)) {
        toast(`"${type.name}" está em uso por registros de cardio.`);
        return;
      }
      if (confirm(`Excluir o tipo "${type.name}"?`)) {
        db.deleteCardioType(type.id).catch(() => toast("Erro ao excluir."));
      }
    });

    li.append(fields, up, down, del);
    ul.appendChild(li);
  });
}

// Tapping a non-favorite star makes it the only favorite; tapping the favorite's
// star clears the favorite. Display order and boot selection follow from the
// programs snapshot.
function toggleFavoriteProgram(program) {
  const allIds = state.programs.map((p) => p.id);
  db.setFavoriteProgram(program.favorite === true ? null : program.id, allIds).catch(() =>
    toast("Erro ao salvar favorito.")
  );
}

function renderDaysManager() {
  const manager = $("days-manager");
  manager.innerHTML = "";
  state.programs.forEach((program) => {
    const group = document.createElement("section");
    group.className = "days-manager-group";

    const head = document.createElement("div");
    head.className = "days-manager-head";

    const subtitle = document.createElement("h4");
    subtitle.className = "days-manager-program";
    subtitle.textContent = program.name;

    const isFavorite = program.favorite === true;
    const star = document.createElement("button");
    star.type = "button";
    star.className = "icon-btn fav-btn" + (isFavorite ? " on" : "");
    star.textContent = isFavorite ? "★" : "☆";
    star.setAttribute("aria-label", isFavorite ? "Favorito" : "Marcar como favorito");
    star.setAttribute("aria-pressed", isFavorite ? "true" : "false");
    star.addEventListener("click", () => toggleFavoriteProgram(program));
    head.append(subtitle, star);

    const list = document.createElement("div");
    list.className = "days-manager-list";
    const days = daysOf(program.id);
    const moveDay = (from, to) => {
      const ids = days.map((d) => d.id);
      const [moved] = ids.splice(from, 1);
      ids.splice(to, 0, moved);
      db.setDayOrder(ids).catch(() => toast("Erro ao reordenar."));
    };
    days.forEach((day, idx) => {
      const row = document.createElement("div");
      row.className = "row-line days-manager-row";

      const open = document.createElement("button");
      open.type = "button";
      open.className = "days-manager-open";
      open.addEventListener("click", () => openDaySheet(day.id, { scope: "permanent" }));
      const name = document.createElement("span");
      name.className = "row-name";
      name.textContent = day.name;
      const arrow = document.createElement("span");
      arrow.className = "days-manager-arrow";
      arrow.textContent = "›";
      open.append(name, arrow);

      const up = document.createElement("button");
      up.type = "button";
      up.className = "icon-btn";
      up.textContent = "▲";
      up.disabled = idx === 0;
      up.setAttribute("aria-label", "Mover para cima");
      up.addEventListener("click", () => moveDay(idx, idx - 1));

      const down = document.createElement("button");
      down.type = "button";
      down.className = "icon-btn";
      down.textContent = "▼";
      down.disabled = idx === days.length - 1;
      down.setAttribute("aria-label", "Mover para baixo");
      down.addEventListener("click", () => moveDay(idx, idx + 1));

      row.append(open, up, down);
      list.appendChild(row);
    });

    if (days.length === 0) {
      const empty = document.createElement("p");
      empty.className = "hint days-manager-empty";
      empty.textContent = "Nenhum dia.";
      list.appendChild(empty);
    }

    group.append(head, list);
    manager.appendChild(group);
  });
}

// ---------- backup ----------

function buildBackup() {
  const iso = (t) => (t && typeof t.toDate === "function" ? t.toDate().toISOString() : null);
  return {
    app: "Treino",
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    muscles: state.muscles.map(({ id, name, order }) => ({ id, name, order })),
    cardioTypes: state.cardioTypes.map(({ id, name, note, order }) => ({
      id,
      name,
      note: note || "",
      order,
    })),
    exercises: state.exercises.map((e) => ({
      id: e.id,
      name: e.name,
      primaryMuscleId: e.primaryMuscleId || null,
      secondaryMuscleIds: e.secondaryMuscleIds || [],
      similarIds: e.similarIds || [],
      refWeight: e.refWeight || "",
      note: e.note || "",
      gymRefWeights: e.gymRefWeights || {},
      gymNotes: e.gymNotes || {},
      helpFlag: e.helpFlag === true,
      assisted: e.assisted === true,
      pulley: normalizePulley(e.pulley),
      pulleyTwinId: e.pulleyTwinId || null,
      createdAt: iso(e.createdAt),
      updatedAt: iso(e.updatedAt),
    })),
    programs: state.programs.map(({ id, name, order, favorite }) => ({
      id,
      name,
      order,
      favorite: favorite === true,
    })),
    days: state.days.map(({ id, programId, name, order, entries }) => ({
      id,
      programId,
      name,
      order,
      entries: entries || [],
    })),
    logs: state.logs.map((l) => ({
      id: l.id,
      date: l.date,
      programId: l.programId || null,
      dayId: l.dayId || null,
      exerciseId: l.exerciseId,
      substitutedForId: l.substitutedForId || null,
      exerciseName: l.exerciseName || "",
      dayName: l.dayName || "",
      programName: l.programName || "",
      gym: logGym(l),
      sets: l.sets || [],
    })),
    sessions: state.sessions.map((session) => ({
      id: session.id,
      date: session.date,
      programId: session.programId || null,
      dayId: session.dayId,
      dayName: session.dayName || "",
      programName: session.programName || "",
      gym: logGym(session),
      finishedAt: iso(session.finishedAt),
    })),
    cardio: state.cardio.map((entry) => ({
      id: entry.id,
      date: entry.date,
      typeId: entry.typeId,
      typeName: entry.typeName || "",
      minutes: entry.minutes,
      note: entry.note || "",
    })),
  };
}

async function exportBackup() {
  const data = buildBackup();
  const json = JSON.stringify(data, null, 2);
  const filename = `treino-backup-${data.exportedAt.slice(0, 10)}.json`;

  // iOS standalone: the share sheet ("Salvar em Arquivos") is the reliable
  // path; plain downloads are flaky there. Elsewhere, a regular download.
  const file = new File([json], filename, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (ex) {
      if (ex.name === "AbortError") return; // user closed the sheet
      // fall through to download
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast("Backup exportado.");
}

function importBackupFile(file) {
  file
    .text()
    .then((text) => {
      const data = JSON.parse(text);
      if (!data || !Array.isArray(data.exercises) || !Array.isArray(data.logs)) {
        throw new Error("formato");
      }
      const when = (data.exportedAt || "").slice(0, 10) || "data desconhecida";
      if (
        !confirm(
          `Importar backup de ${when}?\n${data.exercises.length} exercícios e ${data.logs.length} registros de treino serão restaurados. Docs atuais com o mesmo id serão sobrescritos; nada é apagado.`
        )
      ) {
        return;
      }
      db.importBackup(data)
        .then(() => toast("Backup restaurado."))
        .catch(() => toast("Erro ao restaurar o backup."));
    })
    .catch(() => toast("Arquivo de backup inválido."));
}

// ---------- rest timer ----------
// The absolute end time lives in localStorage, so the countdown survives
// reloads and tab switches; the interval just recomputes from Date.now().
// Checking a set auto-starts DEFAULT_REST_SECS. The floating bar stays up for
// the running countdown AND for the finished (blinking) state, and carries its
// own 60/90/120 buttons; the inline preset row on the Treino tab is the
// alternative entry point when no countdown is running.

const TIMER_KEY = "gym:timerEnd";
const DEFAULT_REST_SECS = 90;
let timerInterval = null;
let timerActive = false;
let timerFinished = false;

function startTimer(secs) {
  timerFinished = false;
  $("timer-bar").classList.remove("flash");
  localStorage.setItem(TIMER_KEY, String(Date.now() + secs * 1000));
  runTimer();
}

function clearFinishedTimer() {
  if (!timerFinished) return;
  timerFinished = false;
  $("timer-bar").classList.remove("flash");
  updateTimerVisibility();
}

function cancelTimer() {
  localStorage.removeItem(TIMER_KEY);
  clearInterval(timerInterval);
  timerInterval = null;
  timerActive = false;
  timerFinished = false;
  $("timer-bar").classList.remove("flash");
  updateTimerVisibility();
}

function runTimer() {
  timerActive = true;
  updateTimerVisibility();
  clearInterval(timerInterval);
  const tick = () => {
    const end = Number(localStorage.getItem(TIMER_KEY) || 0);
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    $("timer-display").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    if (left <= 0) {
      clearInterval(timerInterval);
      timerInterval = null;
      localStorage.removeItem(TIMER_KEY);
      timerActive = false;
      timerFinished = true;
      $("timer-bar").classList.add("flash");
      updateTimerVisibility();
    }
  };
  tick();
  timerInterval = setInterval(tick, 250);
}

// The bar shows for an active or finished countdown, only on the Treino tab.
function updateTimerVisibility() {
  $("timer-bar").hidden = (!timerActive && !timerFinished) || state.tab !== "treino";
}

// ---------- snapshot handlers ----------

const REFWEIGHT_MIGRATION_KEY = "gym:migrate-refweight-v6";
const NOTE_DASH_FIX_KEY = "gym:fix-note-dash-v6-3";
const SMITH_SEED_KEY = "gym:seed-smith-v6";
const CARDIO_BIKES_KEY = "gym:cardio-bikes-v6-1";
const FINISH_BACKFILL_KEY = "gym:session-backfill-v6-5";
const MUSCLE_REVIEW_KEY = "gym:muscle-review-v7-2";
const MUSCLE_TAXONOMY_KEY = "gym:muscle-taxonomy-v7-3";
const PROG3X_KEY = "gym:prog3x-v7-4";
const PROG4X_KEY = "gym:prog4x-v7-6";
const UL4X_TECH_KEY = "gym:ul4x-tech-v8-0";
const MUSCLES_V81_KEY = "gym:muscles-v8-1";
const BACKFILL_1004_KEY = "gym:backfill-1004-v7-7";
const MOVE_LOWER_1101_KEY = "gym:move-lower-1101-v7-9";
const FINISH_BACKFILL_DATES = ["2026-09-05"];
const MUSCLE_TAXONOMY = [
  ["mus-peito", "Peito"],
  ["mus-ombro-anterior", "Ombro anterior"],
  ["mus-ombro-lateral", "Ombro lateral"],
  ["mus-ombro-posterior", "Ombro posterior"],
  ["mus-dorsais", "Dorsais"],
  ["mus-costas-superiores", "Costas superiores"],
  ["mus-biceps", "Bíceps"],
  ["mus-triceps", "Tríceps"],
  ["mus-antebraco", "Antebraço"],
  ["mus-quadriceps", "Quadríceps"],
  ["mus-posterior", "Posterior de coxa"],
  ["mus-gluteos", "Glúteos"],
  ["mus-panturrilha", "Panturrilha"],
  ["mus-abdomen", "Abdômen"],
  ["mus-lombar", "Lombar (eretores)"],
  ["mus-adutores", "Adutores/Abdutores"],
].map(([id, name], order) => ({ id, name, order }));
const MUSCLE_TAXONOMY_DELETIONS = ["mus-ombros", "mus-costas", "mus-trapezio"];
const MUSCLE_TAXONOMY_CORRECTIONS = [
  ["ex-supino_maquina", "mus-peito", ["mus-ombro-anterior", "mus-triceps"]],
  ["ex-supino_inclinado_halteres", "mus-peito", ["mus-ombro-anterior", "mus-triceps"]],
  ["fLUBCdfEvnJrwimwXUfG", "mus-peito", ["mus-triceps"]],
  ["ex-crucifixo_maquina", "mus-peito", ["mus-ombro-anterior"]],
  ["ex-desenvolvimento_ombros_maquina", "mus-ombro-anterior", ["mus-ombro-lateral", "mus-triceps"]],
  ["ex-elevacao_lateral_unilateral_polia", "mus-ombro-lateral", []],
  ["vfXcO0ys5my91L1gGg3c", "mus-ombro-lateral", []],
  ["ex-face_pull", "mus-ombro-posterior", ["mus-costas-superiores"]],
  ["ex-puxada_alta_maquina", "mus-dorsais", ["mus-biceps"]],
  ["wUvgBaVruroejSdT6qJy", "mus-dorsais", ["mus-biceps"]],
  ["ex-remada_fechada_unilateral_maquina", "mus-dorsais", ["mus-biceps", "mus-costas-superiores"]],
  ["ex-remada_alta_articulada_maquina", "mus-costas-superiores", ["mus-ombro-posterior", "mus-biceps"]],
  ["ex-biceps_maquina", "mus-biceps", ["mus-antebraco"]],
  ["ex-biceps_scott_unilateral_halter", "mus-biceps", ["mus-antebraco"]],
  ["ex-triceps_pushdown", "mus-triceps", []],
  ["qIWbCS3Tz8B249g7OMH5", "mus-triceps", []],
  ["ex-triceps_frances_unilateral_halter", "mus-triceps", []],
  ["ex-triceps_testa_polia", "mus-triceps", []],
  ["ex-agachamento_pendulo", "mus-quadriceps", ["mus-gluteos", "mus-adutores"]],
  ["ex-agachamento-smith", "mus-quadriceps", ["mus-gluteos", "mus-adutores"]],
  ["ex-agachamento_bulgaro", "mus-quadriceps", ["mus-gluteos"]],
  ["ex-leg_press_45", "mus-quadriceps", ["mus-gluteos", "mus-adutores"]],
  ["faPCuEBTOUqy3pbFVlhd", "mus-quadriceps", ["mus-gluteos", "mus-adutores"]],
  ["ex-cadeira_extensora", "mus-quadriceps", []],
  ["ex-cadeira_flexora_bilateral", "mus-posterior", []],
  ["ex-cadeira_flexora_unilateral", "mus-posterior", []],
  ["ex-rdl_stiff", "mus-posterior", ["mus-gluteos", "mus-lombar"]],
  ["ex-hip_thrust", "mus-gluteos", ["mus-posterior"]],
  ["ex-abdutora_maquina", "mus-gluteos", []],
  ["ex-panturrilha_smith", "mus-panturrilha", []],
  ["ex-panturrilha_leg_press", "mus-panturrilha", []],
  ["RaGL7etCaIjoUIA0tVje", "mus-panturrilha", []],
  ["ex-abdominal_maquina", "mus-abdomen", []],
];
let refWeightMigrationStarted = false;
let noteDashFixStarted = false;
let smithSeedStarted = false;
let cardioBikesStarted = false;
let finishBackfillStarted = false;
let muscleTaxonomyStarted = false;
let prog3xStarted = false;
let prog4xStarted = false;
let ul4xTechStarted = false;
let muscles81Started = false;
let backfill1004Started = false;
let moveLower1101Started = false;
let moveLower1101Settled = false;
let muscleSnapshotReady = false;
let exerciseSnapshotReady = false;
let daysSnapshotReady = false;
let programsSnapshotReady = false;
let logsSnapshotReady = false;
let sessionsSnapshotReady = false;
let favoriteAppliedOnBoot = false;

async function migrateRefWeights(exercises) {
  if (refWeightMigrationStarted || localStorage.getItem(REFWEIGHT_MIGRATION_KEY)) return;
  refWeightMigrationStarted = true;
  // a leading minus is the sign of an assisted (counterweight) reference
  const numericOnly = /^[-−]?\d+(?:[.,]\d+)?$/;
  const writes = [];

  exercises.forEach((ex) => {
    const oldRef = String(ex.refWeight || "").trim();
    if (!oldRef || numericOnly.test(oldRef)) return;

    const match = oldRef.match(/\d+(?:[.,]\d+)?/);
    const refWeight = match ? match[0].replace(",", ".") : "";
    // drop a leftover unit right after the number ("12 kg cada" -> "cada")
    const remainder = (match ? oldRef.replace(match[0], "") : oldRef)
      .replace(/^\s*kg\b\.?/i, "")
      .trim();
    const oldNote = String(ex.note || "").trim();
    const note = remainder ? [oldNote, remainder].filter(Boolean).join("\n") : oldNote;
    if (refWeight === oldRef && note === oldNote) return;

    writes.push(db.updateExercise(ex.id, {
      name: ex.name,
      primaryMuscleId: ex.primaryMuscleId,
      secondaryMuscleIds: ex.secondaryMuscleIds || [],
      similarIds: ex.similarIds || [],
      refWeight,
      note,
    }));
  });

  try {
    await Promise.all(writes);
    localStorage.setItem(REFWEIGHT_MIGRATION_KEY, "1");
  } catch {
    toast("Erro ao atualizar pesos de referência.");
  }
}

async function fixNoteDashes(exercises) {
  if (noteDashFixStarted || localStorage.getItem(NOTE_DASH_FIX_KEY)) return;
  noteDashFixStarted = true;
  const writes = [];

  exercises.forEach((ex) => {
    const oldNote = String(ex.note || "");
    const note = oldNote
      .split("\n")
      .map((line) => line.replace(/^\s*[-–—]\s*(?=\d)/, ""))
      .join("\n");
    if (note === oldNote) return;

    writes.push(db.updateExercise(ex.id, {
      name: ex.name,
      primaryMuscleId: ex.primaryMuscleId,
      secondaryMuscleIds: ex.secondaryMuscleIds || [],
      similarIds: ex.similarIds || [],
      refWeight: ex.refWeight,
      note,
    }));
  });

  try {
    await Promise.all(writes);
    localStorage.setItem(NOTE_DASH_FIX_KEY, "1");
  } catch {
    toast("Erro ao corrigir notas.");
  }
}

async function seedSmithExercise(exercises) {
  if (smithSeedStarted || localStorage.getItem(SMITH_SEED_KEY)) return;
  smithSeedStarted = true;
  if (exercises.some((ex) => ex.id === "ex-agachamento-smith")) {
    localStorage.setItem(SMITH_SEED_KEY, "1");
    return;
  }
  try {
    await db.createExerciseWithId("ex-agachamento-smith", {
      name: "Agachamento smith",
      primaryMuscleId: "mus-quadriceps",
      secondaryMuscleIds: ["mus-gluteos", "mus-adutores"],
      refWeight: "",
      note: "",
    });
    localStorage.setItem(SMITH_SEED_KEY, "1");
  } catch {
    toast("Erro ao adicionar Agachamento smith.");
  }
}

async function upsertCardioBikes(types) {
  if (cardioBikesStarted || localStorage.getItem(CARDIO_BIKES_KEY)) return;
  cardioBikesStarted = true;
  const orders = {
    "ct-eliptico": 2,
    "ct-esteira": 3,
    "ct-escada": 4,
    "ct-corrida": 5,
    "ct-remo": 6,
    "ct-outro": 7,
  };
  const typeWrites = [
    {
      id: "ct-bike",
      name: "Bike s/ suporte",
      note: "banco ruim · pos. 13, banco pos. 4",
      order: 0,
    },
    { id: "ct-bike-suporte", name: "Bike c/ suporte", note: "pos. 25", order: 1 },
    ...types
      .filter((type) => Object.hasOwn(orders, type.id))
      .map((type) => ({ id: type.id, order: orders[type.id] })),
  ];

  try {
    await db.upsertCardioTypes(typeWrites);
    await Promise.all([
      db.createCardioWithId("backfill-2026-09-02-bike", {
        date: "2026-09-02",
        typeId: "ct-bike",
        typeName: "Bike s/ suporte",
        minutes: 20,
        note: "dificuldade 8",
      }),
      db.createCardioWithId("backfill-2026-09-03-eliptico", {
        date: "2026-09-03",
        typeId: "ct-eliptico",
        typeName: "Elíptico",
        minutes: 30,
        note: "dificuldade 8",
      }),
    ]);
    localStorage.setItem(CARDIO_BIKES_KEY, "1");
  } catch {
    toast("Erro ao atualizar tipos e registros de cardio.");
  }
}

async function applyMuscleTaxonomy() {
  if (muscleTaxonomyStarted || localStorage.getItem(MUSCLE_TAXONOMY_KEY)) return;
  if (!muscleSnapshotReady || !exerciseSnapshotReady) return;
  muscleTaxonomyStarted = true;
  const corrections = MUSCLE_TAXONOMY_CORRECTIONS
    .filter(([id]) => state.exercisesById.has(id))
    .map(([id, primaryMuscleId, secondaryMuscleIds]) => ({
      id,
      primaryMuscleId,
      secondaryMuscleIds,
    }));

  try {
    await db.migrateMuscleTaxonomy({
      muscles: MUSCLE_TAXONOMY,
      corrections,
      deleteIds: MUSCLE_TAXONOMY_DELETIONS,
    });
    localStorage.setItem(MUSCLE_TAXONOMY_KEY, "1");
    localStorage.setItem(MUSCLE_REVIEW_KEY, "1");
  } catch {
    muscleTaxonomyStarted = false;
    toast("Erro ao atualizar a taxonomia muscular.");
  }
}

async function applyProg3xMigration() {
  const isDebug = location.hash === "#debug";
  if (prog3xStarted || (!isDebug && localStorage.getItem(PROG3X_KEY))) return;
  if (!muscleSnapshotReady || !exerciseSnapshotReady || !daysSnapshotReady) return;
  prog3xStarted = true;

  const { creates, entriesByDay, errors } = resolveProg3xEntries(
    state.exercises,
    state.muscles
  );
  if (errors.length > 0) {
    console.error("Migração do programa 3x não aplicada:", errors);
    prog3xStarted = false;
    toast(`Erro no programa 3x: ${errors[0]}`);
    return;
  }

  const musclesByName = new Map(
    state.muscles.map((muscle) => [normalize(muscle.name), muscle.id])
  );
  const exerciseCreates = creates.map((exercise) => ({
    id: exercise.id,
    name: exercise.name,
    primaryMuscleId: musclesByName.get(normalize(exercise.primaryMuscleName)),
    secondaryMuscleIds: exercise.secondaryMuscleNames.map((name) =>
      musclesByName.get(normalize(name))
    ),
  }));
  const existingDayIds = new Set(state.days.map((day) => day.id));
  const dayUpdates = Object.entries(entriesByDay)
    .filter(([dayId]) => existingDayIds.has(dayId))
    .map(([dayId, entries]) => ({ dayId, entries }));

  try {
    await db.applyProgram3x({ creates: exerciseCreates, dayUpdates });
    if (location.hash !== "#debug") localStorage.setItem(PROG3X_KEY, "1");
    toast("Programa 3x atualizado.");
  } catch (error) {
    console.error("Erro na migração do programa 3x:", error);
    prog3xStarted = false;
    toast("Erro ao atualizar o programa 3x.");
  }
}

// v7.6: creates the "Upper Lower 4x" program (4 days, a few new exercises) and
// makes it the only favorite, all in one batch. Resolves everything first and
// aborts with a toast on the first error. Skipped when the program already
// exists, so owner edits survive a lost flag (other device, cleared storage).
async function applyProg4xMigration() {
  const isDebug = location.hash === "#debug";
  if (prog4xStarted || (!isDebug && localStorage.getItem(PROG4X_KEY))) return;
  if (!muscleSnapshotReady || !exerciseSnapshotReady || !daysSnapshotReady || !programsSnapshotReady) {
    return;
  }
  prog4xStarted = true;

  if (state.programs.some((program) => program.id === PROG4X_PROGRAM_ID)) {
    if (!isDebug) localStorage.setItem(PROG4X_KEY, "1");
    return;
  }

  const { creates, days, errors } = resolveProg4x(state.exercises, state.muscles);
  if (errors.length > 0) {
    console.error("Migração do programa 4x não aplicada:", errors);
    prog4xStarted = false;
    toast(`Erro no programa 4x: ${errors[0]}`);
    return;
  }

  const maxOrder = state.programs.reduce((max, program) => Math.max(max, program.order ?? 0), -1);
  try {
    await db.createProgram4x({
      creates,
      program: { id: PROG4X_PROGRAM_ID, name: PROG4X_PROGRAM_NAME, order: maxOrder + 1 },
      days,
      otherProgramIds: state.programs.map((program) => program.id),
    });
    if (!isDebug) localStorage.setItem(PROG4X_KEY, "1");
    selectProgram(PROG4X_PROGRAM_ID);
    toast("Programa Upper Lower 4x criado.");
  } catch (error) {
    console.error("Erro na migração do programa 4x:", error);
    prog4xStarted = false;
    toast("Erro ao criar o programa 4x.");
  }
}

// v8.0: applies the agreed techniques (drop set, rest-pause, bi-sets) to the
// "Upper Lower 4x" days in ONE batch. Silent when the program (or a day) is not
// there yet: it simply retries on the next snapshot. Entries that already carry
// technique / supersetWithNext / techNote are never touched (resolver rule).
// Runs in #debug too, without persisting the flag.
async function applyUl4xTechMigration() {
  const isDebug = location.hash === "#debug";
  if (ul4xTechStarted || (!isDebug && localStorage.getItem(UL4X_TECH_KEY))) return;
  if (!exerciseSnapshotReady || !daysSnapshotReady || !programsSnapshotReady) return;
  if (!state.programs.some((program) => program.id === PROG4X_PROGRAM_ID)) return;
  const ul4xDays = state.days.filter((day) => day.programId === PROG4X_PROGRAM_ID);
  if (ul4xDays.length === 0) return;
  ul4xTechStarted = true;

  const { updates } = resolveUl4xTechniques(ul4xDays, state.exercisesById);
  try {
    if (updates.length > 0) await db.applyUl4xTechniques({ updates });
    if (!isDebug) localStorage.setItem(UL4X_TECH_KEY, "1");
    if (updates.length > 0) toast("Técnicas aplicadas ao Upper Lower 4x.");
  } catch (error) {
    console.error("Erro na migração das técnicas do 4x:", error);
    ul4xTechStarted = false;
  }
}

// v8.1: one-time muscle review (primary/secondary muscles of 14 exercises, plus
// deleting "Y raise" and the empty duplicate "Rosca martelo com halteres") in ONE
// batch. Waits for exercises, days and logs; an empty logs snapshot (cold cache)
// neither decides the duplicate's deletion nor burns the flag. The flag is set
// AFTER the commit is queued (offline it only resolves on server ack). In #debug
// the flag is neither read nor persisted, and a no-op run does not latch, so a
// backup imported afterwards is still picked up by the next snapshot.
async function applyMuscles81Migration() {
  const isDebug = location.hash === "#debug";
  if (muscles81Started || (!isDebug && localStorage.getItem(MUSCLES_V81_KEY))) return;
  if (!exerciseSnapshotReady || !daysSnapshotReady || !logsSnapshotReady) return;
  if (state.logs.length === 0 || state.exercises.length === 0) return;

  const plan = resolveMuscleReview(state.exercises, state.days, state.logs);
  plan.skipped.forEach((item) => console.warn("Revisão de músculos: pulado", item));
  const changed = plan.updates.length + plan.deletes.length + plan.similarSwaps.length > 0;
  if (!changed) {
    if (!isDebug) localStorage.setItem(MUSCLES_V81_KEY, "1");
    return;
  }
  muscles81Started = true; // in-flight guard (the fakedb emits synchronously, re-entering this function)
  try {
    const commit = db.applyMuscleReview(plan);
    if (!isDebug) localStorage.setItem(MUSCLES_V81_KEY, "1");
    await commit;
    toast("Músculos dos exercícios revisados");
    if (isDebug) {
      // #debug re-evaluates (idempotent): picks up a backup imported later and
      // snapshots that arrived while the guard was up.
      muscles81Started = false;
      applyMuscles81Migration();
    }
  } catch (error) {
    console.error("Erro na revisão de músculos:", error);
    if (!isDebug) localStorage.removeItem(MUSCLES_V81_KEY);
    muscles81Started = false; // retry on the next snapshot
  }
}

// v7.7: one-time backfill of the 2026-10-04 workout that never reached
// Firestore (the owner did not press "Finalizar treino"). Waits for every
// snapshot it reads, resolves everything first and aborts with a toast on the
// first error. Existing logs/sessions are never overwritten, so a lost flag
// (other device, cleared storage) is harmless. Runs in #debug too, without
// persisting the flag.
async function applyBackfill1004() {
  const isDebug = location.hash === "#debug";
  if (backfill1004Started || (!isDebug && localStorage.getItem(BACKFILL_1004_KEY))) return;
  if (
    !exerciseSnapshotReady || !programsSnapshotReady || !daysSnapshotReady ||
    !logsSnapshotReady || !sessionsSnapshotReady
  ) {
    return;
  }
  backfill1004Started = true;

  const { logs, session, refWeightUpdates, errors } = resolveWorkoutBackfill(
    BACKFILL_2026_10_04,
    {
      exercises: state.exercises,
      programs: state.programs,
      days: state.days,
      logs: state.logs,
      sessions: state.sessions,
    }
  );
  if (errors.length > 0) {
    console.error("Lançamento do treino de 04/10 não aplicado:", errors);
    backfill1004Started = false;
    toast(`Erro no treino de 04/10: ${errors[0]}`);
    return;
  }
  if (logs.length === 0 && !session) {
    if (!isDebug) localStorage.setItem(BACKFILL_1004_KEY, "1");
    return;
  }

  try {
    await db.backfillWorkout({ logs, session, refWeightUpdates });
    if (!isDebug) localStorage.setItem(BACKFILL_1004_KEY, "1");
    toast("Treino de 04/10 lançado.");
  } catch (error) {
    console.error("Erro ao lançar o treino de 04/10:", error);
    backfill1004Started = false;
    toast("Erro ao lançar o treino de 04/10.");
  }
}

// v7.9: one-time fix of the Lower workout recorded under 2026-11-01 that was
// actually done on 2026-10-31. Moves only the Lower logs/session (new docs with
// the date changed, old ones deleted, one batch); Upper is never touched.
// Collisions or several Lower days abort with a toast and no writes. Also drops
// the local Lower draft of 2026-11-01 in every non-error outcome. Runs in
// #debug too, without reading or persisting the flag. moveLower1101Settled
// tells later code the migration is over (set before the commit await so
// offline never blocks the recovery pop-up; also no match, flag set, error).
// The flag is not persisted on a no-match with a fully empty logs cache.
async function applyMoveLower1101() {
  const isDebug = location.hash === "#debug";
  if (moveLower1101Started) return;
  if (!isDebug && localStorage.getItem(MOVE_LOWER_1101_KEY)) {
    moveLower1101Started = true;
    moveLower1101Settled = true;
    maybePromptRecovery();
    return;
  }
  if (!daysSnapshotReady || !logsSnapshotReady || !sessionsSnapshotReady) return;
  moveLower1101Started = true;

  const fromDate = "2026-11-01";
  const { logs, sessions, dayIds, errors } = resolveDateMove(state.logs, state.sessions, {
    fromDate,
    toDate: "2026-10-31",
    dayNamePrefix: "Lower",
  });
  if (errors.length > 0) {
    console.error("Movimento do treino Lower não aplicado:", errors);
    moveLower1101Settled = true;
    toast(`Erro ao mover o treino Lower: ${errors[0]}`);
    maybePromptRecovery();
    return;
  }

  const clearLowerDrafts = () => {
    const lowerDayIds = new Set(dayIds);
    state.days.forEach((day) => {
      if (String(day.name || "").trim().toLowerCase().startsWith("lower")) lowerDayIds.add(day.id);
    });
    let changed = false;
    lowerDayIds.forEach((dayId) => {
      const key = `${fromDate}|${dayId}`;
      if (key in drafts) {
        delete drafts[key];
        changed = true;
      }
    });
    if (changed) saveDrafts();
    renderTreino();
    maybePromptRecovery();
  };

  if (logs.length === 0 && sessions.length === 0) {
    // An entirely empty logs snapshot means a cold/evicted cache, not "nothing
    // to move": do not burn the flag, the next load must look again.
    if (!isDebug && state.logs.length > 0) localStorage.setItem(MOVE_LOWER_1101_KEY, "1");
    moveLower1101Settled = true;
    clearLowerDrafts();
    return;
  }

  try {
    // Settle BEFORE the await: offline, batch.commit() only resolves once the
    // server acknowledges, and the recovery pop-up must not wait for that.
    moveLower1101Settled = true;
    clearLowerDrafts();
    await db.moveWorkoutDate({ logs, sessions });
    if (!isDebug) localStorage.setItem(MOVE_LOWER_1101_KEY, "1");
    toast("Treino Lower movido para 31/10.");
  } catch (error) {
    console.error("Erro ao mover o treino Lower:", error);
    moveLower1101Started = false; // allow retry on the next snapshot
    toast("Erro ao mover o treino Lower.");
  }
}

// Sessions finished before v6.5 left no record: "Finalizar treino" used to
// write nothing, so a day trained with one exercise left over never got its
// check. Marks those days as finished from the logs they do have, so the id
// is resolved at runtime and never goes stale.
async function backfillFinishedSessions(logs) {
  if (finishBackfillStarted || localStorage.getItem(FINISH_BACKFILL_KEY)) return;
  const dated = logs.filter((log) => FINISH_BACKFILL_DATES.includes(log.date) && log.dayId);
  if (dated.length === 0) return; // logs not in yet; the next snapshot retries
  finishBackfillStarted = true;

  const byDay = new Map();
  dated.forEach((log) => {
    const key = `${log.date}|${log.dayId}`;
    if (!byDay.has(key)) byDay.set(key, log);
  });

  try {
    await Promise.all([...byDay.values()].map((log) => db.finishSession({
      date: log.date,
      programId: log.programId || null,
      dayId: log.dayId,
      dayName: log.dayName || "",
      programName: log.programName || "",
      gym: logGym(log),
    })));
    localStorage.setItem(FINISH_BACKFILL_KEY, "1");
  } catch {
    finishBackfillStarted = false; // let the next snapshot try again
  }
}

function onMuscles(muscles) {
  if (muscles.length === 0 && !state.seededMuscles) {
    state.seededMuscles = true;
    db.seedMuscles().catch(() => {});
    return;
  }
  state.muscles = sortByOrder(muscles);
  muscleSnapshotReady = true;
  applyMuscleTaxonomy();
  applyProg3xMigration();
  applyProg4xMigration();
  renderMuscleFilter();
  renderMusclesManager();
  renderExercises();
  renderTreino();
  renderSeries();
}

function onExercises(exercises) {
  if (exercises.length === 0 && !state.seededExercises) {
    state.seededExercises = true;
    db.seedExercises().catch(() => toast("Erro ao criar exercícios iniciais."));
    return;
  }
  state.exercises = exercises;
  state.exercisesById = new Map(exercises.map((e) => [e.id, e]));
  exerciseSnapshotReady = true;
  migrateRefWeights(exercises);
  fixNoteDashes(exercises);
  seedSmithExercise(exercises);
  applyMuscleTaxonomy();
  applyProg3xMigration();
  applyProg4xMigration();
  applyUl4xTechMigration();
  applyMuscles81Migration();
  applyBackfill1004();
  applyMoveLower1101();
  renderExercises();
  renderTreino();
  renderSeries();
  if (state.histView === "cargas") renderCargas();
  maybePromptRecovery();
}

function onPrograms(programs) {
  if (programs.length === 0 && !state.seededPrograms) {
    state.seededPrograms = true;
    db.seedPrograms().catch(() => toast("Erro ao criar programas iniciais."));
    return;
  }
  state.programs = sortProgramsFavoriteFirst(programs);
  programsSnapshotReady = true;
  applyFavoriteOnBoot();
  applyProg4xMigration();
  applyUl4xTechMigration();
  applyMuscles81Migration();
  applyBackfill1004();
  applyMoveLower1101();
  renderProgramsList();
  renderDaysManager();
  renderTreino();
  maybePromptRecovery();
}

function onDays(days) {
  state.days = days;
  daysSnapshotReady = true;
  applyFavoriteOnBoot();
  applyProg3xMigration();
  applyProg4xMigration();
  applyUl4xTechMigration();
  applyMuscles81Migration();
  applyBackfill1004();
  applyMoveLower1101();
  renderProgramsList();
  renderDaysManager();
  renderTreino();
  maybePromptRecovery();
}

function onLogs(logs) {
  state.logs = logs;
  state.logsById = new Map(logs.map((l) => [l.id, l]));
  logsSnapshotReady = true;
  backfillFinishedSessions(logs);
  applyMuscles81Migration();
  applyBackfill1004();
  applyMoveLower1101();
  renderTreino();
  renderExercises();
  renderHist();
  renderSeries();
  if (!$("sheet-exlog").hidden) renderExerciseLog();
  maybePromptRecovery();
}

let pendingFinishToastId = null;
let pendingFinishSkippedCount = 0;
let pendingFinishRecoveryDate = null; // set when the pending finish is a recovered workout

function showCompletedCycle(program, progress) {
  // The progression question is open (stacked on top): hold the celebration
  // until it closes, otherwise it would open hidden underneath.
  if (!$("sheet-progression").hidden) {
    deferredCycle = { program, progress };
    return;
  }
  $("cycle-sub").textContent =
    `Você concluiu os ${progress.total} treinos de ${program.name}.`;
  const list = $("cycle-list");
  list.innerHTML = "";
  progress.completed.days.forEach((day) => {
    const li = document.createElement("li");
    li.className = "row-line";
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = day.dayName;
    const date = document.createElement("span");
    date.className = "row-sub";
    date.textContent = fmtDate(day.date);
    li.append(name, date);
    list.appendChild(li);
  });
  openSheet("sheet-cycle");
}

function onSessions(sessions) {
  state.sessions = sessions;
  sessionsSnapshotReady = true;
  applyBackfill1004();
  applyMoveLower1101();
  renderTreino();
  queueMicrotask(() => {
    if (state.sessions !== sessions) return;
    const program = currentProgram();
    const progress = cycleProgress(state.programId, daysOf(state.programId), sessions);
    const completed = progress.completed;
    const guardKey = `gym:cycle-celebrated:${state.programId}`;
    const shouldCelebrate =
      !!program && !!completed && localStorage.getItem(guardKey) !== completed.key;
    if (shouldCelebrate) {
      localStorage.setItem(guardKey, completed.key);
      showCompletedCycle(program, progress);
    }

    if (pendingFinishToastId && sessions.some((session) => session.id === pendingFinishToastId)) {
      const skipped = pendingFinishSkippedCount;
      const recoveredDate = pendingFinishRecoveryDate;
      pendingFinishToastId = null;
      pendingFinishSkippedCount = 0;
      pendingFinishRecoveryDate = null;
      if (skipped > 0) {
        toast(skipped === 1
          ? "Treino registrado; substituto removido ignorado."
          : `Treino registrado; ${skipped} substitutos removidos ignorados.`);
      } else if (!shouldCelebrate && $("sheet-progression").hidden) {
        // (skipped while the progression question is open: the toast would sit on top of it)
        toast(recoveredDate
          ? `Treino de ${fmtDate(recoveredDate)} registrado.`
          : "Treino registrado. Bom descanso!");
      }
    }
    // After any cycle sheet that just opened: the pop-up waits for it.
    maybePromptRecovery();
  });
}

function onCardioTypes(types) {
  if (types.length === 0 && !state.seededCardioTypes) {
    state.seededCardioTypes = true;
    db.seedCardioTypes().catch(() => toast("Erro ao criar tipos de cardio iniciais."));
    return;
  }
  state.cardioTypes = sortByOrder(types);
  upsertCardioBikes(types);
  renderCardioTypesManager();
}

function onCardio(cardio) {
  state.cardio = cardio;
  renderCardioTypesManager();
  renderHist();
}

// ---------- tabs ----------

function switchTab(tab) {
  if (tab !== "treino" && state.reorderMode) {
    state.reorderMode = false;
    renderTreino();
  }
  state.tab = tab;
  document.querySelectorAll(".tab").forEach((s) => (s.hidden = s.id !== `tab-${tab}`));
  document.querySelectorAll(".tabbtn").forEach((b) =>
    b.classList.toggle("active", b.dataset.tab === tab)
  );
  if (tab === "series") renderSeries();
  if (tab === "historico") scrollChartsToEnd($("tab-historico"));
  updateTimerVisibility();
  window.scrollTo(0, 0);
}

// ---------- auth + boot ----------

function hideBootSplash() {
  const splash = $("boot-splash");
  if (!splash || splash.hidden || splash.classList.contains("is-hiding")) return;
  splash.classList.add("is-hiding");
  const finish = () => {
    splash.hidden = true;
  };
  splash.addEventListener("transitionend", finish, { once: true });
  window.setTimeout(finish, 220);
}

function showLogin() {
  hideBootSplash();
  $("screen-login").hidden = false;
  $("app-shell").hidden = true;
}

function showApp() {
  hideBootSplash();
  $("screen-login").hidden = true;
  $("app-shell").hidden = false;
  startListeners();
}

function startListeners() {
  if (state.listenersStarted) return;
  state.listenersStarted = true;
  const err = () => toast("Erro de conexão com o banco.");
  db.listenMuscles(onMuscles, err);
  db.listenExercises(onExercises, err);
  db.listenPrograms(onPrograms, err);
  db.listenDays(onDays, err);
  db.listenLogs(onLogs, err);
  db.listenSessions(onSessions, err);
  db.listenCardioTypes(onCardioTypes, err);
  db.listenCardio(onCardio, err);
}

const LOGIN_ERRORS = {
  "auth/invalid-email": "E-mail inválido.",
  "auth/user-not-found": "E-mail ou senha incorretos.",
  "auth/wrong-password": "E-mail ou senha incorretos.",
  "auth/invalid-credential": "E-mail ou senha incorretos.",
  "auth/too-many-requests": "Muitas tentativas. Aguarde um pouco.",
  "auth/network-request-failed": "Sem conexão. Tente novamente.",
};

async function handleLogin(e) {
  e.preventDefault();
  const btn = $("btn-login");
  const errEl = $("login-error");
  errEl.hidden = true;
  btn.disabled = true;
  btn.textContent = "Entrando…";
  try {
    await db.login($("login-email").value.trim(), $("login-password").value);
    // watchAuth flips the screens.
  } catch (ex) {
    errEl.textContent = LOGIN_ERRORS[ex.code] || "Não foi possível entrar. Tente novamente.";
    errEl.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrar";
  }
}

// ---------- offline indicator ----------

function updateOnline() {
  $("offline-banner").hidden = navigator.onLine;
}

function wireVisualViewportBars() {
  const viewport = window.visualViewport;
  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!viewport || !isIOS) return;

  let frame = 0;
  let settleTimer = 0;
  const update = () => {
    frame = 0;
    const bottom = Math.max(
      0,
      document.documentElement.clientHeight - viewport.height - viewport.offsetTop
    );
    document.documentElement.style.setProperty("--visual-viewport-bottom", `${Math.round(bottom)}px`);
  };
  const queueUpdate = () => {
    window.cancelAnimationFrame(frame);
    window.clearTimeout(settleTimer);
    frame = window.requestAnimationFrame(update);
    settleTimer = window.setTimeout(update, 80);
  };

  viewport.addEventListener("resize", queueUpdate);
  viewport.addEventListener("scroll", queueUpdate);
  document.addEventListener("focusout", (e) => {
    if (!e.target.matches("input, textarea, select")) return;
    window.setTimeout(queueUpdate, 300);
  });
  queueUpdate();
}

// ---------- wiring ----------

function wire() {
  wireVisualViewportBars();

  // login
  $("login-form").addEventListener("submit", handleLogin);

  // tabs
  document.querySelectorAll(".tabbtn").forEach((b) =>
    b.addEventListener("click", () => switchTab(b.dataset.tab))
  );

  // treino
  $("program-select").addEventListener("change", (e) => {
    state.reorderMode = false;
    state.programId = e.target.value;
    state.seriesCycleOffset = 0; // Séries > Ciclo opens on the newest cycle of the new program
    localStorage.setItem("gym:program", state.programId);
    state.dayId = null; // re-picked in selectDefaults
    renderTreino();
  });
  $("btn-programs").addEventListener("click", () => {
    renderProgramsList();
    openSheet("sheet-programs");
  });
  $("btn-edit-day").addEventListener("click", () => {
    if (state.dayId) openDaySheet(state.dayId, { scope: "today" });
  });
  $("btn-reorder").addEventListener("click", () => {
    state.reorderMode = !state.reorderMode;
    renderTreino();
  });
  $("btn-finish-workout").addEventListener("click", toggleWorkout);
  $("btn-finish-confirm").addEventListener("click", reviewAndFinishWorkout);
  $("btn-finish-check-back").addEventListener("click", () => {
    $("sheet-finish-check").hidden = true;
    pendingFinishTarget = null;
  });
  $("btn-finish-check-confirm").addEventListener("click", () => {
    $("sheet-finish-check").hidden = true;
    const target = pendingFinishTarget;
    pendingFinishTarget = null;
    confirmFinishWorkout(target);
  });
  $("btn-recover-register").addEventListener("click", registerRecovery);
  $("btn-recover-discard").addEventListener("click", discardRecovery);
  $("btn-finish-reopen").addEventListener("click", unfinishWorkout);
  $("btn-progression-keep").addEventListener("click", closeSheets);
  $("btn-progression-apply").addEventListener("click", applyProgression);
  $("btn-add-cardio").addEventListener("click", openCardioSheet);
  $("cardio-type").addEventListener("change", updateCardioTypeNote);
  $("cardio-form").addEventListener("submit", submitCardio);
  $("detail-form").addEventListener("submit", submitDetailForm);
  $("detail-substitute-select").addEventListener("change", (e) => {
    if (e.target.value) chooseSubstituteToday(e.target.value);
  });
  $("btn-detail-substitute-undo").addEventListener("click", restoreOriginalToday);
  $("program-add-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("program-add-name").value.trim();
    if (!name) return;
    const maxOrder = state.programs.reduce((m, p) => Math.max(m, p.order ?? 0), -1);
    db.addProgram(name, maxOrder + 1).catch(() => toast("Erro ao adicionar programa."));
    $("program-add-name").value = "";
  });

  // day sheet
  $("day-form").addEventListener("submit", submitDayForm);
  $("day-ex-search").addEventListener("input", renderDayExResults);
  $("day-ex-search").addEventListener("keydown", (e) => {
    // Enter picks the first suggestion instead of submitting the form
    if (e.key !== "Enter") return;
    e.preventDefault();
    const first = $("day-ex-results").querySelector(".picker-result");
    if (first) first.dispatchEvent(new PointerEvent("pointerdown", { cancelable: true }));
  });
  $("day-ex-search").addEventListener("blur", () => {
    setTimeout(() => ($("day-ex-results").hidden = true), 200);
  });
  $("btn-day-delete").addEventListener("click", () => {
    const day = state.days.find((d) => d.id === state.editingDayId);
    if (day && confirm(`Excluir o dia "${day.name}"?\nO histórico é mantido.`)) {
      db.deleteDay(day.id).catch(() => toast("Erro ao excluir."));
      closeSheets();
    }
  });

  // exercícios
  $("ex-search").addEventListener("input", (e) => {
    state.search = e.target.value;
    renderExercises();
  });
  $("gym-btn").addEventListener("click", () => setGymPickerOpen($("gym-list").hidden));
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".gym-picker")) setGymPickerOpen(false);
  });
  $("muscle-filter-btn").addEventListener("click", () => {
    setMuscleFilterOpen($("muscle-filter-list").hidden);
  });
  // A tap anywhere outside the button and the list closes it without changing the filter.
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".muscle-filter")) setMuscleFilterOpen(false);
  });
  $("fab-new-exercise").addEventListener("click", () => openExerciseSheet(null));
  $("exercise-form").addEventListener("submit", submitExerciseForm);
  $("ex-assisted").addEventListener("change", () => syncAssistedMinus("ex-assisted", "ex-refweight-minus"));
  $("det-assisted").addEventListener("change", () => syncAssistedMinus("det-assisted", "det-refweight-minus"));
  exerciseMuscleComboboxes.primary = muscleCombobox({
    inputEl: $("ex-primary"),
    listEl: $("ex-primary-list"),
    tagsEl: $("ex-primary-tags"),
    multi: false,
    getPicked: () => state.draftPrimaryMuscleId,
    onPick: (id) => {
      state.draftPrimaryMuscleId = id;
      renderExerciseSheetGrids();
    },
  });
  exerciseMuscleComboboxes.secondary = muscleCombobox({
    inputEl: $("ex-secondary"),
    listEl: $("ex-secondary-list"),
    tagsEl: $("ex-secondary-tags"),
    multi: true,
    getPicked: () => state.draftSecondary,
    getExcluded: () => new Set([state.draftPrimaryMuscleId]),
    onPick: (id, picked) => {
      if (picked) state.draftSecondary.add(id);
      else state.draftSecondary.delete(id);
      renderExerciseSheetGrids();
    },
  });
  exerciseSimilarCombobox = similarExerciseCombobox({
    inputEl: $("ex-similar"),
    listEl: $("ex-similar-list"),
    tagsEl: $("ex-similar-tags"),
  });
  $("btn-exercise-delete").addEventListener("click", deleteCurrentExercise);
  $("btn-pulley-twin-create").addEventListener("click", createPulleyTwinFromSheet);
  $("btn-pulley-twin-open").addEventListener("click", openPulleyTwinFromSheet);
  $("ex-pulley").addEventListener("change", renderPulleyTwinControls);

  // histórico
  document.querySelectorAll("#hist-seg .seg-btn").forEach((b) =>
    b.addEventListener("click", () => {
      state.histView = b.dataset.view;
      renderHist();
    })
  );
  $("prog-exercise").addEventListener("change", (e) => {
    state.progExerciseId = e.target.value;
    renderProgress();
  });

  // séries
  document.querySelectorAll("#series-view-seg .seg-btn").forEach((button) =>
    button.addEventListener("click", () => {
      state.seriesView = button.dataset.view;
      state.seriesOpenMuscleId = null;
      renderSeries();
    })
  );
  $("series-prev").addEventListener("click", () => {
    if (state.seriesView === "day") state.seriesDayOffset--;
    else if (state.seriesView === "month") state.seriesMonthOffset--;
    else if (state.seriesView === "cycle") state.seriesCycleOffset++; // renderSeries clamps
    else state.seriesWeekOffset--;
    state.seriesOpenMuscleId = null;
    renderSeries();
  });
  $("series-next").addEventListener("click", () => {
    if (state.seriesView === "day") {
      state.seriesDayOffset = Math.min(0, state.seriesDayOffset + 1);
    } else if (state.seriesView === "month") {
      state.seriesMonthOffset = Math.min(0, state.seriesMonthOffset + 1);
    } else if (state.seriesView === "cycle") {
      state.seriesCycleOffset = Math.max(0, state.seriesCycleOffset - 1);
    } else {
      state.seriesWeekOffset = Math.min(0, state.seriesWeekOffset + 1);
    }
    state.seriesOpenMuscleId = null;
    renderSeries();
  });

  // timer
  document.querySelectorAll(".timer-preset").forEach((b) =>
    b.addEventListener("click", () => startTimer(Number(b.dataset.secs)))
  );
  document.querySelectorAll(".timer-adjust").forEach((btn) =>
    btn.addEventListener("click", () => startTimer(Number(btn.dataset.secs)))
  );
  $("timer-cancel").addEventListener("click", cancelTimer);

  ["ex-refweight", "det-refweight"].forEach((id) => {
    const input = $(id);
    input.addEventListener("input", () => {
      const normalized = normalizeDecimalInput(input.value);
      if (normalized !== input.value) input.value = normalized;
    });
  });

  // ajustes
  $("muscle-add-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("muscle-add-name").value.trim();
    if (!name) return;
    const maxOrder = state.muscles.reduce((m, s) => Math.max(m, s.order ?? 0), -1);
    db.addMuscle(name, maxOrder + 1).catch(() => toast("Erro ao adicionar grupo."));
    $("muscle-add-name").value = "";
  });
  $("cardio-type-add-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("cardio-type-add-name").value.trim();
    if (!name) return;
    const maxOrder = state.cardioTypes.reduce((m, type) => Math.max(m, type.order ?? 0), -1);
    db.addCardioType(name, maxOrder + 1).catch(() => toast("Erro ao adicionar tipo."));
    $("cardio-type-add-name").value = "";
  });
  $("btn-export").addEventListener("click", exportBackup);
  $("btn-import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) importBackupFile(file);
  });
  $("btn-logout").addEventListener("click", () => {
    if (confirm("Sair da conta neste aparelho?")) db.logout();
  });

  // sheets
  $("btn-detail-history").addEventListener("click", () => openExerciseLog(state.detailEffectiveExerciseId));
  $("btn-exercise-history").addEventListener("click", () => openExerciseLog(state.editingExerciseId));
  $("btn-exlog-close").addEventListener("click", closeExerciseLog);
  $("btn-detail-tech").addEventListener("click", () => openTechToday(state.detailExerciseId));
  $("btn-tech-today-save").addEventListener("click", () => applyTechToday(false));
  $("btn-tech-today-clear").addEventListener("click", () => applyTechToday(true));
  $("btn-tech-today-cancel").addEventListener("click", closeTechToday);
  // The recovery pop-up is modal: only Registrar / Descartar close it.
  $("sheet-backdrop").addEventListener("click", () => {
    if (!$("sheet-recover").hidden) return;
    closeSheets();
  });
  document.querySelectorAll("[data-close]").forEach((b) =>
    b.addEventListener("click", closeSheets)
  );

  // offline indicator
  window.addEventListener("online", updateOnline);
  window.addEventListener("offline", updateOnline);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const today = todayStr();
    if (state.lastTreinoRenderDate && today !== state.lastTreinoRenderDate) {
      renderTreino();
      maybePromptRecovery();
    }
  });
  updateOnline();
}

function boot() {
  wire();
  $("app-version").textContent = `Treino · ${APP_VERSION}`;
  if (db === fakeDb) {
    // #debug test hooks
    window.__buildBackup = buildBackup;
    window.__state = state;
  }

  // iOS install hint (login screen only)
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  $("install-card").hidden = !!standalone;

  // resume a rest timer that survived a reload
  if (Number(localStorage.getItem(TIMER_KEY) || 0) > Date.now()) runTimer();
  else updateTimerVisibility();

  if (!db.isConfigured()) {
    hideBootSplash();
    showLogin();
    $("setup-warning").hidden = false;
    $("login-form").querySelectorAll("input, button").forEach((el) => (el.disabled = true));
    return;
  }

  db.init();
  db.watchAuth((user) => {
    if (user) showApp();
    else showLogin();
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(() => {});
  }
}

boot();
