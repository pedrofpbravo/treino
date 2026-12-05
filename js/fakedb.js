// In-memory stand-in for db.js, used when the page is opened with #debug
// (same trick as MercadoJa): lets every tab and flow be exercised locally
// with sample data, no Firebase needed. Ships the full real seed catalog
// plus ~6 weeks of generated training history so prefill, history and all
// charts render meaningfully.

import { normalize, logDocId, todayStr, addDaysStr, entryReps, parseRefWeight, DEFAULT_GYM, normalizePulley, buildPulleyTwinData } from "./logic.js";
import { DEFAULT_MUSCLES, DEFAULT_CARDIO_TYPES, SEED_EXERCISES, SEED_PROGRAMS } from "./seed.js";

const ts = (ms = Date.now()) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
let nextId = 1;
const id = (p) => `${p}-${nextId++}`;

// Small deterministic LCG so the sample data is stable across reloads.
let rngState = 42;
function rng() {
  rngState = (rngState * 1103515245 + 12345) % 2147483648;
  return rngState / 2147483648;
}

// ---------- seed catalog (same ids as the real seeders in db.js) ----------

const store = {
  muscles: DEFAULT_MUSCLES.map(({ key, name }, i) => ({ id: `mus-${key}`, name, order: i })),
  cardioTypes: DEFAULT_CARDIO_TYPES.map(({ key, name, note }, i) => ({
    id: `ct-${key}`,
    name,
    note: note || "",
    order: i,
  })),
  exercises: SEED_EXERCISES.map((ex) => ({
    id: `ex-${ex.slug}`,
    name: ex.name,
    nameLower: normalize(ex.name),
    primaryMuscleId: `mus-${ex.primary}`,
    secondaryMuscleIds: ex.secondary.map((k) => `mus-${k}`),
    similarIds: [],
    refWeight: ex.refWeight || "",
    note: ex.note || "",
    createdAt: ts(),
    updatedAt: ts(),
  })).concat([
    // Debug-only (not in seed.js): production already has "T bar row", and the
    // v7.6 Upper Lower 4x migration aborts without it.
    {
      id: "dbg-t_bar_row",
      name: "T bar row",
      nameLower: normalize("T bar row"),
      primaryMuscleId: "mus-costas-superiores",
      secondaryMuscleIds: ["mus-dorsais", "mus-biceps", "mus-ombro-posterior"],
      similarIds: [],
      refWeight: "",
      note: "",
      createdAt: ts(),
      updatedAt: ts(),
    },
    // Debug-only (not in seed.js): production already has "Hack squat" (v7.4
    // creates it), and the v7.7 backfill of 2026-10-04 needs it as the
    // exercise that leg press replaced.
    {
      id: "ex-hack_squat",
      name: "Hack squat",
      nameLower: normalize("Hack squat"),
      primaryMuscleId: "mus-quadriceps",
      secondaryMuscleIds: ["mus-gluteos"],
      similarIds: [],
      refWeight: "",
      note: "",
      createdAt: ts(),
      updatedAt: ts(),
    },
  ]),
  programs: SEED_PROGRAMS.map((prog, pi) => ({
    id: `prog-${prog.slug}`,
    name: prog.name,
    nameLower: normalize(prog.name),
    order: pi,
    createdAt: ts(),
  })),
  days: SEED_PROGRAMS.flatMap((prog) =>
    prog.days.map((day, di) => ({
      id: `day-${prog.slug}-${day.slug}`,
      programId: `prog-${prog.slug}`,
      name: day.name,
      order: di,
      entries: day.entries.map(([slug, targetSets, reps]) => ({
        exerciseId: `ex-${slug}`,
        targetSets,
        reps,
      })),
    }))
  ),
  logs: [],
  sessions: [],
  cardio: [],
};

// ---------- generated history ----------

// Base working weight: first number in refWeight ("40–42,5 kg" -> 40).
function baseWeight(exerciseId) {
  const ex = store.exercises.find((e) => e.id === exerciseId);
  return parseRefWeight(ex?.refWeight) ?? 20;
}

// Six weeks of the PPL + Upper Lower program: Mon..Fri = its five days,
// with a little progression every two weeks and one skipped exercise here
// and there. Nothing is generated for today, so the check flow starts clean.
(function generateLogs() {
  const prog = store.programs[0];
  const days = store.days.filter((d) => d.programId === prog.id);
  const today = todayStr();
  // The first exercise of the first day never progresses and is never skipped,
  // so Histórico > Cargas always shows one "mesma carga há +30 dias" row
  // (flat since the first Monday, 36 to 42 days back); every other exercise
  // progresses, which fills the "Progressões de carga" list.
  const stalledExerciseId = days[0].entries[0].exerciseId;
  for (let back = 42; back >= 1; back--) {
    const date = addDaysStr(today, -back);
    const dow = new Date(date + "T12:00").getDay(); // 1..5 = Mon..Fri
    if (dow < 1 || dow > 5) continue;
    const day = days[dow - 1];
    const weekIdx = Math.floor((42 - back) / 7);
    day.entries.forEach((entry, i) => {
      const skipped = rng() < 0.12; // occasionally skipped (always drawn: keeps the sequence)
      const isStalled = entry.exerciseId === stalledExerciseId;
      if (skipped && !isStalled) return;
      const weight = baseWeight(entry.exerciseId) + (isStalled ? 0 : Math.floor(weekIdx / 2) * 2.5);
      const sets = Array.from({ length: entry.targetSets }, () => ({
        reps: Math.max(1, entryReps(entry) - Math.floor(rng() * 3)),
        weight,
        done: true,
      }));
      const ex = store.exercises.find((e) => e.id === entry.exerciseId);
      const log = {
        date,
        programId: prog.id,
        dayId: day.id,
        exerciseId: entry.exerciseId,
        exerciseName: ex.name,
        dayName: day.name,
        programName: prog.name,
        sets,
      };
      store.logs.push({
        id: logDocId(log),
        ...log,
        ts: ts(new Date(date + "T08:00").getTime() + i * 60000),
      });
    });
  }
})();

// Keep one deterministic complete past session for every program so the
// completed-day chips remain visible even though the main history has skips.
(function ensureCompleteSessions() {
  const today = todayStr();
  store.programs.forEach((prog, pi) => {
    const day = store.days.find((item) => item.programId === prog.id && item.entries.length > 0);
    if (!day) return;
    const date = addDaysStr(today, -(1 + pi));
    day.entries.forEach((entry, i) => {
      const ex = store.exercises.find((item) => item.id === entry.exerciseId);
      const log = {
        date,
        programId: prog.id,
        dayId: day.id,
        exerciseId: entry.exerciseId,
        exerciseName: ex.name,
        dayName: day.name,
        programName: prog.name,
        sets: Array.from({ length: entry.targetSets }, () => ({
          reps: entryReps(entry),
          weight: baseWeight(entry.exerciseId),
          done: true,
        })),
      };
      const saved = { id: logDocId(log), ...log, ts: ts(new Date(date + "T08:00").getTime() + i * 60000) };
      const existing = store.logs.findIndex((item) => item.id === saved.id);
      if (existing >= 0) store.logs[existing] = saved;
      else store.logs.push(saved);
    });
  });
})();

// Explicitly finished sessions with no logs make the new completion path
// visible in debug mode as well as the legacy all-logs path above.
(function generateFinishedSessions() {
  const today = todayStr();
  store.programs.slice(0, 2).forEach((prog, i) => {
    const days = store.days.filter((day) => day.programId === prog.id);
    const day = days[Math.min(i + 1, days.length - 1)];
    if (!day) return;
    const date = addDaysStr(today, -(3 + i));
    store.sessions.push({
      id: `sess-${date}-${day.id}`,
      date,
      programId: prog.id,
      dayId: day.id,
      dayName: day.name,
      programName: prog.name,
      finishedAt: ts(new Date(date + "T09:00").getTime()),
    });
  });
})();

// Séries > Ciclo needs history: the second program gets one COMPLETE cycle
// (every day finished, 2 days apart, 40+ days back) and an OPEN one that
// starts with its first day 10 days back (the session above adds a later day).
// Each session carries its own logs, so the cycle's set counts are not empty.
// Fixed offsets, no rng: the sequence of the other generators is untouched.
(function generateCycleHistory() {
  const today = todayStr();
  const prog = store.programs[1];
  if (!prog) return;
  const days = store.days.filter((day) => day.programId === prog.id);
  if (days.length < 3) return;
  const plan = [
    ...days.map((day, i) => ({ day, back: 40 - 2 * i })),
    { day: days[0], back: 10 },
  ];
  plan.forEach(({ day, back }) => {
    const date = addDaysStr(today, -back);
    const sid = `sess-${date}-${day.id}`;
    if (!store.sessions.some((item) => item.id === sid)) {
      store.sessions.push({
        id: sid,
        date,
        programId: prog.id,
        dayId: day.id,
        dayName: day.name,
        programName: prog.name,
        finishedAt: ts(new Date(date + "T09:00").getTime()),
      });
    }
    day.entries.forEach((entry, i) => {
      const ex = store.exercises.find((item) => item.id === entry.exerciseId);
      if (!ex) return;
      const log = {
        date,
        programId: prog.id,
        dayId: day.id,
        exerciseId: entry.exerciseId,
        exerciseName: ex.name,
        dayName: day.name,
        programName: prog.name,
        sets: Array.from({ length: entry.targetSets }, () => ({
          reps: entryReps(entry),
          weight: baseWeight(entry.exerciseId),
          done: true,
        })),
      };
      const saved = { id: logDocId(log), ...log, ts: ts(new Date(date + "T08:00").getTime() + i * 60000) };
      const existing = store.logs.findIndex((item) => item.id === saved.id);
      if (existing >= 0) store.logs[existing] = saved;
      else store.logs.push(saved);
    });
  });
})();

(function generateCardio() {
  const today = todayStr();
  const types = store.cardioTypes.filter((type) => type.id !== "ct-outro");
  for (let week = 5; week >= 0; week--) {
    const count = 2 + Math.floor(rng() * 3);
    const usedDays = new Set();
    for (let i = 0; i < count; i++) {
      let back;
      do {
        back = week * 7 + 1 + Math.floor(rng() * 6);
      } while (usedDays.has(back));
      usedDays.add(back);
      if (back > 42) continue;
      const type = types[Math.floor(rng() * types.length)];
      const date = addDaysStr(today, -back);
      store.cardio.push({
        id: `cardio-demo-${week}-${i}`,
        date,
        typeId: type.id,
        typeName: type.name,
        minutes: 15 + Math.floor(rng() * 26),
        note: rng() < 0.25 ? "Ritmo moderado" : "",
        ts: ts(new Date(date + "T07:00").getTime() + i * 60000),
      });
    }
  }
})();

// Debug-only assisted (counterweight) exercises, added after the other
// generators (no rng, so their sequences are untouched):
//  - dbg-gravitron: assisted, negative weights trending from -40 to -25 and in
//    the first day of the first program, so Progresso shows progress.
//  - dbg-assist-legacy: NOT assisted, with positive-weight logs, to test the
//    "converter registros antigos" flow by ticking the checkbox.
(function generateAssistedDebug() {
  const prog = store.programs[0];
  const day = store.days.find((d) => d.programId === prog.id);
  const dorsais = "mus-dorsais";
  store.exercises.push(
    {
      id: "dbg-gravitron",
      name: "Gravitron (debug)",
      nameLower: normalize("Gravitron (debug)"),
      primaryMuscleId: dorsais,
      secondaryMuscleIds: [],
      similarIds: [],
      refWeight: "-30",
      note: "",
      assisted: true,
      createdAt: ts(),
      updatedAt: ts(),
    },
    {
      id: "dbg-assist-legacy",
      name: "Contrapeso legado (debug)",
      nameLower: normalize("Contrapeso legado (debug)"),
      primaryMuscleId: dorsais,
      secondaryMuscleIds: [],
      similarIds: [],
      refWeight: "30",
      note: "",
      createdAt: ts(),
      updatedAt: ts(),
    }
  );
  day.entries.push({ exerciseId: "dbg-gravitron", targetSets: 3, reps: 10 });
  const today = todayStr();
  const add = (exerciseId, back, weight) => {
    const ex = store.exercises.find((e) => e.id === exerciseId);
    const date = addDaysStr(today, -back);
    const log = {
      date,
      programId: prog.id,
      dayId: day.id,
      exerciseId,
      exerciseName: ex.name,
      dayName: day.name,
      programName: prog.name,
      sets: Array.from({ length: 3 }, () => ({ reps: 10, weight, done: true })),
    };
    store.logs.push({ id: logDocId(log), ...log, ts: ts(new Date(date + "T08:00").getTime() + 99 * 60000) });
  };
  [[35, -40], [28, -37.5], [21, -35], [14, -30], [7, -25]].forEach(([back, w]) => add("dbg-gravitron", back, w));
  [[14, 40], [7, 35]].forEach(([back, w]) => add("dbg-assist-legacy", back, w));
})();

// Debug-only second gym (v8.0): the last two weeks of the first day of the
// first program were done at Moema (lighter machines), with one finished
// session there; the day's first exercise has its own Moema ref and note, the
// others have none (so the card shows "Ref: —" and the "CB:" hint). No rng.
(function generateMoemaDebug() {
  const prog = store.programs[0];
  const day = store.days.find((d) => d.programId === prog.id);
  const today = todayStr();
  const since = addDaysStr(today, -14);
  let lastDate = null;
  store.logs.forEach((log) => {
    if (log.dayId !== day.id || log.date < since) return;
    log.gym = "moema";
    log.sets = log.sets.map((set) => {
      const w = Number(set.weight);
      return Number.isFinite(w) && w > 0 ? { ...set, weight: Math.round((w * 0.8) / 2.5) * 2.5 } : set;
    });
    if (!lastDate || log.date > lastDate) lastDate = log.date;
  });
  if (lastDate) {
    store.sessions.push({
      id: `sess-${lastDate}-${day.id}`,
      date: lastDate,
      programId: prog.id,
      dayId: day.id,
      dayName: day.name,
      programName: prog.name,
      gym: "moema",
      finishedAt: ts(new Date(lastDate + "T09:30").getTime()),
    });
  }
  const first = store.exercises.find((e) => e.id === day.entries[0].exerciseId);
  if (first) {
    const cb = parseRefWeight(first.refWeight);
    first.gymRefWeights = { moema: String(cb !== null ? Math.round((cb * 0.8) / 2.5) * 2.5 : 30) };
    first.gymNotes = { moema: "banco pos. 2 (Moema)" };
  }
})();

// Debug-only cable pulley types (v8.0): the cable exercises are "macro", and
// the micro twin of "Tríceps pushdown" already exists (with two logs, so its
// own history and ref are separate), so the badge, the twin row and the card
// swap can be checked without creating anything. No rng.
(function generatePulleyDebug() {
  store.exercises.forEach((ex) => {
    if (/polia|pushdown|face pull/i.test(ex.name)) ex.pulley = "macro";
  });
  const source = store.exercises.find((e) => e.id === "ex-triceps_pushdown");
  if (!source) return;
  const twin = {
    id: "dbg-triceps_pushdown_micro",
    ...buildPulleyTwinData(source),
    pulleyTwinId: source.id,
    similarIds: [source.id],
    createdAt: ts(),
    updatedAt: ts(),
  };
  twin.nameLower = normalize(twin.name);
  twin.gymRefWeights = {};
  twin.gymNotes = {};
  twin.refWeight = "12.5";
  store.exercises.push(twin);
  source.pulleyTwinId = twin.id;
  source.similarIds = [...new Set([...(source.similarIds || []), twin.id])];
  const day = store.days.find((d) => (d.entries || []).some((e) => e.exerciseId === source.id));
  const prog = day && store.programs.find((p) => p.id === day.programId);
  if (!day || !prog) return;
  const today = todayStr();
  [[10, 10], [3, 12.5]].forEach(([back, weight]) => {
    const date = addDaysStr(today, -back);
    const log = {
      date,
      programId: prog.id,
      dayId: day.id,
      exerciseId: twin.id,
      exerciseName: twin.name,
      dayName: day.name,
      programName: prog.name,
      sets: Array.from({ length: 3 }, () => ({ reps: 12, weight, done: true })),
    };
    store.logs.push({ id: logDocId(log), ...log, gym: DEFAULT_GYM, substitutedForId: null, ts: ts(new Date(date + "T08:00").getTime() + 98 * 60000) });
  });
})();

// ---------- listener plumbing (same contract as db.js) ----------

const listeners = { muscles: [], exercises: [], programs: [], days: [], logs: [], sessions: [], cardioTypes: [], cardio: [] };
const emit = {};
for (const key of Object.keys(listeners)) {
  emit[key] = () => listeners[key].forEach((cb) => cb(store[key].map((x) => ({ ...x }))));
}
const listen = (key) => (cb) => {
  listeners[key].push(cb);
  cb(store[key].map((x) => ({ ...x })));
};

export const isConfigured = () => true;
export const init = () => {};
export const watchAuth = (cb) => cb({ uid: "debug" });
export const login = async () => {};
export const logout = async () => location.reload();

export const listenMuscles = listen("muscles");
export const listenExercises = listen("exercises");
export const listenPrograms = listen("programs");
export const listenDays = listen("days");
export const listenLogs = listen("logs");
export const listenSessions = listen("sessions");
export const listenCardioTypes = listen("cardioTypes");
export const listenCardio = listen("cardio");

export async function seedMuscles() {}
export async function seedExercises() {}
export async function seedPrograms() {}
export async function seedCardioTypes() {}

// ---------- muscles ----------

export async function addMuscle(name, order) {
  store.muscles.push({ id: id("mus"), name, order });
  emit.muscles();
}
export async function renameMuscle(mid, name) {
  store.muscles.find((m) => m.id === mid).name = name;
  emit.muscles();
}
export async function swapMuscleOrder(a, b) {
  const ma = store.muscles.find((m) => m.id === a.id);
  const mb = store.muscles.find((m) => m.id === b.id);
  [ma.order, mb.order] = [b.order, a.order];
  emit.muscles();
}
export async function deleteMuscle(mid) {
  store.muscles = store.muscles.filter((m) => m.id !== mid);
  emit.muscles();
}

export async function migrateMuscleTaxonomy({ muscles, corrections, deleteIds }) {
  muscles.forEach(({ id: mid, name, order }) => {
    const muscle = store.muscles.find((item) => item.id === mid);
    if (muscle) Object.assign(muscle, { name, order });
    else store.muscles.push({ id: mid, name, order });
  });
  corrections.forEach(({ id: eid, primaryMuscleId, secondaryMuscleIds }) => {
    const exercise = store.exercises.find((item) => item.id === eid);
    if (!exercise) return;
    Object.assign(exercise, { primaryMuscleId, secondaryMuscleIds, updatedAt: ts() });
    delete exercise.otherMuscleIds;
  });
  store.muscles = store.muscles.filter((muscle) => !deleteIds.includes(muscle.id));
  emit.muscles();
  emit.exercises();
}

export async function applyProgram3x({ creates, dayUpdates }) {
  creates.forEach(({ id: eid, name, primaryMuscleId, secondaryMuscleIds }) => {
    const data = {
      name,
      nameLower: normalize(name),
      primaryMuscleId,
      secondaryMuscleIds: secondaryMuscleIds || [],
      otherMuscleIds: [],
      similarIds: [],
      refWeight: "",
      note: "",
      createdAt: ts(),
      updatedAt: ts(),
    };
    const exercise = store.exercises.find((item) => item.id === eid);
    if (exercise) Object.assign(exercise, data);
    else store.exercises.push({ id: eid, ...data });
  });
  dayUpdates.forEach(({ dayId, entries }) => {
    const day = store.days.find((item) => item.id === dayId);
    if (day) day.entries = entries.map((entry) => ({ ...entry }));
  });
  emit.exercises();
  emit.days();
}

export async function applyUl4xTechniques({ updates }) {
  (updates || []).forEach(({ dayId, entries }) => {
    const day = store.days.find((item) => item.id === dayId);
    if (day) day.entries = entries.map((entry) => ({ ...entry }));
  });
  emit.days();
}

export async function applyMuscleReview({ updates, deletes, similarSwaps }) {
  (updates || []).forEach(({ id: eid, primaryMuscleId, secondaryMuscleIds }) => {
    const ex = store.exercises.find((e) => e.id === eid);
    if (ex) Object.assign(ex, { primaryMuscleId, secondaryMuscleIds: [...secondaryMuscleIds], updatedAt: ts() });
  });
  (deletes || []).forEach(({ id: eid, dayPatches }) => {
    (dayPatches || []).forEach(({ dayId, entries }) => {
      const day = store.days.find((d) => d.id === dayId);
      if (day) day.entries = entries.map((entry) => ({ ...entry }));
    });
    store.exercises.forEach((exercise) => {
      exercise.similarIds = (exercise.similarIds || []).filter((x) => x !== eid);
      if (exercise.pulleyTwinId === eid) exercise.pulleyTwinId = null;
    });
    store.exercises = store.exercises.filter((e) => e.id !== eid);
  });
  (similarSwaps || []).forEach(({ id: eid, similarIds }) => {
    const ex = store.exercises.find((e) => e.id === eid);
    if (ex) { ex.similarIds = [...similarIds]; ex.updatedAt = ts(); }
  });
  emit.days();
  emit.exercises();
}

export async function createProgram4x({ creates, program, days, otherProgramIds }) {
  creates.forEach(({ id: eid, name, primaryMuscleId, secondaryMuscleIds }) => {
    const data = {
      name,
      nameLower: normalize(name),
      primaryMuscleId,
      secondaryMuscleIds: secondaryMuscleIds || [],
      otherMuscleIds: [],
      similarIds: [],
      refWeight: "",
      note: "",
      createdAt: ts(),
      updatedAt: ts(),
    };
    const exercise = store.exercises.find((item) => item.id === eid);
    if (exercise) Object.assign(exercise, data);
    else store.exercises.push({ id: eid, ...data });
  });
  const programData = {
    name: program.name,
    nameLower: normalize(program.name),
    order: program.order,
    favorite: true,
    createdAt: ts(),
  };
  const existingProgram = store.programs.find((item) => item.id === program.id);
  if (existingProgram) Object.assign(existingProgram, programData);
  else store.programs.push({ id: program.id, ...programData });
  days.forEach(({ id: did, name, order, entries }) => {
    const dayData = {
      programId: program.id,
      name,
      order,
      entries: entries.map((entry) => ({ ...entry })),
    };
    const existingDay = store.days.find((item) => item.id === did);
    if (existingDay) Object.assign(existingDay, dayData);
    else store.days.push({ id: did, ...dayData });
  });
  (otherProgramIds || []).forEach((pid) => {
    const other = store.programs.find((item) => item.id === pid);
    if (other) other.favorite = false;
  });
  emit.exercises();
  emit.programs();
  emit.days();
}

// ---------- cardio types ----------

export async function addCardioType(name, order) {
  store.cardioTypes.push({ id: id("ct"), name, note: "", order });
  emit.cardioTypes();
}
export async function updateCardioType(tid, { name, note }) {
  Object.assign(store.cardioTypes.find((type) => type.id === tid), { name, note: note || "" });
  emit.cardioTypes();
}
export async function upsertCardioTypes(types) {
  types.forEach(({ id: tid, ...data }) => {
    const type = store.cardioTypes.find((item) => item.id === tid);
    if (type) Object.assign(type, data);
    else store.cardioTypes.push({ id: tid, ...data });
  });
  emit.cardioTypes();
}
export async function swapCardioTypeOrder(a, b) {
  const ta = store.cardioTypes.find((type) => type.id === a.id);
  const tb = store.cardioTypes.find((type) => type.id === b.id);
  [ta.order, tb.order] = [b.order, a.order];
  emit.cardioTypes();
}
export async function deleteCardioType(tid) {
  store.cardioTypes = store.cardioTypes.filter((type) => type.id !== tid);
  emit.cardioTypes();
}

// ---------- exercises ----------

const exerciseData = (data) => ({
  ...(data.pulley !== undefined ? { pulley: normalizePulley(data.pulley) } : {}),
  ...(data.pulleyTwinId !== undefined ? { pulleyTwinId: data.pulleyTwinId || null } : {}),
  ...(typeof data.helpFlag === "boolean" ? { helpFlag: data.helpFlag } : {}),
  ...(typeof data.assisted === "boolean" ? { assisted: data.assisted } : {}),
  name: data.name,
  nameLower: normalize(data.name),
  primaryMuscleId: data.primaryMuscleId,
  secondaryMuscleIds: data.secondaryMuscleIds || [],
  similarIds: Array.isArray(data.similarIds) ? [...new Set(data.similarIds.filter(Boolean))] : [],
  ...(data.refWeight !== undefined ? { refWeight: data.refWeight || "" } : {}),
  ...(data.note !== undefined ? { note: data.note || "" } : {}),
  ...(data.gymRefWeights && typeof data.gymRefWeights === "object" ? { gymRefWeights: data.gymRefWeights } : {}),
  ...(data.gymNotes && typeof data.gymNotes === "object" ? { gymNotes: data.gymNotes } : {}),
});

const NEW_EXERCISE_DEFAULTS = { refWeight: "", note: "", pulley: null, pulleyTwinId: null };

export async function createExercise(data) {
  store.exercises.push({ id: id("ex"), ...NEW_EXERCISE_DEFAULTS, ...exerciseData(data), createdAt: ts(), updatedAt: ts() });
  emit.exercises();
}
export async function createExerciseWithId(eid, data) {
  const existing = store.exercises.find((e) => e.id === eid);
  if (existing) Object.assign(existing, exerciseData(data), { updatedAt: ts() });
  else store.exercises.push({ id: eid, ...NEW_EXERCISE_DEFAULTS, ...exerciseData(data), createdAt: ts(), updatedAt: ts() });
  emit.exercises();
}
// Like db.js (field paths): the per-gym maps merge key by key.
export async function updateExercise(eid, data) {
  const exercise = store.exercises.find((e) => e.id === eid);
  const fields = exerciseData(data);
  for (const mapName of ["gymRefWeights", "gymNotes"]) {
    if (!(mapName in fields)) continue;
    fields[mapName] = { ...(exercise[mapName] || {}), ...fields[mapName] };
  }
  Object.assign(exercise, fields, { updatedAt: ts() });
  emit.exercises();
}
export async function updateSimilarLink(exerciseId, similarId, linked) {
  const exercise = store.exercises.find((e) => e.id === exerciseId);
  const similar = store.exercises.find((e) => e.id === similarId);
  if (!exercise || !similar) throw new Error("Exercise not found");
  const update = (item, otherId) => {
    const ids = new Set(item.similarIds || []);
    if (linked) ids.add(otherId);
    else ids.delete(otherId);
    item.similarIds = [...ids];
    item.updatedAt = ts();
  };
  update(exercise, similarId);
  update(similar, exerciseId);
  emit.exercises();
}
// Mirrors db.createPulleyTwin: new twin + source link, symmetric similarIds.
export async function createPulleyTwin(sourceId, twinData) {
  const source = store.exercises.find((e) => e.id === sourceId);
  if (!source) throw new Error("Exercise not found");
  const twinId = id("ex");
  store.exercises.push({
    id: twinId,
    ...NEW_EXERCISE_DEFAULTS,
    ...exerciseData({ ...twinData, similarIds: [sourceId], pulleyTwinId: sourceId }),
    createdAt: ts(),
    updatedAt: ts(),
  });
  source.pulleyTwinId = twinId;
  source.similarIds = [...new Set([...(source.similarIds || []), twinId])];
  source.updatedAt = ts();
  emit.exercises();
}
export async function deleteExercise(eid, dayPatches) {
  (dayPatches || []).forEach(({ dayId, entries }) => {
    const day = store.days.find((d) => d.id === dayId);
    if (day) day.entries = entries;
  });
  store.exercises.forEach((exercise) => {
    exercise.similarIds = (exercise.similarIds || []).filter((id) => id !== eid);
    if (exercise.pulleyTwinId === eid) exercise.pulleyTwinId = null;
  });
  store.exercises = store.exercises.filter((e) => e.id !== eid);
  emit.days();
  emit.exercises();
}

// ---------- programs / days ----------

export async function addProgram(name, order) {
  store.programs.push({ id: id("prog"), name, nameLower: normalize(name), order, createdAt: ts() });
  emit.programs();
}
export async function renameProgram(pid, name) {
  Object.assign(store.programs.find((p) => p.id === pid), { name, nameLower: normalize(name) });
  emit.programs();
}
export async function setFavoriteProgram(programId, allProgramIds) {
  (allProgramIds || []).forEach((pid) => {
    const prog = store.programs.find((p) => p.id === pid);
    if (prog) prog.favorite = pid === programId;
  });
  emit.programs();
}
export async function deleteProgram(pid, dayIds) {
  store.days = store.days.filter((d) => !(dayIds || []).includes(d.id));
  store.programs = store.programs.filter((p) => p.id !== pid);
  emit.days();
  emit.programs();
}

export async function addDay(programId, name, order, entries) {
  store.days.push({ id: id("day"), programId, name, order, entries: entries || [] });
  emit.days();
}
export async function updateDay(did, { name, entries }) {
  Object.assign(store.days.find((d) => d.id === did), { name, entries });
  emit.days();
}
export async function setDayOrder(orderedDayIds) {
  orderedDayIds.forEach((did, i) => {
    const d = store.days.find((x) => x.id === did);
    if (d) d.order = i;
  });
  emit.days();
}
export async function deleteDay(did) {
  store.days = store.days.filter((d) => d.id !== did);
  emit.days();
}

// ---------- logs ----------

export async function saveLog(log) {
  const lid = logDocId(log);
  const data = { id: lid, ...log, gym: log.gym || DEFAULT_GYM, ts: ts() };
  const idx = store.logs.findIndex((l) => l.id === lid);
  if (idx >= 0) store.logs[idx] = { ...store.logs[idx], ...data, ts: store.logs[idx].ts };
  else store.logs.push(data);
  emit.logs();
}
export async function deleteLog(lid) {
  store.logs = store.logs.filter((l) => l.id !== lid);
  emit.logs();
}

// ---------- finished sessions ----------

export async function finishSession(data) {
  const sid = `sess-${data.date}-${data.dayId}`;
  const session = { id: sid, ...data, gym: data.gym || DEFAULT_GYM, finishedAt: ts() };
  const idx = store.sessions.findIndex((item) => item.id === sid);
  if (idx >= 0) store.sessions[idx] = session;
  else store.sessions.push(session);
  emit.sessions();
}
export async function unfinishSession(sid) {
  store.sessions = store.sessions.filter((session) => session.id !== sid);
  emit.sessions();
}

export async function backfillWorkout({ logs, session, refWeightUpdates }) {
  (logs || []).forEach((log) => {
    const lid = logDocId(log);
    const saved = { id: lid, ...log, gym: log.gym || DEFAULT_GYM, substitutedForId: log.substitutedForId || null, ts: ts() };
    const idx = store.logs.findIndex((item) => item.id === lid);
    if (idx >= 0) store.logs[idx] = saved;
    else store.logs.push(saved);
  });
  if (session) {
    const sid = `sess-${session.date}-${session.dayId}`;
    const saved = { id: sid, ...session, gym: session.gym || DEFAULT_GYM, finishedAt: ts() };
    const idx = store.sessions.findIndex((item) => item.id === sid);
    if (idx >= 0) store.sessions[idx] = saved;
    else store.sessions.push(saved);
  }
  (refWeightUpdates || []).forEach(({ id: eid, refWeight }) => {
    const exercise = store.exercises.find((item) => item.id === eid);
    if (exercise) Object.assign(exercise, { refWeight: String(refWeight), updatedAt: ts() });
  });
  emit.exercises();
  emit.logs();
  emit.sessions();
}

export async function flipExerciseWeights(exerciseId, logUpdates, refWeight) {
  (logUpdates || []).forEach(({ id: lid, sets }) => {
    const log = store.logs.find((item) => item.id === lid);
    if (log) log.sets = sets;
  });
  if (typeof refWeight === "string") {
    const exercise = store.exercises.find((item) => item.id === exerciseId);
    if (exercise) Object.assign(exercise, { refWeight, updatedAt: ts() });
  }
  emit.exercises();
  emit.logs();
}

export async function moveWorkoutDate({ logs, sessions }) {
  const moveInto = (list, items) => {
    (items || []).forEach(({ oldId, newId, data }) => {
      const idx = list.findIndex((item) => item.id === oldId);
      if (idx >= 0) list.splice(idx, 1);
      list.push({ id: newId, ...data });
    });
  };
  moveInto(store.logs, logs);
  moveInto(store.sessions, sessions);
  emit.logs();
  emit.sessions();
}

// ---------- cardio ----------

export async function createCardio(data) {
  store.cardio.push({ id: id("cardio"), ...data, minutes: Math.floor(Number(data.minutes)), note: data.note || "", ts: ts() });
  emit.cardio();
}
export async function createCardioWithId(cid, data) {
  const entry = { id: cid, ...data, minutes: Math.floor(Number(data.minutes)), note: data.note || "", ts: ts() };
  const idx = store.cardio.findIndex((item) => item.id === cid);
  if (idx >= 0) store.cardio[idx] = entry;
  else store.cardio.push(entry);
  emit.cardio();
}
export async function deleteCardio(cid) {
  store.cardio = store.cardio.filter((entry) => entry.id !== cid);
  emit.cardio();
}

// ---------- backup ----------

export async function importBackup(data) {
  const upsert = (list, item) => {
    const cur = list.find((x) => x.id === item.id);
    if (cur) Object.assign(cur, item);
    else list.push(item);
  };
  (data.muscles || []).forEach((m) => upsert(store.muscles, { ...m }));
  (data.cardioTypes || []).forEach((type) => upsert(store.cardioTypes, { ...type }));
  (data.exercises || []).forEach((e) => {
    if (!e.id || !e.name) return;
    upsert(store.exercises, { id: e.id, ...exerciseData(e), createdAt: ts(), updatedAt: ts() });
  });
  (data.programs || []).forEach((p) =>
    upsert(store.programs, { ...p, favorite: p.favorite === true, nameLower: normalize(p.name), createdAt: ts() })
  );
  (data.days || []).forEach((d) => upsert(store.days, { ...d }));
  (data.logs || []).forEach((l) => upsert(store.logs, { ...l, gym: l.gym || DEFAULT_GYM, ts: ts() }));
  (data.sessions || []).forEach((session) => {
    if (!session.id || !session.date || !session.dayId) return;
    upsert(store.sessions, { ...session, gym: session.gym || DEFAULT_GYM, finishedAt: ts() });
  });
  (data.cardio || []).forEach((entry) => upsert(store.cardio, { ...entry, ts: ts() }));
  Object.values(emit).forEach((fn) => fn());
}
