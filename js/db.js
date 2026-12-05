// Firebase layer (same architecture as MercadoJa: one thin module, vendored SDK,
// no build step). Auth = one personal email/password account. Firestore with
// persistent local cache (multi-tab) so everything works offline and syncs
// on reconnect. All reads flow through onSnapshot listeners; all writes are
// small targeted sets/updates so the UI can stay optimistic.

import { initializeApp } from "./vendor/firebase-app.js";
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
} from "./vendor/firebase-auth.js";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  writeBatch,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
} from "./vendor/firebase-firestore.js";

import { firebaseConfig } from "./config.js";
import { normalize, logDocId, DEFAULT_GYM, normalizePulley } from "./logic.js";
import { DEFAULT_MUSCLES, DEFAULT_CARDIO_TYPES, SEED_EXERCISES, SEED_PROGRAMS } from "./seed.js";

let app = null;
let auth = null;
let fs = null;

export function isConfigured() {
  return (
    firebaseConfig &&
    firebaseConfig.apiKey &&
    !/PASTE/.test(firebaseConfig.apiKey) &&
    firebaseConfig.projectId &&
    !/PASTE/.test(firebaseConfig.projectId)
  );
}

export function init() {
  if (app) return;
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  fs = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
}

// ---------- auth ----------

export function watchAuth(cb) {
  return onAuthStateChanged(auth, cb);
}

export async function login(email, password) {
  await setPersistence(auth, browserLocalPersistence);
  return signInWithEmailAndPassword(auth, email, password);
}

export function logout() {
  return signOut(auth);
}

// ---------- listeners (one per collection) ----------

const listenCollection = (name) => (cb, errCb) =>
  onSnapshot(collection(fs, name), (snap) => {
    cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }, errCb);

export const listenMuscles = listenCollection("muscles");
export const listenExercises = listenCollection("exercises");
export const listenPrograms = listenCollection("programs");
export const listenDays = listenCollection("days");
export const listenLogs = listenCollection("logs");
export const listenSessions = listenCollection("sessions");
export const listenCardioTypes = listenCollection("cardioTypes");
export const listenCardio = listenCollection("cardio");

// ---------- first-run seeding (fixed doc IDs make it idempotent even if
// two devices seed at the same time) ----------

export function seedMuscles() {
  const batch = writeBatch(fs);
  DEFAULT_MUSCLES.forEach(({ key, name }, i) => {
    batch.set(doc(fs, "muscles", `mus-${key}`), { name, order: i });
  });
  return batch.commit();
}

export function seedCardioTypes() {
  const batch = writeBatch(fs);
  DEFAULT_CARDIO_TYPES.forEach(({ key, name, note }, i) => {
    batch.set(doc(fs, "cardioTypes", `ct-${key}`), { name, note: note || "", order: i });
  });
  return batch.commit();
}

export function seedExercises() {
  const batch = writeBatch(fs);
  SEED_EXERCISES.forEach((ex) => {
    batch.set(doc(fs, "exercises", `ex-${ex.slug}`), {
      name: ex.name,
      nameLower: normalize(ex.name),
      primaryMuscleId: `mus-${ex.primary}`,
      secondaryMuscleIds: ex.secondary.map((k) => `mus-${k}`),
      similarIds: [],
      refWeight: ex.refWeight || "",
      note: ex.note || "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
  return batch.commit();
}

// Programs and their days seed together (the days listener has no guard of
// its own; an empty /programs is the signal for both).
export function seedPrograms() {
  const batch = writeBatch(fs);
  SEED_PROGRAMS.forEach((prog, pi) => {
    batch.set(doc(fs, "programs", `prog-${prog.slug}`), {
      name: prog.name,
      nameLower: normalize(prog.name),
      order: pi,
      createdAt: serverTimestamp(),
    });
    prog.days.forEach((day, di) => {
      batch.set(doc(fs, "days", `day-${prog.slug}-${day.slug}`), {
        programId: `prog-${prog.slug}`,
        name: day.name,
        order: di,
        entries: day.entries.map(([slug, targetSets, reps]) => ({
          exerciseId: `ex-${slug}`,
          targetSets,
          reps,
        })),
      });
    });
  });
  return batch.commit();
}

// ---------- muscles ----------

export function addMuscle(name, order) {
  return setDoc(doc(collection(fs, "muscles")), { name, order });
}

export function renameMuscle(id, name) {
  return updateDoc(doc(fs, "muscles", id), { name });
}

// Swap the `order` of two muscles in one batch (up/down arrows).
export function swapMuscleOrder(a, b) {
  const batch = writeBatch(fs);
  batch.update(doc(fs, "muscles", a.id), { order: b.order });
  batch.update(doc(fs, "muscles", b.id), { order: a.order });
  return batch.commit();
}

export function deleteMuscle(id) {
  return deleteDoc(doc(fs, "muscles", id));
}

export function migrateMuscleTaxonomy({ muscles, corrections, deleteIds }) {
  const batch = writeBatch(fs);
  muscles.forEach(({ id, name, order }) => {
    batch.set(doc(fs, "muscles", id), { name, order }, { merge: true });
  });
  corrections.forEach(({ id, primaryMuscleId, secondaryMuscleIds }) => {
    batch.update(doc(fs, "exercises", id), {
      primaryMuscleId,
      secondaryMuscleIds,
      otherMuscleIds: deleteField(),
      updatedAt: serverTimestamp(),
    });
  });
  deleteIds.forEach((id) => batch.delete(doc(fs, "muscles", id)));
  return batch.commit();
}

export function applyProgram3x({ creates, dayUpdates }) {
  const batch = writeBatch(fs);
  creates.forEach(({ id, name, primaryMuscleId, secondaryMuscleIds }) => {
    batch.set(doc(fs, "exercises", id), {
      name,
      nameLower: normalize(name),
      primaryMuscleId,
      secondaryMuscleIds: secondaryMuscleIds || [],
      otherMuscleIds: [],
      similarIds: [],
      refWeight: "",
      note: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
  dayUpdates.forEach(({ dayId, entries }) => {
    batch.update(doc(fs, "days", dayId), { entries });
  });
  return batch.commit();
}

// v7.6 one-time migration: the "Upper Lower 4x" program in ONE batch: new
// exercise docs, the program doc (favorite: true), its day docs, and
// `favorite: false` on every other program.
export function createProgram4x({ creates, program, days, otherProgramIds }) {
  const batch = writeBatch(fs);
  creates.forEach(({ id, name, primaryMuscleId, secondaryMuscleIds }) => {
    batch.set(doc(fs, "exercises", id), {
      name,
      nameLower: normalize(name),
      primaryMuscleId,
      secondaryMuscleIds: secondaryMuscleIds || [],
      otherMuscleIds: [],
      similarIds: [],
      refWeight: "",
      note: "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
  batch.set(doc(fs, "programs", program.id), {
    name: program.name,
    nameLower: normalize(program.name),
    order: program.order,
    favorite: true,
    createdAt: serverTimestamp(),
  });
  days.forEach(({ id, name, order, entries }) => {
    batch.set(doc(fs, "days", id), {
      programId: program.id,
      name,
      order,
      entries,
    });
  });
  (otherProgramIds || []).forEach((id) => {
    batch.update(doc(fs, "programs", id), { favorite: false });
  });
  return batch.commit();
}

// v8.0 one-time migration: techniques / supersets on the "Upper Lower 4x" days,
// all in ONE batch. updates: [{dayId, entries}] (full entries arrays).
export function applyUl4xTechniques({ updates }) {
  const batch = writeBatch(fs);
  (updates || []).forEach(({ dayId, entries }) => {
    batch.update(doc(fs, "days", dayId), { entries });
  });
  return batch.commit();
}

// v8.1 one-time migration (muscle review): muscle updates, exercise deletions
// (same cleanup as deleteExercise) and similarIds swaps, all in ONE batch.
export function applyMuscleReview({ updates, deletes, similarSwaps }) {
  const batch = writeBatch(fs);
  (updates || []).forEach(({ id, primaryMuscleId, secondaryMuscleIds }) => {
    batch.update(doc(fs, "exercises", id), {
      primaryMuscleId,
      secondaryMuscleIds,
      updatedAt: serverTimestamp(),
    });
  });
  (deletes || []).forEach(({ id, dayPatches, similarExerciseIds, twinExerciseIds }) => {
    (dayPatches || []).forEach(({ dayId, entries }) => {
      batch.update(doc(fs, "days", dayId), { entries });
    });
    const touched = new Set([...(similarExerciseIds || []), ...(twinExerciseIds || [])]);
    touched.forEach((exerciseId) => {
      batch.update(doc(fs, "exercises", exerciseId), {
        similarIds: arrayRemove(id),
        ...((twinExerciseIds || []).includes(exerciseId) ? { pulleyTwinId: null } : {}),
        updatedAt: serverTimestamp(),
      });
    });
    batch.delete(doc(fs, "exercises", id));
  });
  (similarSwaps || []).forEach(({ id, similarIds }) => {
    batch.update(doc(fs, "exercises", id), { similarIds, updatedAt: serverTimestamp() });
  });
  return batch.commit();
}

// ---------- cardio types ----------

export function addCardioType(name, order) {
  return setDoc(doc(collection(fs, "cardioTypes")), { name, note: "", order });
}

export function updateCardioType(id, { name, note }) {
  return updateDoc(doc(fs, "cardioTypes", id), { name, note: note || "" });
}

export function upsertCardioTypes(types) {
  const batch = writeBatch(fs);
  types.forEach(({ id, ...data }) => {
    batch.set(doc(fs, "cardioTypes", id), data, { merge: true });
  });
  return batch.commit();
}

export function swapCardioTypeOrder(a, b) {
  const batch = writeBatch(fs);
  batch.update(doc(fs, "cardioTypes", a.id), { order: b.order });
  batch.update(doc(fs, "cardioTypes", b.id), { order: a.order });
  return batch.commit();
}

export function deleteCardioType(id) {
  return deleteDoc(doc(fs, "cardioTypes", id));
}

// ---------- exercises ----------

// helpFlag and assisted are only written when the caller passes a boolean, so
// the other updateExercise callers (refWeight migration, progression...) keep
// them intact.
// v8.0: refWeight/note are only written when passed (an edit made in another
// gym must not touch Campo Belo's values), and gymRefWeights/gymNotes (maps
// gymId -> string) only when passed as objects. createExercise* add the ""
// defaults for refWeight/note.
// v8.0: pulley ("macro"|"micro"|null) and pulleyTwinId (id|null) follow the
// same rule: only written when the caller passes them (undefined = untouched).
const exerciseData = ({ name, primaryMuscleId, secondaryMuscleIds, similarIds, refWeight, note, helpFlag, assisted, gymRefWeights, gymNotes, pulley, pulleyTwinId }) => ({
  ...(pulley !== undefined ? { pulley: normalizePulley(pulley) } : {}),
  ...(pulleyTwinId !== undefined ? { pulleyTwinId: pulleyTwinId || null } : {}),
  ...(typeof helpFlag === "boolean" ? { helpFlag } : {}),
  ...(typeof assisted === "boolean" ? { assisted } : {}),
  ...(refWeight !== undefined ? { refWeight: refWeight || "" } : {}),
  ...(note !== undefined ? { note: note || "" } : {}),
  ...(gymRefWeights && typeof gymRefWeights === "object" ? { gymRefWeights } : {}),
  ...(gymNotes && typeof gymNotes === "object" ? { gymNotes } : {}),
  name,
  nameLower: normalize(name),
  primaryMuscleId,
  secondaryMuscleIds: secondaryMuscleIds || [],
  similarIds: Array.isArray(similarIds) ? [...new Set(similarIds.filter(Boolean))] : [],
  updatedAt: serverTimestamp(),
});

export function createExercise(data) {
  return setDoc(doc(collection(fs, "exercises")), {
    refWeight: "",
    note: "",
    pulley: null,
    pulleyTwinId: null,
    ...exerciseData(data),
    createdAt: serverTimestamp(),
  });
}

export function createExerciseWithId(id, data) {
  return setDoc(doc(fs, "exercises", id), {
    refWeight: "",
    note: "",
    pulley: null,
    pulleyTwinId: null,
    ...exerciseData(data),
    createdAt: serverTimestamp(),
  });
}

// The per-gym maps are written through field paths ("gymRefWeights.moema") so
// editing one gym never overwrites another gym's value.
export function updateExercise(id, data) {
  const fields = exerciseData(data);
  for (const mapName of ["gymRefWeights", "gymNotes"]) {
    if (!(mapName in fields)) continue;
    for (const [gymId, value] of Object.entries(fields[mapName])) {
      fields[`${mapName}.${gymId}`] = String(value ?? "");
    }
    delete fields[mapName];
  }
  return updateDoc(doc(fs, "exercises", id), fields);
}

// Assisted conversion: rewrites the sets of the given logs (logUpdates:
// [{id, sets}], everything else in the log, ts included, stays untouched) and
// optionally the exercise's refWeight. Chunked at 400 writes per batch.
export async function flipExerciseWeights(exerciseId, logUpdates, refWeight) {
  const writes = (logUpdates || []).map((l) => [doc(fs, "logs", l.id), { sets: l.sets }]);
  if (typeof refWeight === "string") {
    writes.unshift([doc(fs, "exercises", exerciseId), { refWeight, updatedAt: serverTimestamp() }]);
  }
  for (let i = 0; i < writes.length; i += 400) {
    const batch = writeBatch(fs);
    writes.slice(i, i + 400).forEach(([ref, d]) => batch.update(ref, d));
    await batch.commit();
  }
}

// One atomic batch keeps the relation symmetric in both exercise docs.
export function updateSimilarLink(exerciseId, similarId, linked) {
  const batch = writeBatch(fs);
  const transform = linked ? arrayUnion : arrayRemove;
  batch.update(doc(fs, "exercises", exerciseId), {
    similarIds: transform(similarId),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(fs, "exercises", similarId), {
    similarIds: transform(exerciseId),
    updatedAt: serverTimestamp(),
  });
  return batch.commit();
}

// v8.0: creates the other-pulley twin of an exercise in ONE batch: the new
// doc (twinData as built by buildPulleyTwinData; pulleyTwinId = source, the
// source in its similarIds) plus the source update (pulleyTwinId = new id, the
// new id in its similarIds). The source keeps everything else untouched.
export function createPulleyTwin(sourceId, twinData) {
  const twinRef = doc(collection(fs, "exercises"));
  const batch = writeBatch(fs);
  batch.set(twinRef, {
    refWeight: "",
    note: "",
    ...exerciseData({ ...twinData, similarIds: [sourceId], pulleyTwinId: sourceId }),
    createdAt: serverTimestamp(),
  });
  batch.update(doc(fs, "exercises", sourceId), {
    pulleyTwinId: twinRef.id,
    similarIds: arrayUnion(twinRef.id),
    updatedAt: serverTimestamp(),
  });
  return batch.commit();
}

// One batch: remove the exercise from every day that references it, then
// delete the doc. Logs are left untouched; their name snapshots keep the
// history and progression charts working.
// dayPatches: [{ dayId, entries }] with the exercise already filtered out.
// similarExerciseIds: every loaded exercise whose similarIds references id.
// twinExerciseIds (v8.0): every loaded exercise whose pulleyTwinId is id; its
// link is cleared in the same write as its similarIds entry (one update per doc).
export function deleteExercise(id, dayPatches, similarExerciseIds, twinExerciseIds) {
  const batch = writeBatch(fs);
  (dayPatches || []).forEach(({ dayId, entries }) => {
    batch.update(doc(fs, "days", dayId), { entries });
  });
  const touched = new Set([...(similarExerciseIds || []), ...(twinExerciseIds || [])]);
  touched.forEach((exerciseId) => {
    batch.update(doc(fs, "exercises", exerciseId), {
      similarIds: arrayRemove(id),
      ...((twinExerciseIds || []).includes(exerciseId) ? { pulleyTwinId: null } : {}),
      updatedAt: serverTimestamp(),
    });
  });
  batch.delete(doc(fs, "exercises", id));
  return batch.commit();
}

// ---------- programs / days ----------

export function addProgram(name, order) {
  return setDoc(doc(collection(fs, "programs")), {
    name,
    nameLower: normalize(name),
    order,
    createdAt: serverTimestamp(),
  });
}

export function renameProgram(id, name) {
  return updateDoc(doc(fs, "programs", id), { name, nameLower: normalize(name) });
}

// At most one favorite program: one batch sets `favorite: true` on programId and
// `favorite: false` on every other id. programId = null clears them all.
export function setFavoriteProgram(programId, allProgramIds) {
  const batch = writeBatch(fs);
  (allProgramIds || []).forEach((id) => {
    batch.update(doc(fs, "programs", id), { favorite: id === programId });
  });
  return batch.commit();
}

// Cascade: the program and all of its days go in one batch.
export function deleteProgram(id, dayIds) {
  const batch = writeBatch(fs);
  (dayIds || []).forEach((dayId) => batch.delete(doc(fs, "days", dayId)));
  batch.delete(doc(fs, "programs", id));
  return batch.commit();
}

export function addDay(programId, name, order, entries) {
  return setDoc(doc(collection(fs, "days")), {
    programId,
    name,
    order,
    entries: entries || [],
  });
}

// Day edits (rename + entry list/targets/order) save as one write.
export function updateDay(id, { name, entries }) {
  return updateDoc(doc(fs, "days", id), { name, entries });
}

// Takes ALL day ids of one program in the new order; order = array position.
export function setDayOrder(orderedDayIds) {
  const batch = writeBatch(fs);
  orderedDayIds.forEach((id, i) => batch.update(doc(fs, "days", id), { order: i }));
  return batch.commit();
}

export function deleteDay(id) {
  return deleteDoc(doc(fs, "days", id));
}

// ---------- logs ----------

// Deterministic id: checking twice (or editing sets after checking)
// overwrites the same doc, so "check" and "edit" are both a single setDoc.
export function saveLog(log) {
  return setDoc(doc(fs, "logs", logDocId(log)), {
    date: log.date,
    programId: log.programId,
    dayId: log.dayId,
    exerciseId: log.exerciseId,
    substitutedForId: log.substitutedForId || null,
    exerciseName: log.exerciseName,
    dayName: log.dayName,
    programName: log.programName,
    gym: log.gym || DEFAULT_GYM,
    sets: log.sets,
    ts: serverTimestamp(),
  });
}

export function deleteLog(logId) {
  return deleteDoc(doc(fs, "logs", logId));
}

// ---------- finished sessions ----------

export function finishSession(data) {
  return setDoc(doc(fs, "sessions", "sess-" + data.date + "-" + data.dayId), {
    date: data.date,
    programId: data.programId,
    dayId: data.dayId,
    dayName: data.dayName,
    programName: data.programName,
    gym: data.gym || DEFAULT_GYM,
    finishedAt: serverTimestamp(),
  });
}

export function unfinishSession(id) {
  return deleteDoc(doc(fs, "sessions", id));
}

// v7.7 one-time backfill of a workout that never reached Firestore: the logs,
// the finished session (null = already there) and the refWeight bumps in ONE
// batch. Same fields as saveLog / finishSession; refWeight is stored as a
// string, like the "Finalizar treino" bump does.
export function backfillWorkout({ logs, session, refWeightUpdates }) {
  const batch = writeBatch(fs);
  (logs || []).forEach((log) => {
    batch.set(doc(fs, "logs", logDocId(log)), {
      date: log.date,
      programId: log.programId,
      dayId: log.dayId,
      exerciseId: log.exerciseId,
      substitutedForId: log.substitutedForId || null,
      exerciseName: log.exerciseName,
      dayName: log.dayName,
      programName: log.programName,
      gym: log.gym || DEFAULT_GYM,
      sets: log.sets,
      ts: serverTimestamp(),
    });
  });
  if (session) {
    batch.set(doc(fs, "sessions", "sess-" + session.date + "-" + session.dayId), {
      date: session.date,
      programId: session.programId,
      dayId: session.dayId,
      dayName: session.dayName,
      programName: session.programName,
      gym: session.gym || DEFAULT_GYM,
      finishedAt: serverTimestamp(),
    });
  }
  (refWeightUpdates || []).forEach(({ id, refWeight }) => {
    batch.update(doc(fs, "exercises", id), {
      refWeight: String(refWeight),
      updatedAt: serverTimestamp(),
    });
  });
  return batch.commit();
}

// v7.9 one-time date move: items are { oldId, newId, data } from
// resolveDateMove (data = old record without `id`, only `date` changed). One
// batch creates every new doc and deletes every old one; ts/finishedAt and all
// other fields are carried over untouched.
export function moveWorkoutDate({ logs, sessions }) {
  const batch = writeBatch(fs);
  (logs || []).forEach((item) => {
    batch.set(doc(fs, "logs", item.newId), item.data);
    batch.delete(doc(fs, "logs", item.oldId));
  });
  (sessions || []).forEach((item) => {
    batch.set(doc(fs, "sessions", item.newId), item.data);
    batch.delete(doc(fs, "sessions", item.oldId));
  });
  return batch.commit();
}

// ---------- cardio ----------

export function createCardio(data) {
  return setDoc(doc(collection(fs, "cardio")), {
    date: data.date,
    typeId: data.typeId,
    typeName: data.typeName,
    minutes: Math.floor(Number(data.minutes)),
    note: data.note || "",
    ts: serverTimestamp(),
  });
}

export function createCardioWithId(id, data) {
  return setDoc(doc(fs, "cardio", id), {
    date: data.date,
    typeId: data.typeId,
    typeName: data.typeName,
    minutes: Math.floor(Number(data.minutes)),
    note: data.note || "",
    ts: serverTimestamp(),
  });
}

export function deleteCardio(id) {
  return deleteDoc(doc(fs, "cardio", id));
}

// ---------- backup ----------
// Restores a backup produced by "Exportar backup". Writes preserve the
// original doc ids so every cross-reference stays intact. Existing docs
// with the same id are overwritten; extra docs are left alone
// (non-destructive merge). Chunked to respect the 500-op batch limit.

export async function importBackup(data) {
  const writes = [];

  (data.muscles || []).forEach((m) => {
    if (!m.id || !m.name) return;
    writes.push([doc(fs, "muscles", m.id), { name: m.name, order: m.order ?? 0 }]);
  });

  (data.cardioTypes || []).forEach((type) => {
    if (!type.id || !type.name) return;
    writes.push([doc(fs, "cardioTypes", type.id), {
      name: type.name,
      note: type.note || "",
      order: type.order ?? 0,
    }]);
  });

  (data.exercises || []).forEach((e) => {
    if (!e.id || !e.name) return;
    writes.push([doc(fs, "exercises", e.id), {
      name: e.name,
      nameLower: normalize(e.name),
      primaryMuscleId: e.primaryMuscleId || null,
      secondaryMuscleIds: e.secondaryMuscleIds || [],
      similarIds: Array.isArray(e.similarIds) ? [...new Set(e.similarIds.filter(Boolean))] : [],
      refWeight: e.refWeight || "",
      note: e.note || "",
      gymRefWeights: e.gymRefWeights && typeof e.gymRefWeights === "object" ? e.gymRefWeights : {},
      gymNotes: e.gymNotes && typeof e.gymNotes === "object" ? e.gymNotes : {},
      helpFlag: e.helpFlag === true,
      assisted: e.assisted === true,
      pulley: normalizePulley(e.pulley),
      pulleyTwinId: e.pulleyTwinId || null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }]);
  });

  (data.programs || []).forEach((p) => {
    if (!p.id || !p.name) return;
    writes.push([doc(fs, "programs", p.id), {
      name: p.name,
      nameLower: normalize(p.name),
      order: p.order ?? 0,
      favorite: p.favorite === true,
      createdAt: serverTimestamp(),
    }]);
  });

  (data.days || []).forEach((d) => {
    if (!d.id || !d.name || !d.programId) return;
    writes.push([doc(fs, "days", d.id), {
      programId: d.programId,
      name: d.name,
      order: d.order ?? 0,
      entries: Array.isArray(d.entries) ? d.entries : [],
    }]);
  });

  (data.logs || []).forEach((l) => {
    if (!l.id || !l.date || !l.exerciseId) return;
    writes.push([doc(fs, "logs", l.id), {
      date: l.date,
      programId: l.programId || null,
      dayId: l.dayId || null,
      exerciseId: l.exerciseId,
      substitutedForId: l.substitutedForId || null,
      exerciseName: l.exerciseName || "",
      dayName: l.dayName || "",
      programName: l.programName || "",
      gym: l.gym || DEFAULT_GYM,
      sets: Array.isArray(l.sets) ? l.sets : [],
      ts: serverTimestamp(),
    }]);
  });

  (data.sessions || []).forEach((session) => {
    if (!session.id || !session.date || !session.dayId) return;
    writes.push([doc(fs, "sessions", session.id), {
      date: session.date,
      programId: session.programId || null,
      dayId: session.dayId,
      dayName: session.dayName || "",
      programName: session.programName || "",
      gym: session.gym || DEFAULT_GYM,
      finishedAt: serverTimestamp(),
    }]);
  });

  (data.cardio || []).forEach((entry) => {
    if (!entry.id || !entry.date || !entry.typeId || !entry.typeName || !(Number(entry.minutes) > 0)) return;
    writes.push([doc(fs, "cardio", entry.id), {
      date: entry.date,
      typeId: entry.typeId,
      typeName: entry.typeName,
      minutes: Math.floor(Number(entry.minutes)),
      note: entry.note || "",
      ts: serverTimestamp(),
    }]);
  });

  for (let i = 0; i < writes.length; i += 400) {
    const batch = writeBatch(fs);
    writes.slice(i, i + 400).forEach(([ref, d]) => batch.set(ref, d));
    await batch.commit();
  }
}
