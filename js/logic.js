// Pure helpers: no DOM, no Firebase. Date handling, log math, grouping and
// formatting used across screens. Everything here is testable in isolation.

// Lowercase + strip accents, so "Bíceps" matches "biceps".
export function normalize(text) {
  return (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
}

const PROG3X_LATERAL_RAISE = {
  key: "lateral-raise",
  candidates: ["Elevação lateral na polia", "Elevação lateral unilateral na polia"],
};

const PROG3X_SLOTS = {
  "day-fb-ul-fullbody": [
    { candidates: ["Leg press 45°"], targetSets: 3, reps: 6 },
    { candidates: ["Supino máquina"], targetSets: 3, reps: 6 },
    {
      candidates: ["Remada baixa na máquina com apoio no peito"],
      create: {
        id: "ex-remada_baixa_apoio_peito",
        name: "Remada baixa na máquina com apoio no peito",
        primaryMuscleName: "Dorsais",
        secondaryMuscleNames: ["Bíceps", "Costas superiores"],
      },
      targetSets: 2,
      reps: 8,
    },
    { candidates: ["Puxada alta máquina"], targetSets: 2, reps: 8 },
    { candidates: ["Cadeira flexora máquina", "Cadeira flexora bilateral"], targetSets: 2, reps: 10 },
    { ...PROG3X_LATERAL_RAISE, targetSets: 2, reps: 12 },
    {
      candidates: ["Panturrilha no agachamento pendulo", "Panturrilha em pé no Smith"],
      targetSets: 2,
      reps: 8,
    },
  ],
  "day-fb-ul-upper": [
    { candidates: ["Supino inclinado com halteres"], targetSets: 3, reps: 5 },
    { candidates: ["Remada alta articulada máquina"], targetSets: 3, reps: 6 },
    { candidates: ["Puxada alta máquina"], targetSets: 3, reps: 8 },
    { candidates: ["Crucifixo máquina"], targetSets: 3, reps: 10 },
    { ...PROG3X_LATERAL_RAISE, targetSets: 4, reps: 12 },
    {
      candidates: ["Crucifixo inverso no peck deck"],
      create: {
        id: "ex-crucifixo_inverso_peck_deck",
        name: "Crucifixo inverso no peck deck",
        primaryMuscleName: "Ombro posterior",
        secondaryMuscleNames: ["Costas superiores"],
      },
      targetSets: 2,
      reps: 12,
    },
    {
      candidates: ["Bíceps Scott unilateral com halter"],
      targetSets: 2,
      reps: 8,
    },
    {
      candidates: ["Tríceps francês unilateral com halter"],
      targetSets: 2,
      reps: 10,
    },
  ],
  "day-fb-ul-lower": [
    {
      candidates: ["Hack squat"],
      create: {
        id: "ex-hack_squat",
        name: "Hack squat",
        primaryMuscleName: "Quadríceps",
        secondaryMuscleNames: ["Glúteos"],
      },
      targetSets: 3,
      reps: 5,
    },
    { candidates: ["RDL / Stiff"], targetSets: 3, reps: 6 },
    { candidates: ["Agachamento búlgaro"], targetSets: 2, reps: 8 },
    { candidates: ["Cadeira flexora máquina", "Cadeira flexora bilateral"], targetSets: 3, reps: 10 },
    { candidates: ["Cadeira extensora máquina", "Cadeira extensora"], targetSets: 2, reps: 10 },
    {
      candidates: ["Panturrilha sentado", "Panturrilha sentada"],
      create: {
        id: "ex-panturrilha_sentada",
        name: "Panturrilha sentada",
        primaryMuscleName: "Panturrilha",
        secondaryMuscleNames: [],
      },
      targetSets: 4,
      reps: 8,
    },
    { candidates: ["Abdominal máquina"], targetSets: 2, reps: 10 },
    {
      candidates: ["Reverse crunch no banco"],
      create: {
        id: "ex-reverse_crunch_banco",
        name: "Reverse crunch no banco",
        primaryMuscleName: "Abdômen",
        secondaryMuscleNames: [],
      },
      targetSets: 2,
      reps: 12,
    },
  ],
};

export function resolveProg3xEntries(exercises, muscles) {
  const exercisesByName = new Map(
    (exercises || []).map((exercise) => [exercise.nameLower, exercise])
  );
  const musclesByName = new Map(
    (muscles || []).map((muscle) => [normalize(muscle.name), muscle])
  );
  const createsById = new Map();
  const resolvedSlots = new Map();
  const errors = [];
  const errorKeys = new Set();

  const addError = (key, message) => {
    if (errorKeys.has(key)) return;
    errorKeys.add(key);
    errors.push(message);
  };

  const resolveSlot = (slot) => {
    const slotKey = slot.key || slot.create?.id || slot.candidates.map(normalize).join("|");
    if (resolvedSlots.has(slotKey)) return resolvedSlots.get(slotKey);

    const match = slot.candidates
      .map((candidate) => exercisesByName.get(normalize(candidate)))
      .find(Boolean);
    if (match) {
      resolvedSlots.set(slotKey, match.id);
      return match.id;
    }

    if (!slot.create) {
      addError(`exercise:${slotKey}`, `Exercício não encontrado: ${slot.candidates.join(" / ")}.`);
      resolvedSlots.set(slotKey, null);
      return null;
    }

    const requiredMuscles = [slot.create.primaryMuscleName, ...slot.create.secondaryMuscleNames];
    const missingMuscles = requiredMuscles.filter((name) => !musclesByName.has(normalize(name)));
    if (missingMuscles.length > 0) {
      missingMuscles.forEach((name) =>
        addError(`muscle:${normalize(name)}`, `Grupo muscular não encontrado: ${name}.`)
      );
      resolvedSlots.set(slotKey, null);
      return null;
    }

    if (!createsById.has(slot.create.id)) createsById.set(slot.create.id, { ...slot.create });
    resolvedSlots.set(slotKey, slot.create.id);
    return slot.create.id;
  };

  const entriesByDay = {};
  Object.entries(PROG3X_SLOTS).forEach(([dayId, slots]) => {
    entriesByDay[dayId] = slots.flatMap((slot) => {
      const exerciseId = resolveSlot(slot);
      return exerciseId
        ? [{ exerciseId, targetSets: slot.targetSets, reps: slot.reps }]
        : [];
    });
  });

  return { creates: [...createsById.values()], entriesByDay, errors };
}

// ---------- program "Upper Lower 4x" (v7.6 one-time migration) ----------
// Slot resolution order: (1) `ids` (exact doc id present in the catalog),
// (2) `candidates` (nameLower match), (3) `create` (only when the slot has one).
// Id-first keeps the match robust to renames. Existing exercises are never
// modified. Muscles for creates are referenced by muscle doc id.

export const PROG4X_PROGRAM_ID = "prog-ul4x";
export const PROG4X_PROGRAM_NAME = "Upper Lower 4x";

const PROG4X_LATERAL_RAISE = {
  key: "lateral-raise",
  ids: ["ex-elevacao_lateral_unilateral_polia"],
  candidates: ["Elevação lateral na polia", "Elevação lateral unilateral na polia"],
};

export const PROG4X_DAYS = [
  {
    id: "day-ul4x-upper-a",
    name: "Upper A · Costas",
    order: 0,
    slots: [
      {
        ids: ["ex-puxada_alta_maquina"],
        candidates: ["Puxada alta máquina"],
        targetSets: 4,
        reps: 8,
      },
      { candidates: ["T bar row", "T-bar row"], targetSets: 3, reps: 8 },
      {
        ids: ["ex-supino_inclinado_halteres"],
        candidates: ["Supino inclinado com halteres"],
        targetSets: 3,
        reps: 8,
      },
      { ...PROG4X_LATERAL_RAISE, targetSets: 4, reps: 12 },
      {
        candidates: ["Rosca inclinada com halteres"],
        create: {
          id: "ex-rosca_inclinada_halteres",
          name: "Rosca inclinada com halteres",
          primaryMuscleId: "mus-biceps",
          secondaryMuscleIds: ["mus-antebraco"],
        },
        targetSets: 3,
        reps: 10,
      },
      {
        ids: ["ex-triceps_testa_polia"],
        candidates: ["Tríceps testa na polia com barra reta"],
        targetSets: 2,
        reps: 12,
      },
    ],
  },
  {
    id: "day-ul4x-lower-a",
    name: "Lower A · Quadríceps",
    order: 1,
    slots: [
      {
        ids: ["ex-agachamento-smith"],
        candidates: ["Agachamento smith"],
        targetSets: 4,
        reps: 6,
      },
      {
        candidates: ["Afundo halteres"],
        create: {
          id: "ex-afundo_halteres",
          name: "Afundo halteres",
          primaryMuscleId: "mus-quadriceps",
          secondaryMuscleIds: ["mus-gluteos"],
        },
        targetSets: 3,
        reps: 8,
      },
      {
        ids: ["ex-cadeira_extensora"],
        candidates: ["Cadeira extensora máquina", "Cadeira extensora"],
        targetSets: 3,
        reps: 12,
      },
      {
        ids: ["ex-cadeira_flexora_bilateral"],
        candidates: ["Cadeira flexora máquina", "Cadeira flexora bilateral"],
        targetSets: 3,
        reps: 10,
      },
      {
        ids: ["ex-panturrilha_smith"],
        candidates: ["Panturrilha no agachamento pendulo", "Panturrilha em pé no Smith"],
        targetSets: 4,
        reps: 10,
      },
      {
        ids: ["ex-abdominal_maquina"],
        candidates: ["Abdominal máquina"],
        targetSets: 3,
        reps: 12,
      },
    ],
  },
  {
    id: "day-ul4x-upper-b",
    name: "Upper B · Peito",
    order: 2,
    slots: [
      {
        ids: ["ex-supino_maquina"],
        candidates: ["Supino máquina"],
        targetSets: 4,
        reps: 6,
      },
      {
        ids: ["ex-crucifixo_maquina"],
        candidates: ["Crucifixo máquina"],
        targetSets: 3,
        reps: 12,
      },
      {
        ids: ["ex-remada_fechada_unilateral_maquina"],
        candidates: ["Remada fechada unilateral máquina"],
        targetSets: 3,
        reps: 10,
      },
      { ...PROG4X_LATERAL_RAISE, targetSets: 3, reps: 12 },
      {
        ids: ["ex-crucifixo_inverso_peck_deck"],
        candidates: ["Crucifixo inverso no peck deck"],
        create: {
          id: "ex-crucifixo_inverso_peck_deck",
          name: "Crucifixo inverso no peck deck",
          primaryMuscleId: "mus-ombro-posterior",
          secondaryMuscleIds: ["mus-costas-superiores"],
        },
        targetSets: 4,
        reps: 15,
      },
      {
        candidates: ["Tríceps overhead na polia"],
        create: {
          id: "ex-triceps_overhead_polia",
          name: "Tríceps overhead na polia",
          primaryMuscleId: "mus-triceps",
          secondaryMuscleIds: [],
        },
        targetSets: 3,
        reps: 12,
      },
      {
        candidates: ["Rosca martelo com halteres"],
        create: {
          id: "ex-rosca_martelo_halteres",
          name: "Rosca martelo com halteres",
          primaryMuscleId: "mus-biceps",
          secondaryMuscleIds: ["mus-antebraco"],
        },
        targetSets: 2,
        reps: 12,
      },
    ],
  },
  {
    id: "day-ul4x-lower-b",
    name: "Lower B · Posterior",
    order: 3,
    slots: [
      {
        ids: ["ex-rdl_stiff"],
        candidates: ["RDL / Stiff"],
        targetSets: 3,
        reps: 6,
      },
      {
        ids: ["ex-cadeira_flexora_unilateral"],
        candidates: ["Cadeira flexora unilateral"],
        targetSets: 3,
        reps: 10,
      },
      {
        ids: ["ex-hip_thrust"],
        candidates: ["Hip thrust"],
        targetSets: 3,
        reps: 8,
      },
      {
        ids: ["ex-leg_press_45"],
        candidates: ["Leg press 45°"],
        targetSets: 3,
        reps: 10,
      },
      {
        // "Abdutora máquina" (ex-abdutora_maquina) is a different exercise and
        // must never match: candidates compare the full normalized name.
        candidates: ["Adutora máquina"],
        create: {
          id: "ex-adutora_maquina",
          name: "Adutora máquina",
          primaryMuscleId: "mus-adutores",
          secondaryMuscleIds: [],
        },
        targetSets: 2,
        reps: 12,
      },
      {
        ids: ["RaGL7etCaIjoUIA0tVje", "ex-panturrilha_sentada"],
        candidates: ["Panturrilha sentado", "Panturrilha sentada"],
        create: {
          id: "ex-panturrilha_sentada",
          name: "Panturrilha sentada",
          primaryMuscleId: "mus-panturrilha",
          secondaryMuscleIds: [],
        },
        targetSets: 4,
        reps: 15,
      },
      {
        ids: ["ex-reverse_crunch_banco"],
        candidates: ["Reverse crunch no banco"],
        create: {
          id: "ex-reverse_crunch_banco",
          name: "Reverse crunch no banco",
          primaryMuscleId: "mus-abdomen",
          secondaryMuscleIds: [],
        },
        targetSets: 2,
        reps: 12,
      },
    ],
  },
];

// Pure resolver. Returns { creates, days, errors }: `creates` are the new
// exercise docs (deduplicated by id), `days` are ready-to-write day docs
// ({id, name, order, entries}). Any error means nothing may be written.
export function resolveProg4x(exercises, muscles) {
  const exerciseIds = new Set((exercises || []).map((exercise) => exercise.id));
  const exercisesByName = new Map(
    (exercises || []).map((exercise) => [
      exercise.nameLower ?? normalize(exercise.name),
      exercise,
    ])
  );
  const muscleIds = new Set((muscles || []).map((muscle) => muscle.id));
  const createsById = new Map();
  const resolvedSlots = new Map();
  const errors = [];
  const errorKeys = new Set();

  const addError = (key, message) => {
    if (errorKeys.has(key)) return;
    errorKeys.add(key);
    errors.push(message);
  };

  const resolveSlot = (slot) => {
    const candidates = slot.candidates || [];
    const slotKey = slot.key || slot.create?.id || candidates.map(normalize).join("|");
    if (resolvedSlots.has(slotKey)) return resolvedSlots.get(slotKey);

    const idMatch = (slot.ids || []).find((id) => exerciseIds.has(id));
    if (idMatch) {
      resolvedSlots.set(slotKey, idMatch);
      return idMatch;
    }

    const nameMatch = candidates
      .map((candidate) => exercisesByName.get(normalize(candidate)))
      .find(Boolean);
    if (nameMatch) {
      resolvedSlots.set(slotKey, nameMatch.id);
      return nameMatch.id;
    }

    if (!slot.create) {
      addError(`exercise:${slotKey}`, `Exercício não encontrado: ${candidates.join(" / ")}.`);
      resolvedSlots.set(slotKey, null);
      return null;
    }

    const requiredMuscles = [slot.create.primaryMuscleId, ...slot.create.secondaryMuscleIds];
    const missingMuscles = requiredMuscles.filter((id) => !muscleIds.has(id));
    if (missingMuscles.length > 0) {
      missingMuscles.forEach((id) =>
        addError(`muscle:${id}`, `Grupo muscular não encontrado: ${id}.`)
      );
      resolvedSlots.set(slotKey, null);
      return null;
    }

    if (!createsById.has(slot.create.id)) {
      createsById.set(slot.create.id, {
        ...slot.create,
        secondaryMuscleIds: [...slot.create.secondaryMuscleIds],
      });
    }
    resolvedSlots.set(slotKey, slot.create.id);
    return slot.create.id;
  };

  const days = PROG4X_DAYS.map((day) => ({
    id: day.id,
    name: day.name,
    order: day.order,
    entries: day.slots.flatMap((slot) => {
      const exerciseId = resolveSlot(slot);
      return exerciseId
        ? [{ exerciseId, targetSets: slot.targetSets, reps: slot.reps }]
        : [];
    }),
  }));

  return { creates: [...createsById.values()], days, errors };
}

// ---------- "Upper Lower 4x" techniques (v8.0 one-time migration) ----------
// Pure data + resolver. A slot is named by the FIRST candidate name of the
// slot in PROG4X_DAYS (that slot's ids and candidates do the matching: exact
// exercise id first, then nameLower). `drop`/`rest` = technique on the last
// working set; `pairs` = [first, second] adjacent entries become a bi-set.
export const UL4X_TECHNIQUES = [
  {
    dayId: "day-ul4x-upper-a",
    techniques: [{ slot: "Elevação lateral na polia", technique: { type: "dropset", count: 2, on: "last" } }],
    pairs: [["Rosca inclinada com halteres", "Tríceps testa na polia com barra reta"]],
  },
  {
    dayId: "day-ul4x-lower-a",
    techniques: [
      { slot: "Cadeira extensora máquina", technique: { type: "dropset", count: 2, on: "last" } },
      { slot: "Cadeira flexora máquina", technique: { type: "restpause", count: 2, on: "last" } },
    ],
    pairs: [["Panturrilha no agachamento pendulo", "Abdominal máquina"]],
  },
  {
    dayId: "day-ul4x-upper-b",
    techniques: [{ slot: "Crucifixo máquina", technique: { type: "dropset", count: 2, on: "last" } }],
    pairs: [
      ["Elevação lateral na polia", "Crucifixo inverso no peck deck"],
      ["Tríceps overhead na polia", "Rosca martelo com halteres"],
    ],
  },
  {
    dayId: "day-ul4x-lower-b",
    techniques: [{ slot: "Cadeira flexora unilateral", technique: { type: "dropset", count: 2, on: "last" } }],
    pairs: [["Adutora máquina", "Panturrilha sentado"]],
  },
];

// Returns { updates: [{dayId, entries}], skipped: [{dayId, item, reason}] }.
// `days` = day docs ({id, entries}); `exercisesById` = Map or object.
// Only days with a change are returned (entries cloned, never mutated). An
// entry that ORIGINALLY had technique, supersetWithNext or techNote is never
// touched; a pair is applied only when both entries sit next to each other.
export function resolveUl4xTechniques(days, exercisesById) {
  const getExercise = (id) =>
    exercisesById && typeof exercisesById.get === "function" ? exercisesById.get(id) : exercisesById?.[id];
  const daysById = new Map((days || []).map((day) => [day.id, day]));
  const updates = [];
  const skipped = [];

  UL4X_TECHNIQUES.forEach((spec) => {
    const day = daysById.get(spec.dayId);
    if (!day || !Array.isArray(day.entries)) {
      skipped.push({ dayId: spec.dayId, item: "day", reason: "day-missing" });
      return;
    }
    const original = day.entries;
    const next = original.map((entry) => ({ ...entry }));
    const touched = new Set();
    const hasAny = (entry) =>
      !!entry && (entry.technique != null || entry.supersetWithNext != null || entry.techNote != null);

    const findIndex = (slotName) => {
      const slotDay = PROG4X_DAYS.find((d) => d.id === spec.dayId);
      const slot = slotDay?.slots.find((s) => (s.candidates || []).some((c) => normalize(c) === normalize(slotName)));
      if (!slot) return -1;
      const ids = [...(slot.ids || []), ...(slot.create ? [slot.create.id] : [])];
      const names = (slot.candidates || []).map(normalize);
      let idx = original.findIndex((entry) => ids.includes(entry.exerciseId));
      if (idx < 0) {
        idx = original.findIndex((entry) => {
          const ex = getExercise(entry.exerciseId);
          return !!ex && names.includes(normalize(ex.nameLower || ex.name));
        });
      }
      return idx;
    };

    spec.techniques.forEach(({ slot, technique }) => {
      const idx = findIndex(slot);
      if (idx < 0) {
        skipped.push({ dayId: spec.dayId, item: slot, reason: "entry-missing" });
      } else if (hasAny(original[idx]) || touched.has(idx)) {
        skipped.push({ dayId: spec.dayId, item: slot, reason: "already-set" });
      } else {
        next[idx].technique = { ...technique };
        touched.add(idx);
      }
    });

    spec.pairs.forEach(([first, second]) => {
      const a = findIndex(first);
      const b = findIndex(second);
      const label = `${first} + ${second}`;
      if (a < 0 || b < 0) {
        skipped.push({ dayId: spec.dayId, item: label, reason: "entry-missing" });
      } else if (b !== a + 1) {
        skipped.push({ dayId: spec.dayId, item: label, reason: "not-adjacent" });
        console.warn(`Upper Lower 4x: "${label}" não estão lado a lado em ${spec.dayId}; bi-set ignorado.`);
      } else if (
        hasAny(original[a]) || original[b].supersetWithNext != null || original[a - 1]?.supersetWithNext === true
      ) {
        skipped.push({ dayId: spec.dayId, item: label, reason: "already-set" });
      } else {
        next[a].supersetWithNext = true;
        touched.add(a);
      }
    });

    if (touched.size > 0) updates.push({ dayId: spec.dayId, entries: next });
  });

  return { updates, skipped };
}

// ---------- one-time workout backfill (v7.7) ----------
// The 2026-10-04 lower-body workout never reached Firestore (the owner did not
// press "Finalizar treino"). This spec is replayed once at boot, writing what
// "Finalizar treino" would have written: one log per exercise, the finished
// session, and the refWeight bump (never lowering it).
export const BACKFILL_2026_10_04 = {
  date: "2026-10-04",
  programId: "prog-fb-ul",
  dayId: "day-fb-ul-lower",
  items: [
    { exerciseId: "ex-leg_press_45", sets: 4, reps: 10, weight: 120, substitutedForId: "ex-hack_squat" },
    { exerciseId: "ex-hip_thrust", sets: 3, reps: 12, weight: 40, substitutedForId: "ex-rdl_stiff" },
    { exerciseId: "ex-cadeira_extensora", sets: 3, reps: 10, weight: 60, substitutedForId: null },
    { exerciseId: "ex-cadeira_flexora_bilateral", sets: 3, reps: 10, weight: 57.5, substitutedForId: null },
    { exerciseId: "ex-abdominal_maquina", sets: 3, reps: 10, weight: 62.5, substitutedForId: null },
    { exerciseId: "ex-biceps_maquina", sets: 2, reps: 10, weight: 22.5, substitutedForId: null },
  ],
};

// Pure resolver. Returns { logs, session, refWeightUpdates, errors }. Any error
// means nothing may be written. Logs whose deterministic id already exists are
// skipped (never overwritten); `session` is null when its id already exists.
// refWeightUpdates carry the numeric max; db.backfillWorkout stores String(max),
// the same format the "Finalizar treino" bump writes.
export function resolveWorkoutBackfill(spec, { exercises, programs, days, logs, sessions } = {}) {
  const exercisesById = new Map((exercises || []).map((exercise) => [exercise.id, exercise]));
  const program = (programs || []).find((item) => item.id === spec.programId);
  const day = (days || []).find((item) => item.id === spec.dayId);
  const existingLogIds = new Set((logs || []).map((log) => log.id));
  const errors = [];

  if (!program) errors.push(`Programa não encontrado: ${spec.programId}.`);
  if (!day) errors.push(`Dia não encontrado: ${spec.dayId}.`);
  spec.items.forEach((item) => {
    if (!exercisesById.has(item.exerciseId)) {
      errors.push(`Exercício não encontrado: ${item.exerciseId}.`);
    }
    if (item.substitutedForId && !exercisesById.has(item.substitutedForId)) {
      errors.push(`Exercício original não encontrado: ${item.substitutedForId}.`);
    }
  });
  if (errors.length > 0) return { logs: [], session: null, refWeightUpdates: [], errors };

  const programName = program.name || "Full Body + Upper Lower";
  const dayName = day.name || "Lower";
  const outLogs = [];
  const refWeightUpdates = [];

  spec.items.forEach((item) => {
    const exercise = exercisesById.get(item.exerciseId);
    const log = {
      date: spec.date,
      programId: spec.programId,
      dayId: spec.dayId,
      exerciseId: item.exerciseId,
      substitutedForId: item.substitutedForId || null,
      exerciseName: exercise.name || item.exerciseId,
      dayName,
      programName,
      sets: Array.from({ length: item.sets }, () => ({
        reps: item.reps,
        weight: item.weight,
        done: true,
      })),
    };
    if (existingLogIds.has(logDocId(log))) return;
    outLogs.push(log);

    const currentRefWeight = parseRefWeight(exercise.refWeight);
    if (currentRefWeight === null || item.weight > currentRefWeight) {
      refWeightUpdates.push({ id: item.exerciseId, refWeight: item.weight });
    }
  });

  const sessionId = `sess-${spec.date}-${spec.dayId}`;
  const session = (sessions || []).some((item) => item.id === sessionId)
    ? null
    : { date: spec.date, programId: spec.programId, dayId: spec.dayId, dayName, programName };

  return { logs: outLogs, session, refWeightUpdates, errors };
}

// ---------- dates (always LOCAL, never toISOString: UTC would shift the
// date in Brazil from 21:00 onwards) ----------

const pad = (n) => String(n).padStart(2, "0");

export function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function dateFromStr(dateStr) {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function fmtDate(dateStr) {
  const d = dateFromStr(dateStr);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

export const fmtDateShortMonth = (dateStr) => {
  const d = dateFromStr(dateStr);
  return `${pad(d.getDate())}/${MONTHS[d.getMonth()]}`;
};

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export function fmtDateFull(dateStr) {
  const d = dateFromStr(dateStr);
  return `${WEEKDAYS[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// "sáb, 31/10" from a local "YYYY-MM-DD" (no UTC shifting).
export function fmtDateWeekday(dateStr) {
  const d = dateFromStr(dateStr);
  return `${WEEKDAYS[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

// Monday of the week containing dateStr, as a date string (BR weeks).
export function weekStartStr(dateStr) {
  const d = dateFromStr(dateStr);
  const dow = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
  d.setDate(d.getDate() - dow);
  return todayStr(d);
}

export function addDaysStr(dateStr, days) {
  const d = dateFromStr(dateStr);
  d.setDate(d.getDate() + days);
  return todayStr(d);
}

// Chart label for the Monday-to-Sunday week starting at weekStart:
// "05-11/10" inside one month, "28/09-04/10" across a month or year boundary.
export function weekRangeLabel(weekStart) {
  const weekEnd = addDaysStr(weekStart, 6);
  if (weekStart.slice(0, 7) === weekEnd.slice(0, 7)) {
    return `${weekStart.slice(8, 10)}-${fmtDate(weekEnd)}`;
  }
  return `${fmtDate(weekStart)}-${fmtDate(weekEnd)}`;
}

// How many chart periods ("day" | "week" | "month") to draw: from the period
// of the earliest valid date up to the one of `today`, clamped to [min, max].
// With no valid date it returns min.
export function chartPeriodCount(dates, today, unit, min = 5, max = 52) {
  let earliest = null;
  for (const date of dates || []) {
    if (typeof date !== "string" || date.length < 10) continue;
    if (earliest === null || date < earliest) earliest = date;
  }
  if (earliest === null) return min;
  const a = dateFromStr(earliest);
  const b = dateFromStr(today);
  const utcDay = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  let span;
  if (unit === "month") {
    span = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1;
  } else if (unit === "week") {
    const weekA = dateFromStr(weekStartStr(earliest));
    const weekB = dateFromStr(weekStartStr(today));
    span = (utcDay(weekB) - utcDay(weekA)) / 7 + 1;
  } else {
    span = utcDay(b) - utcDay(a) + 1;
  }
  return Math.max(min, Math.min(max, span));
}

// ---------- logs ----------

export function logDocId({ date, dayId, exerciseId }) {
  return `log-${date}-${dayId}-${exerciseId}`;
}

export function sessionDocId({ date, dayId }) {
  return `sess-${date}-${dayId}`;
}

// v7.9: plans a one-time move of a finished workout from one date to another.
// Selects logs/sessions on `fromDate` whose dayName starts with `dayNamePrefix`
// (case-insensitive). Returns { logs, sessions, dayIds, errors }; each moved
// item is { oldId, newId, data } where data is the old record minus the
// client-side `id`, with only `date` changed. Errors (more than one dayId, or
// a target id already taken on toDate) mean nothing must be written.
export function resolveDateMove(logs, sessions, { fromDate, toDate, dayNamePrefix }) {
  const prefix = String(dayNamePrefix || "").trim().toLowerCase();
  const matches = (record) =>
    record.date === fromDate &&
    String(record.dayName || "").trim().toLowerCase().startsWith(prefix);
  const strip = (record, date) => {
    const { id: _id, ...rest } = record;
    return { ...rest, date };
  };

  const movedLogs = (logs || []).filter(matches).map((log) => ({
    oldId: log.id,
    newId: logDocId({ date: toDate, dayId: log.dayId, exerciseId: log.exerciseId }),
    data: strip(log, toDate),
  }));
  const movedSessions = (sessions || []).filter(matches).map((session) => ({
    oldId: session.id,
    newId: sessionDocId({ date: toDate, dayId: session.dayId }),
    data: strip(session, toDate),
  }));
  const dayIds = [...new Set(
    [...(logs || []).filter(matches), ...(sessions || []).filter(matches)]
      .map((record) => record.dayId)
  )];

  const errors = [];
  if (dayIds.length > 1) {
    errors.push(`mais de um treino "${dayNamePrefix}" em ${fromDate} (${dayIds.join(", ")})`);
  }
  const takenLogs = new Set((logs || []).filter((l) => l.date === toDate).map((l) => l.id));
  const takenSessions = new Set((sessions || []).filter((s) => s.date === toDate).map((s) => s.id));
  movedLogs.forEach((item) => {
    if (takenLogs.has(item.newId)) errors.push(`já existe o registro ${item.newId}`);
  });
  movedSessions.forEach((item) => {
    if (takenSessions.has(item.newId)) errors.push(`já existe a sessão ${item.newId}`);
  });
  const newIds = movedLogs.map((item) => item.newId);
  if (new Set(newIds).size !== newIds.length) errors.push("registros duplicados no destino");

  if (errors.length > 0) return { logs: [], sessions: [], dayIds, errors };
  return { logs: movedLogs, sessions: movedSessions, dayIds, errors };
}

const tsMillis = (log) =>
  log.ts && typeof log.ts.toMillis === "function" ? log.ts.toMillis() : 0;

// Newest log for an exercise strictly before `beforeDate` (any day/program),
// so today's own entry never feeds its own prefill.
export function lastLogFor(logs, exerciseId, beforeDate) {
  let best = null;
  for (const log of logs) {
    if (log.exerciseId !== exerciseId || log.date >= beforeDate) continue;
    if (!best || log.date > best.date || (log.date === best.date && tsMillis(log) > tsMillis(best))) {
      best = log;
    }
  }
  return best;
}

// v8.0: a set that carried an advanced technique keeps `technique` and `drops`
// (drop set: [{reps, weight}]; rest-pause: [{reps, weight}] at the set weight).
// Drops are sub-rows of ONE set: they never count as sets nor as weights.
const cloneDrop = (d) => ({
  reps: d?.reps === null || d?.reps === undefined || d?.reps === "" || !Number.isFinite(Number(d.reps))
    ? null : Number(d.reps),
  weight: d?.weight === null || d?.weight === undefined || d?.weight === "" || !Number.isFinite(Number(d.weight))
    ? null : Number(d.weight),
  ...(d?.auto === true ? { auto: true } : {}),
});
function cloneTechnique(s) {
  if ((s?.technique !== "dropset" && s?.technique !== "restpause") || !Array.isArray(s.drops)) return {};
  return { technique: s.technique, drops: s.drops.map(cloneDrop) };
}

const cloneSets = (sets) =>
  (Array.isArray(sets) ? sets : []).map((s) => ({
    reps: Number.isFinite(Number(s.reps)) ? Number(s.reps) : null,
    weight: s.weight === null || s.weight === undefined || s.weight === "" ? null : Number(s.weight),
    done: s.done !== false,
    ...(s.warmup === true ? { warmup: true } : {}),
    ...cloneTechnique(s),
  }));

// Logs written before per-set checks have no `done` field. They remain
// completed without a data migration; only an explicit false is pending.
export function logDone(log) {
  return Array.isArray(log?.sets) && log.sets.length > 0 && log.sets.every((s) => s.done !== false);
}

export const CYCLE_START = "2026-09-08";

// Progress is driven only by explicit finished-session documents. Historical
// sessions stay untouched; the start date is only a read-time cycle boundary.
// Shared replay: finished sessions of one program, deduped by date|dayId (the
// earliest finishedAt wins), sorted chronologically; a day already trained in
// the open cycle is skipped and the cycle closes when every day is trained.
// Returns cycles oldest first; only the last one can be incomplete.
function replayCycles(programId, daysById, finished, cycleStart) {
  const total = daysById.size;
  const sessions = new Map();
  for (const record of finished || []) {
    if (
      record.programId !== programId ||
      !daysById.has(record.dayId) ||
      !record.date ||
      record.date < cycleStart
    ) continue;

    const key = `${record.date}|${record.dayId}`;
    const stamp = record.finishedAt && typeof record.finishedAt.toMillis === "function"
      ? record.finishedAt.toMillis()
      : 0;
    const existing = sessions.get(key);
    if (!existing || stamp < existing.stamp) {
      sessions.set(key, { key, date: record.date, dayId: record.dayId, stamp });
    }
  }

  const cycles = [];
  let trained = new Set();
  let currentDays = [];
  [...sessions.values()]
    .sort((a, b) =>
      a.date.localeCompare(b.date) || a.stamp - b.stamp || a.dayId.localeCompare(b.dayId)
    )
    .forEach((session) => {
      if (trained.has(session.dayId)) return;
      trained.add(session.dayId);
      currentDays.push({
        dayId: session.dayId,
        dayName: daysById.get(session.dayId)?.name || "",
        date: session.date,
      });
      if (trained.size === total) {
        cycles.push({
          complete: true,
          days: currentDays,
          lastKey: session.key,
          lastDate: session.date,
          lastDayId: session.dayId,
        });
        trained = new Set();
        currentDays = [];
      }
    });
  if (currentDays.length > 0) cycles.push({ complete: false, days: currentDays });
  return cycles;
}

const programDaysById = (programId, days) =>
  new Map((days || []).filter((day) => day.programId === programId).map((day) => [day.id, day]));

export function cycleProgress(programId, days, finished, cycleStart = CYCLE_START) {
  const daysById = programDaysById(programId, days);
  const total = daysById.size;
  if (total === 0) {
    return { trained: new Set(), total, completed: null, currentCycleStart: cycleStart };
  }

  const cycles = replayCycles(programId, daysById, finished, cycleStart);
  const open = cycles.length > 0 && !cycles[cycles.length - 1].complete
    ? cycles[cycles.length - 1]
    : null;
  const lastComplete = [...cycles].reverse().find((cycle) => cycle.complete);
  const completed = lastComplete
    ? {
        key: lastComplete.lastKey,
        date: lastComplete.lastDate,
        dayId: lastComplete.lastDayId,
        days: lastComplete.days,
      }
    : null;

  return {
    trained: new Set(open ? open.days.map((day) => day.dayId) : []),
    total,
    completed,
    currentCycleStart: completed?.date || cycleStart,
  };
}

const inclusiveDays = (start, end) => {
  const a = dateFromStr(start);
  const b = dateFromStr(end);
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
    Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000) + 1;
};

// Every cycle of one program, oldest first, same replay semantics as
// cycleProgress. The last element may be the open (incomplete) cycle.
// durationDays counts calendar days inclusive (12/11 -> 20/11 = 9).
export function cycleHistory(programId, days, finished, cycleStart = CYCLE_START) {
  const daysById = programDaysById(programId, days);
  if (daysById.size === 0) return [];
  return replayCycles(programId, daysById, finished, cycleStart).map((cycle) => {
    const start = cycle.days[0].date;
    const end = cycle.days[cycle.days.length - 1].date;
    return {
      days: cycle.days,
      start,
      end,
      complete: cycle.complete,
      durationDays: inclusiveDays(start, end),
    };
  });
}

const MONTH_NAMES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

// Calendar month `offset` months from the month of `today` (offset <= 0 in the
// UI). `daysCounted` is the month length, or the days elapsed so far (today
// inclusive) for the current month; it feeds the weekly average.
export function monthBounds(today, offset = 0) {
  const t = dateFromStr(today);
  const first = new Date(t.getFullYear(), t.getMonth() + offset, 1);
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const start = todayStr(first);
  const end = todayStr(new Date(first.getFullYear(), first.getMonth(), length));
  const isCurrent = today >= start && today <= end;
  return {
    start,
    end,
    label: `${MONTH_NAMES[first.getMonth()]} ${first.getFullYear()}`,
    isCurrent,
    daysCounted: isCurrent ? t.getDate() : length,
  };
}

// Weekly average of a month total: total / (daysCounted / 7).
export function weeklyAverage(total, daysCounted) {
  return daysCounted > 0 ? total / (daysCounted / 7) : 0;
}

// Same counting as weeklyMuscleSets/dailyMuscleSets, restricted to the logs
// that belong to the given cycle's sessions (date + dayId match).
export function cycleMuscleSets(logs, exercisesById, cycle) {
  if (!cycle || !cycle.days.length) return [];
  const keys = new Set(cycle.days.map((day) => `${day.date}|${day.dayId}`));
  const own = (logs || []).filter((log) => keys.has(`${log.date}|${log.dayId}`));
  return muscleSetsRange(own, exercisesById, cycle.start, cycle.end);
}

export function monthMuscleSets(logs, exercisesById, bounds) {
  return muscleSetsRange(logs, exercisesById, bounds.start, bounds.end);
}

// A day entry's rep target is a single number. New docs store `reps`;
// docs written before v2 carried a repMin-repMax range and are read as the
// range's top (no migration needed).
export function entryReps(entry) {
  return Number(entry?.reps) || Number(entry?.repMax) || Number(entry?.repMin) || 10;
}

export function normalizeDecimalInput(raw) {
  const cleaned = String(raw ?? "")
    .replace(/,/g, ".")
    .replace(/[^\d.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot < 0) return cleaned;
  return cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, "");
}

export function parseDecimal(raw) {
  const normalized = normalizeDecimalInput(raw);
  if (!normalized || normalized === ".") return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

// First number in a refWeight string: "40–42,5 kg" -> 40, "12 kg cada" -> 12,
// "carga a calibrar" -> null.
// A leading minus (hyphen-minus or U+2212) right before the number is a sign
// (assisted exercises store negative weights: "-30" -> -30); a minus that
// follows a digit is a range dash and is ignored ("40-42" -> 40).
export function parseRefWeight(refWeight) {
  const m = String(refWeight || "")
    .replace(",", ".")
    .match(/(?:^|[^\d])([-−])?(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[2]);
  return m[1] ? -n : n;
}

// Weight text with a real minus sign (U+2212) for negative (assisted) weights.
export const fmtWeightNum = (w) => String(w).replace("-", "−");

// ---------- gyms (v8.0) ----------
// The owner trains at two gyms with the same exercises and programs but
// different machines: each gym has its own references and notes. Campo Belo
// keeps the original `refWeight`/`note` fields (no migration); other gyms live
// in `gymRefWeights`/`gymNotes` maps on the exercise. Logs and sessions carry
// `gym`; records without it are Campo Belo.
export const GYMS = [
  { id: "campo-belo", name: "Campo Belo", short: "CB" },
  { id: "moema", name: "Moema", short: "Moema" },
];
export const DEFAULT_GYM = "campo-belo";

export const isGymId = (id) => GYMS.some((gym) => gym.id === id);
export const gymName = (id) => GYMS.find((gym) => gym.id === id)?.name || id || "";
export const gymShort = (id) => GYMS.find((gym) => gym.id === id)?.short || id || "";

// The gym of a log/session/draft-like record; missing = default.
export function logGym(docLike) {
  const gym = docLike?.gym;
  return typeof gym === "string" && gym ? gym : DEFAULT_GYM;
}

export function logsForGym(logs, gymId) {
  return (Array.isArray(logs) ? logs : []).filter((log) => logGym(log) === gymId);
}

// Reference weight text of an exercise at a gym. Never falls back to another
// gym's value: an unset Moema ref is "".
export function exerciseRefWeight(ex, gymId = DEFAULT_GYM) {
  if (!ex) return "";
  if (gymId === DEFAULT_GYM) return ex.refWeight ?? "";
  const value = ex.gymRefWeights?.[gymId];
  return value === undefined || value === null ? "" : String(value);
}

export function exerciseNote(ex, gymId = DEFAULT_GYM) {
  if (!ex) return "";
  if (gymId === DEFAULT_GYM) return ex.note ?? "";
  const value = ex.gymNotes?.[gymId];
  return value === undefined || value === null ? "" : String(value);
}

// ---------- cable pulley type (v8.0) ----------
// A cable exercise can be tied to a pulley type: "macro" (heavier, 2.5 kg
// steps) or "micro" (lighter, from 1.25 kg). The two weights are not
// comparable, so each type is its own exercise (twins, `pulleyTwinId`), linked
// through `similarIds` so the "substituir hoje" mechanism can swap them.
export const PULLEYS = ["macro", "micro"];

export const normalizePulley = (value) => (PULLEYS.includes(value) ? value : null);

export const oppositePulley = (pulley) =>
  pulley === "macro" ? "micro" : pulley === "micro" ? "macro" : null;

// Name of the twin: a trailing " (macro)"/" (micro)" is replaced, otherwise
// the suffix of the target type is appended.
export function pulleyTwinName(name, targetPulley) {
  const base = String(name ?? "").replace(/\s*\((?:macro|micro)\)\s*$/i, "").trim();
  return `${base} (${targetPulley})`;
}

// Data of the new twin exercise (no id, no timestamps). Muscles and the
// assisted flag follow the source; refs start empty; the note is the source's
// Campo Belo note. Returns null when the source has no pulley type.
export function buildPulleyTwinData(source) {
  const pulley = oppositePulley(normalizePulley(source?.pulley));
  if (!pulley) return null;
  return {
    name: pulleyTwinName(source.name, pulley),
    primaryMuscleId: source.primaryMuscleId,
    secondaryMuscleIds: [...(source.secondaryMuscleIds || [])],
    assisted: source.assisted === true,
    helpFlag: false,
    refWeight: "",
    note: source.note ?? "",
    gymRefWeights: {},
    gymNotes: {},
    pulley,
  };
}

// The existing twin of an exercise (null when none or when it was deleted).
export function pulleyTwinOf(ex, exercisesById) {
  const id = ex?.pulleyTwinId;
  if (!id) return null;
  const twin = exercisesById && typeof exercisesById.get === "function"
    ? exercisesById.get(id)
    : exercisesById?.[id];
  return twin || null;
}

// Quick swap offered on a Treino card: the effective exercise (after __subs)
// has a twin. Returns {targetId, revert, pulley, twin} or null. `revert` means
// the twin is the card's original exercise, so the swap clears the
// substitution instead of setting a new one. dayEntryIds: every exercise id
// already an entry of the day (a twin that is another entry cannot be used).
export function pulleyQuickSwap(resolved, exercisesById, dayEntryIds) {
  if (!resolved || resolved.missingSubstitute) return null;
  const twin = pulleyTwinOf(resolved.exercise, exercisesById);
  if (!twin || twin.id === resolved.exerciseId) return null;
  const revert = twin.id === resolved.originalExerciseId;
  if (!revert && dayEntryIds && dayEntryIds.has(twin.id)) return null;
  return { targetId: twin.id, revert, pulley: normalizePulley(twin.pulley), twin };
}

// Sign flip of a plain numeric ref text for the assisted conversion
// ("30" <-> "-30"); anything else (ranges, free text, empty) is kept.
export function flipRefWeightText(text, toNegative) {
  const raw = String(text ?? "").trim();
  if (!/^[-−]?\d+(?:[.,]\d+)?$/.test(raw)) return text;
  const n = parseRefWeight(raw);
  if (n === null || n === 0) return text;
  if (toNegative ? n > 0 : n < 0) return String(-n);
  return text;
}

// Assisted conversion: flips the sign of every set weight that has the "wrong"
// sign (toNegative: weight > 0 becomes negative; otherwise weight < 0 becomes
// positive). Everything else in each set is kept. Returns {sets, changed}.
export function flipSetsWeights(sets, toNegative) {
  let changed = false;
  const out = (Array.isArray(sets) ? sets : []).map((set) => {
    const raw = set?.weight;
    if (raw === null || raw === undefined || raw === "") return set;
    const w = Number(raw);
    if (!Number.isFinite(w) || (toNegative ? !(w > 0) : !(w < 0))) return set;
    changed = true;
    return { ...set, weight: -w };
  });
  return { sets: out, changed };
}

export function referenceWeightFor(logs, exerciseId, beforeDate, refWeightStr) {
  const lastLog = lastLogFor(logs, exerciseId, beforeDate);
  const weights = (Array.isArray(lastLog?.sets) ? lastLog.sets : [])
    .filter((set) => !isWarmupSet(set))
    .filter((set) => set?.weight !== null && set?.weight !== undefined)
    .map((set) => Number(set.weight))
    .filter(Number.isFinite);
  return weights.length > 0 ? Math.max(...weights) : parseRefWeight(refWeightStr);
}

export function flagSuspiciousSets(sets, reference) {
  if (reference == null) return [];
  return (Array.isArray(sets) ? sets : []).reduce((flagged, set, index) => {
    if (set?.weight === null || set?.weight === undefined) return flagged;
    const difference = Math.abs(set.weight - reference);
    if (difference > 0.25 * Math.abs(reference) && difference > 5) {
      flagged.push({ index, weight: set.weight });
    }
    return flagged;
  }, []);
}

export const MAX_SETS = 8;

export function clampTargetSets(v) {
  return Math.min(MAX_SETS, Math.max(1, Math.floor(Number(v)) || 1));
}

// Sets to pre-fill when an exercise is started: always the day entry's target
// (targetSets rows of the target reps) at the reference weight. The last
// session never changes the prefill; it lives only in the history.
export function prefillSets(entry, refWeightNum = null) {
  const n = Math.max(1, Number(entry?.targetSets) || 3);
  const reps = entryReps(entry);
  return Array.from({ length: n }, () => ({ reps, weight: refWeightNum, done: false }));
}

// ---------- advanced techniques (v8.0) ----------
// Day entries may carry: technique ({type: "dropset"|"restpause", count 1..3,
// on: "last"|"all"}), supersetWithNext (boolean) and techNote (text <= 40).
// Missing = none. The technique belongs to the entry SLOT (a substitute or
// pulley twin inherits it). A set carrying a technique stays ONE set; its
// drops/mini-sets are sub-rows that no weight computation ever reads.

export const TECHNIQUE_TYPES = ["dropset", "restpause"];
export const TECHNIQUE_MAX_COUNT = 3;
export const TECH_NOTE_MAX = 40;
export const SUPERSET_MAX = 3;

export function normalizeTechnique(t) {
  if (!t || typeof t !== "object" || !TECHNIQUE_TYPES.includes(t.type)) return null;
  const n = Math.floor(Number(t.count));
  return {
    type: t.type,
    count: Math.min(TECHNIQUE_MAX_COUNT, Math.max(1, Number.isFinite(n) ? n : 1)),
    on: t.on === "all" ? "all" : "last",
  };
}

// The technique fields of an entry, ready to spread into a rebuilt entry
// (only the ones that are set; never writes empty keys).
export function entryTechFields(entry) {
  const out = {};
  const technique = normalizeTechnique(entry?.technique);
  if (technique) out.technique = technique;
  if (entry?.supersetWithNext === true) out.supersetWithNext = true;
  const note = typeof entry?.techNote === "string" ? entry.techNote.trim().slice(0, TECH_NOTE_MAX) : "";
  if (note) out.techNote = note;
  return out;
}

// "drop ×2" / "rest-pause ×2 · todas"
export function techniqueLabel(technique) {
  const t = normalizeTechnique(technique);
  if (!t) return "";
  return `${t.type === "dropset" ? "drop" : "rest-pause"} ×${t.count}${t.on === "all" ? " · todas" : ""}`;
}

// Drops any supersetWithNext that is on the last entry or that would make a
// group larger than SUPERSET_MAX. Returns a new array (entries cloned only
// where changed).
export function sanitizeSupersets(entries) {
  const list = Array.isArray(entries) ? entries : [];
  let run = 1;
  return list.map((entry, i) => {
    if (entry?.supersetWithNext !== true) {
      run = 1;
      return entry;
    }
    if (i < list.length - 1 && run < SUPERSET_MAX) {
      run++;
      return entry;
    }
    run = 1;
    const { supersetWithNext, ...rest } = entry;
    return rest;
  });
}

// Per entry: null, or {letter, kind: "Bi-set"|"Tri-set", pos (1-based), size,
// first, last, tag: "A1"}. Letters follow the order of the groups in the day.
export function supersetInfo(entries) {
  const list = sanitizeSupersets(entries);
  const out = list.map(() => null);
  let i = 0;
  let group = 0;
  while (i < list.length) {
    let j = i;
    while (j < list.length - 1 && list[j].supersetWithNext === true) j++;
    const size = j - i + 1;
    if (size >= 2) {
      const letter = String.fromCharCode(65 + group++);
      for (let k = i; k <= j; k++) {
        out[k] = {
          letter,
          kind: size === 2 ? "Bi-set" : "Tri-set",
          pos: k - i + 1,
          size,
          first: k === i,
          last: k === j,
          tag: `${letter}${k - i + 1}`,
        };
      }
    }
    i = j + 1;
  }
  return out;
}

// Can "superset with next" be switched ON for entry idx without making a
// group larger than SUPERSET_MAX? (Switching it off is always allowed.)
export function canLinkSuperset(entries, idx) {
  const list = Array.isArray(entries) ? entries : [];
  if (idx < 0 || idx >= list.length - 1) return false;
  let left = 1;
  for (let k = idx - 1; k >= 0 && list[k].supersetWithNext === true; k--) left++;
  let right = 1;
  for (let k = idx + 1; k < list.length - 1 && list[k].supersetWithNext === true; k++) right++;
  return left + right <= SUPERSET_MAX;
}

// Move one entry; clears supersetWithNext on the moved entry, on the entry that
// preceded it at the old position and on the one that precedes it at the new
// position, so a reorder never silently links the wrong exercises. Returns a
// new array of copies.
export function moveEntry(entries, from, to) {
  const list = (Array.isArray(entries) ? entries : []).map((entry) => ({ ...entry }));
  if (from < 0 || from >= list.length) return list;
  const clear = (entry) => { if (entry) delete entry.supersetWithNext; };
  const moved = list[from];
  clear(list[from - 1]);
  clear(moved);
  list.splice(from, 1);
  const target = Math.max(0, Math.min(list.length, to));
  list.splice(target, 0, moved);
  clear(list[target - 1]);
  return list;
}

// Remove the entries at the given index; the entry that preceded a removed
// one stops linking (a group never silently reconnects around a gap).
export function removeEntryAt(entries, idx) {
  const list = (Array.isArray(entries) ? entries : []).map((entry) => ({ ...entry }));
  if (idx < 0 || idx >= list.length) return list;
  if (list[idx - 1]) delete list[idx - 1].supersetWithNext;
  list.splice(idx, 1);
  return list;
}

export const DROP_FRACTION = 0.2;
export const dropStep = (pulley) => (pulley === "micro" ? 1.25 : 2.5);

// Prefilled weight of the next drop. Normal: previous - 20%, rounded DOWN to
// the step (2.5; 1.25 for a micro pulley), never below one step. Assisted
// (negative weights): MORE assistance, previous - 20% of |ref| rounded to 2.5
// (more negative). null when there is no previous weight.
export function nextDropWeight(prev, { assisted = false, pulley = null, refNum = null } = {}) {
  if (prev === null || prev === undefined || prev === "" || !Number.isFinite(Number(prev))) return null;
  const p = Number(prev);
  if (assisted) {
    const base = Math.abs(refNum !== null && Number.isFinite(refNum) && refNum !== 0 ? refNum : p);
    const delta = Math.max(2.5, Math.round((DROP_FRACTION * base) / 2.5) * 2.5);
    return p - delta;
  }
  const step = dropStep(pulley);
  return Math.max(step, Math.floor((p * (1 - DROP_FRACTION)) / step + 1e-9) * step);
}

// Indexes (in the sets array) of the working sets that carry the technique.
export function techniqueSetIndexes(technique, sets) {
  const t = normalizeTechnique(technique);
  const out = new Set();
  if (!t) return out;
  const working = [];
  (Array.isArray(sets) ? sets : []).forEach((set, i) => { if (!isWarmupSet(set)) working.push(i); });
  if (working.length === 0) return out;
  if (t.on === "all") working.forEach((i) => out.add(i));
  else out.add(working[working.length - 1]);
  return out;
}

// Keeps the draft sets in line with the entry's technique: carrying sets get
// technique + drops (count rows), the others lose them unless a drop already
// has reps typed. Mutates `sets`; returns true when something changed.
// Drop rows hold {reps, weight, auto}: `auto` weights follow the set weight.
export function syncTechniqueSets(technique, sets, ctx = {}) {
  if (!Array.isArray(sets)) return false;
  const t = normalizeTechnique(technique);
  const targets = techniqueSetIndexes(t, sets);
  let changed = false;
  sets.forEach((set, i) => {
    if (!set) return;
    if (!targets.has(i)) {
      if (set.technique === undefined && set.drops === undefined) return;
      const keep = !isWarmupSet(set) && Array.isArray(set.drops) &&
        set.drops.some((d) => d && d.reps !== null && d.reps !== undefined && d.reps !== "");
      if (!keep) {
        delete set.technique;
        delete set.drops;
        changed = true;
      }
      return;
    }
    let drops = set.technique === t.type && Array.isArray(set.drops) ? set.drops : [];
    if (set.technique === t.type && drops.length === t.count) return;
    drops = drops.slice(0, t.count);
    while (drops.length < t.count) {
      if (t.type === "restpause") {
        drops.push({ reps: null });
      } else {
        const prev = drops.length ? drops[drops.length - 1].weight : set.weight;
        drops.push({ reps: null, weight: nextDropWeight(prev, ctx), auto: true });
      }
    }
    set.technique = t.type;
    set.drops = drops;
    changed = true;
  });
  return changed;
}

// After the parent set's weight changed: untouched (auto) drop weights follow.
// Returns true when something changed.
export function refreshAutoDrops(set, ctx = {}) {
  if (!set || set.technique !== "dropset" || !Array.isArray(set.drops)) return false;
  let changed = false;
  let prev = set.weight;
  set.drops.forEach((drop) => {
    if (drop.auto === true) {
      const w = nextDropWeight(prev, ctx);
      if (w !== drop.weight) { drop.weight = w; changed = true; }
    }
    prev = drop.weight;
  });
  return changed;
}

// ---------- warm-up set (v7.8) ----------
// A day entry may carry `warmup: true|false`. A warm-up set is the first row of
// the card (`warmup: true` on the set); it never counts as training volume.

export const WARMUP_MAX_PER_DAY = 2;
export const WARMUP_REPS = 12;
export const WARMUP_REST_SECS = 60;

export const isWarmupSet = (set) => set?.warmup === true;

// The working (non-warm-up) sets of a draft or log.
export const workingSets = (sets) =>
  (Array.isArray(sets) ? sets : []).filter((set) => !isWarmupSet(set));

const WARMUP_PUSH = new Set(["mus-peito", "mus-ombro-anterior"]);
const WARMUP_PULL = new Set(["mus-dorsais", "mus-costas-superiores"]);
const WARMUP_LOWER = new Set(["mus-quadriceps", "mus-posterior", "mus-gluteos"]);

// Exercise ids of a day that get a warm-up set (max 2). Explicit booleans on
// the entries win: if ANY entry carries one, the day is "manual" and entries
// without the field count as false. Otherwise the default rule applies, by the
// exercise's primary muscle: W1 = first compound entry (push, pull or lower);
// W2 = first later entry from the complementary upper group (after a push
// comes a pull, after a pull a push, after a lower push or pull). Computed at
// read time, never written. exercisesById may be a Map or a plain object.
export function warmupEntryIds(entries, exercisesById) {
  const list = Array.isArray(entries) ? entries : [];
  const getExercise = (id) =>
    exercisesById && typeof exercisesById.get === "function"
      ? exercisesById.get(id)
      : exercisesById?.[id];
  // assisted (counterweight) exercises never get a warm-up set
  const isAssisted = (entry) => getExercise(entry?.exerciseId)?.assisted === true;
  if (list.some((entry) => typeof entry?.warmup === "boolean")) {
    return new Set(
      list
        .filter((entry) => entry?.warmup === true && entry.exerciseId && !isAssisted(entry))
        .map((entry) => entry.exerciseId)
        .slice(0, WARMUP_MAX_PER_DAY)
    );
  }

  const primaryOf = (entry) => getExercise(entry?.exerciseId)?.primaryMuscleId || null;
  const inUpper = (id) => WARMUP_PUSH.has(id) || WARMUP_PULL.has(id);

  const firstIndex = list.findIndex((entry) => {
    if (isAssisted(entry)) return false;
    const primary = primaryOf(entry);
    return inUpper(primary) || WARMUP_LOWER.has(primary);
  });
  if (firstIndex < 0) return new Set();

  const first = primaryOf(list[firstIndex]);
  const wantsSecond = WARMUP_PUSH.has(first)
    ? (id) => WARMUP_PULL.has(id)
    : WARMUP_PULL.has(first)
      ? (id) => WARMUP_PUSH.has(id)
      : inUpper;
  const ids = new Set([list[firstIndex].exerciseId]);
  const second = list.slice(firstIndex + 1).find((entry) => !isAssisted(entry) && wantsSecond(primaryOf(entry)));
  if (second) ids.add(second.exerciseId);
  return ids;
}

// Suggested warm-up set: 30% of the Epley 1RM estimate, rounded DOWN to a
// multiple of 2.5 kg, 12 reps. No usable reference (or a result below 2.5 kg)
// leaves the weight empty. The 1RM stays internal; it is never displayed.
export function warmupSet(refWeightNum, targetReps) {
  const ref = Number(refWeightNum);
  const reps = Number(targetReps);
  let weight = null;
  if (refWeightNum !== null && refWeightNum !== undefined && refWeightNum !== "" &&
      Number.isFinite(ref) && ref > 0) {
    const oneRepMax = ref * (1 + (Number.isFinite(reps) && reps > 0 ? reps : 10) / 30);
    const rounded = Math.floor((oneRepMax * 0.3) / 2.5 + 1e-9) * 2.5;
    if (rounded >= 2.5) weight = rounded;
  }
  return { reps: WARMUP_REPS, weight, done: false, warmup: true };
}

// Resolve the exercise shown and logged for a day entry. The entry keeps its
// original id as its stable draft key; a live __subs target redirects only the
// catalog data and eventual log. A stale target falls back for rendering while
// remaining identifiable through missingSubstitute so finishing can skip it.
export function resolveWorkoutExercise(entry, dayDraft, exercisesById) {
  const getExercise = (id) => {
    if (!id) return null;
    if (exercisesById && typeof exercisesById.get === "function") {
      return exercisesById.get(id) || null;
    }
    return exercisesById?.[id] || null;
  };
  const originalExerciseId = entry?.exerciseId || null;
  const originalExercise = getExercise(originalExerciseId);
  const subs = dayDraft?.__subs;
  const rawSubstituteId = subs && typeof subs === "object" && !Array.isArray(subs)
    ? subs[originalExerciseId]
    : null;
  const requestedSubstituteId =
    typeof rawSubstituteId === "string" && rawSubstituteId && rawSubstituteId !== originalExerciseId
      ? rawSubstituteId
      : null;
  const substituteExercise = getExercise(requestedSubstituteId);

  return {
    originalExerciseId,
    originalExercise,
    requestedSubstituteId,
    substituteExercise,
    exerciseId: substituteExercise?.id || originalExerciseId,
    exercise: substituteExercise || originalExercise,
    substituted: !!substituteExercise,
    missingSubstitute: !!requestedSubstituteId && !substituteExercise,
  };
}

export function swapBackSuggestion({
  entryExerciseId,
  logs,
  cycleStartDate,
  exercisesById,
  excludedIds,
  excludedLogKeys,
}) {
  if (!entryExerciseId || !cycleStartDate) return null;
  const eligibleLogs = (Array.isArray(logs) ? logs : []).filter((log) =>
    log?.date >= cycleStartDate &&
    !excludedLogKeys?.has(`${log.date}|${log.dayId}`)
  );
  const motivatingLog = eligibleLogs
    .filter((log) => log.substitutedForId && log.exerciseId === entryExerciseId)
    .sort((a, b) =>
      b.date.localeCompare(a.date) ||
      tsMillis(b) - tsMillis(a) ||
      String(b.dayId || "").localeCompare(String(a.dayId || ""))
    )[0];
  if (!motivatingLog) return null;

  const originalId = motivatingLog.substitutedForId;
  const original = exercisesById && typeof exercisesById.get === "function"
    ? exercisesById.get(originalId)
    : exercisesById?.[originalId];
  if (
    !original ||
    excludedIds?.has(originalId) ||
    eligibleLogs.some((log) => log.exerciseId === originalId)
  ) return null;

  return {
    originalId,
    originalName: original.name,
    date: motivatingLog.date,
  };
}

// Reserved draft metadata must never make a workout look started.
export function draftHasExerciseSets(dayDraft) {
  if (!dayDraft || typeof dayDraft !== "object" || Array.isArray(dayDraft)) return false;
  return Object.entries(dayDraft).some(([exerciseId, sets]) =>
    !exerciseId.startsWith("__") && Array.isArray(sets) && sets.length > 0
  );
}

// True when a draft holds at least one exercise that "Finalizar treino" would
// record (same rule: recordedSets). Keys starting with "__" are metadata.
export function draftHasRecordableSets(dayDraft) {
  if (!dayDraft || typeof dayDraft !== "object" || Array.isArray(dayDraft)) return false;
  return Object.entries(dayDraft).some(([exerciseId, sets]) =>
    !exerciseId.startsWith("__") && recordedSets(sets).length > 0
  );
}

// Splits a draft key "YYYY-MM-DD|dayId"; null for anything malformed.
export function parseDraftKey(key) {
  if (typeof key !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})\|(.+)$/.exec(key);
  return match ? { date: match[1], dayId: match[2] } : null;
}

// v7.9: drafts from before `today` that still hold recordable sets and whose
// day was never finished. These are offered for registration under their real
// date, oldest first. Malformed keys/values are ignored.
export function pendingRecoveries(drafts, today, sessions) {
  if (!drafts || typeof drafts !== "object") return [];
  const finished = new Set(
    (Array.isArray(sessions) ? sessions : [])
      .filter((session) => session && session.date && session.dayId)
      .map((session) => `${session.date}|${session.dayId}`)
  );
  return Object.keys(drafts)
    .map((key) => {
      const parsed = parseDraftKey(key);
      return parsed ? { key, date: parsed.date, dayId: parsed.dayId } : null;
    })
    .filter((item) =>
      item &&
      item.date < today &&
      draftHasRecordableSets(drafts[item.key]) &&
      !finished.has(`${item.date}|${item.dayId}`)
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.dayId.localeCompare(b.dayId));
}

export function effectiveDayEntries(day, dayDraft) {
  return Array.isArray(dayDraft?.__entries) ? dayDraft.__entries : day?.entries || [];
}

// Draft sets are the local working copy of a workout in progress (they only
// become logs on "Finalizar treino"). A set is recorded only when checked.
export function draftSetDone(set) {
  return set?.done === true;
}

// "Done" means every WORKING set is checked; the warm-up set is ignored.
export function draftAllDone(sets) {
  const working = workingSets(sets);
  return working.length > 0 && working.every(draftSetDone);
}

// The sets that "Finalizar treino" writes to the history: checked sets only.
// An exercise with no checked WORKING set records nothing (a lone checked
// warm-up is dropped); otherwise a checked warm-up set is kept, first.
export function recordedSets(sets) {
  const checked = (Array.isArray(sets) ? sets : []).filter(draftSetDone);
  if (!checked.some((s) => !isWarmupSet(s))) return [];
  const mapped = checked.map((s) => {
    const base = {
      reps: Number.isFinite(Number(s.reps)) ? Number(s.reps) : null,
      weight: s.weight === null || s.weight === undefined || s.weight === "" ? null : Number(s.weight),
      done: true,
      ...(isWarmupSet(s) ? { warmup: true } : {}),
    };
    // technique sub-rows: empty-reps rows are left out; none left = a normal set
    if (!isWarmupSet(s) && (s.technique === "dropset" || s.technique === "restpause") && Array.isArray(s.drops)) {
      const drops = s.drops
        .map(cloneDrop)
        .filter((d) => d.reps !== null)
        .map((d) => ({ reps: d.reps, weight: s.technique === "restpause" ? base.weight : d.weight }));
      if (drops.length > 0) return { ...base, technique: s.technique, drops };
    }
    return base;
  });
  return [...mapped.filter(isWarmupSet), ...mapped.filter((s) => !isWarmupSet(s))];
}

// Seed a draft from an already-saved log (e.g. the day was finished, reopened
// and storage was cleared): keeps values and done flags (missing = done).
export function draftFromLog(log) {
  return cloneSets(log?.sets);
}

// "3×12": always a single rep number.
export function targetLabel(entry) {
  if (!entry || !entry.targetSets) return "";
  return `${entry.targetSets}×${entryReps(entry)}`;
}

const fmtKg = (w) => `${fmtWeightNum(w)}kg`;

// Structured set summaries for renderers that style weight and reps separately.
// Weightless sets keep their useful reps value on its own.
export function setsParts(sets) {
  const list = cloneSets(sets).filter((s) => s.reps !== null || s.weight !== null);
  // the warm-up set (if any) always reads first
  return [...list.filter(isWarmupSet), ...list.filter((s) => !isWarmupSet(s))].map((s) => ({
    weight: s.weight === null ? "" : fmtKg(s.weight),
    reps: s.reps === null ? "?" : String(s.reps),
    warmup: isWarmupSet(s),
    extra: techniqueExtra(s),
  }));
}

// "↓8×32kg ↓6×25kg" (drop set) or "+ 4 + 3 rp" (rest-pause) to follow a set's
// own text; "" for a normal set. Weights keep the assisted minus sign.
export function techniqueExtra(set) {
  if (!set || !Array.isArray(set.drops) || set.drops.length === 0) return "";
  const drops = set.drops.map(cloneDrop).filter((d) => d.reps !== null);
  if (drops.length === 0) return "";
  if (set.technique === "restpause") {
    return `${drops.map((d) => `+ ${d.reps}`).join(" ")} rp`;
  }
  if (set.technique === "dropset") {
    return drops.map((d) => (d.weight !== null ? `↓${d.reps}×${fmtKg(d.weight)}` : `↓${d.reps}`)).join(" ");
  }
  return "";
}

// Plain-text equivalent used by history, summaries and catalog rows.
// The warm-up set reads "Aq 12×25kg"; a technique set reads
// "10×40kg ↓8×32kg ↓6×25kg" or "10×40kg + 4 + 3 rp".
export function setsLabel(sets) {
  return setsParts(sets)
    .map((s) => {
      const text = s.weight ? `${s.reps}×${s.weight}` : s.reps;
      const full = s.extra ? `${text} ${s.extra}` : text;
      return s.warmup ? `Aq ${full}` : full;
    })
    .join(" · ");
}

// Heaviest weight in a log's sets, or null if none are numeric.
export function topWeight(log) {
  let top = null;
  for (const s of log.sets || []) {
    if (isWarmupSet(s)) continue;
    const w = Number(s.weight);
    if (Number.isFinite(w) && s.weight !== null && s.weight !== "" && (top === null || w > top)) top = w;
  }
  return top;
}

// Group logs into sessions (one per date + dayId), newest first.
// Labels come from the log snapshots so deleted days/programs keep working.
export function groupSessions(logs) {
  const map = new Map();
  for (const log of logs) {
    const key = `${log.date}|${log.dayId}`;
    if (!map.has(key)) {
      map.set(key, {
        date: log.date,
        dayId: log.dayId,
        dayName: log.dayName || "Treino",
        programName: log.programName || "",
        logs: [],
      });
    }
    const s = map.get(key);
    s.logs.push(log);
    if (log.dayName) s.dayName = log.dayName;
    if (log.programName) s.programName = log.programName;
    s.gym = logGym(log);
  }
  const sessions = [...map.values()];
  sessions.forEach((s) => s.logs.sort((a, b) => tsMillis(a) - tsMillis(b)));
  sessions.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.dayId.localeCompare(b.dayId)));
  return sessions;
}

// Every logged session for one exercise, newest first, with the sets kept
// separate (same formatting as setsParts) so the history can list them one
// per line. Labels come from the log snapshots, so a deleted day or program
// still reads correctly.
export function exerciseHistory(logs, exerciseId) {
  return (logs || [])
    .filter((log) => log.exerciseId === exerciseId)
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || tsMillis(b) - tsMillis(a))
    .map((log) => ({
      id: log.id,
      date: log.date,
      gym: logGym(log),
      dayName: log.dayName || "",
      programName: log.programName || "",
      sets: cloneSets(log.sets).map((s) => ({
        weight: s.weight === null ? "" : fmtKg(s.weight),
        reps: s.reps === null ? "?" : String(s.reps),
        done: s.done,
        warmup: isWarmupSet(s),
        extra: techniqueExtra(s),
      })),
    }));
}

// [{date, weight}] of the heaviest set per date for one exercise, ascending.
export function progressionSeries(logs, exerciseId) {
  const byDate = new Map();
  for (const log of logs) {
    if (log.exerciseId !== exerciseId) continue;
    const top = topWeight(log);
    if (top === null) continue;
    const cur = byDate.get(log.date);
    if (cur === undefined || top > cur) byDate.set(log.date, top);
  }
  return [...byDate.entries()]
    .map(([date, weight]) => ({ date, weight }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

// Distinct exercises present in the log history (works for deleted
// exercises too, via the name snapshot). Newest name wins.
export function exercisesFromLogs(logs) {
  const map = new Map(); // exerciseId -> {exerciseId, name, lastDate}
  for (const log of logs) {
    const cur = map.get(log.exerciseId);
    if (!cur || log.date > cur.lastDate) {
      map.set(log.exerciseId, {
        exerciseId: log.exerciseId,
        name: log.exerciseName || log.exerciseId,
        lastDate: log.date,
      });
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "pt"));
}

// Distinct trained days per week for the last nWeeks (including the current
// one), combining workout logs with optional extra date strings.
// oldest first: [{start, label, count}].
export function weeklyFrequency(logs, nWeeks, today, extraDates = []) {
  const trainedDates = new Set();
  for (const log of logs) if (log.date) trainedDates.add(log.date);
  for (const date of extraDates) if (date) trainedDates.add(date);
  const thisWeek = weekStartStr(today);
  const weeks = [];
  for (let i = nWeeks - 1; i >= 0; i--) {
    const start = addDaysStr(thisWeek, -7 * i);
    weeks.push({ start, label: fmtDate(start), count: 0 });
  }
  const first = weeks[0].start;
  for (const date of trainedDates) {
    const ws = weekStartStr(date);
    if (ws < first) continue;
    const w = weeks.find((x) => x.start === ws);
    if (w) w.count++;
  }
  return weeks;
}

// Completed set volume attributed to each muscle in an inclusive date range.
// The returned array is [{muscleId, total, exercises: [{exerciseId, name,
// sets, factor, contribution}]}]. Exercise names always come from the live
// catalog, and logs for exercises no longer in that catalog are ignored.
export function muscleSetsRange(logs, exercisesById, startDate, endDate) {
  const exerciseSets = new Map();

  for (const log of logs || []) {
    if (!log?.date || log.date < startDate || log.date > endDate) continue;
    const exercise = exercisesById?.get(log.exerciseId);
    if (!exercise) continue;
    const sets = (Array.isArray(log.sets) ? log.sets : [])
      .filter((set) => set?.done !== false && !isWarmupSet(set)).length;
    if (!sets) continue;

    const current = exerciseSets.get(log.exerciseId);
    if (current) current.sets += sets;
    else exerciseSets.set(log.exerciseId, { exercise, sets });
  }

  const byMuscle = new Map();
  const addContribution = (muscleId, exerciseId, exercise, sets, factor) => {
    if (!muscleId) return;
    if (!byMuscle.has(muscleId)) {
      byMuscle.set(muscleId, { muscleId, total: 0, exercises: [] });
    }
    const muscle = byMuscle.get(muscleId);
    const contribution = sets * factor;
    muscle.total += contribution;
    muscle.exercises.push({
      exerciseId,
      name: exercise.name || exerciseId,
      sets,
      factor,
      contribution,
    });
  };

  exerciseSets.forEach(({ exercise, sets }, exerciseId) => {
    addContribution(exercise.primaryMuscleId, exerciseId, exercise, sets, 1);
    (Array.isArray(exercise.secondaryMuscleIds) ? exercise.secondaryMuscleIds : [])
      .forEach((muscleId) => addContribution(muscleId, exerciseId, exercise, sets, 0.5));
  });

  return [...byMuscle.values()];
}

export function weeklyMuscleSets(logs, exercisesById, weekStart) {
  return muscleSetsRange(logs, exercisesById, weekStart, addDaysStr(weekStart, 6));
}

export function dailyMuscleSets(logs, exercisesById, date) {
  return muscleSetsRange(logs, exercisesById, date, date);
}

// Cardio minutes per week for the last nWeeks (including the current one),
// oldest first. Multiple entries on the same date are summed into one day.
export function weeklyCardio(cardio, nWeeks = 12, today = todayStr()) {
  const thisWeek = weekStartStr(today);
  const weeks = [];
  const byStart = new Map();
  for (let i = nWeeks - 1; i >= 0; i--) {
    const weekStart = addDaysStr(thisWeek, -7 * i);
    const week = { weekStart, totalMinutes: 0, days: [] };
    weeks.push(week);
    byStart.set(weekStart, week);
  }

  const daily = new Map();
  for (const entry of cardio || []) {
    if (!entry.date) continue;
    const minutes = Math.max(0, Math.floor(Number(entry.minutes)) || 0);
    if (!minutes) continue;
    daily.set(entry.date, (daily.get(entry.date) || 0) + minutes);
  }
  for (const [date, minutes] of daily) {
    const week = byStart.get(weekStartStr(date));
    if (!week) continue;
    week.days.push({ date, minutes });
    week.totalMinutes += minutes;
  }
  weeks.forEach((week) => week.days.sort((a, b) => a.date.localeCompare(b.date)));
  return weeks;
}

// Cardio minutes per day for the last nDays (including today), oldest first.
export function dailyCardio(cardio, nDays = 14, today = todayStr()) {
  const days = [];
  const byDate = new Map();
  for (let i = Math.max(0, Math.floor(nDays)) - 1; i >= 0; i--) {
    const date = addDaysStr(today, -i);
    const day = { date, label: fmtDateShortMonth(date), minutes: 0 };
    days.push(day);
    byDate.set(date, day);
  }
  for (const entry of cardio || []) {
    const day = byDate.get(entry.date);
    if (!day) continue;
    day.minutes += Math.max(0, Math.floor(Number(entry.minutes)) || 0);
  }
  return days;
}

// Cardio minutes per calendar month for the last nMonths (including the
// current month), oldest first. Month keys use local date parts.
export function monthlyCardio(cardio, nMonths = 6, today = todayStr()) {
  const current = dateFromStr(today);
  const months = [];
  const byKey = new Map();
  for (let i = Math.max(0, Math.floor(nMonths)) - 1; i >= 0; i--) {
    const date = new Date(current.getFullYear(), current.getMonth() - i, 1);
    const monthKey = `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
    const month = {
      monthKey,
      label: `${MONTHS[date.getMonth()]}/${String(date.getFullYear()).slice(-2)}`,
      minutes: 0,
    };
    months.push(month);
    byKey.set(monthKey, month);
  }
  for (const entry of cardio || []) {
    const month = byKey.get(String(entry.date || "").slice(0, 7));
    if (!month) continue;
    month.minutes += Math.max(0, Math.floor(Number(entry.minutes)) || 0);
  }
  return months;
}

// ---------- sorting ----------

export const sortByOrder = (list) =>
  [...list].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.name || "").localeCompare(b.name || "", "pt"));

// Display-only ordering: the favorite program first, the rest by `order`.
// Never mutates `order`. If corrupt data carries several favorites, the one
// that sorts first by `order` wins and the others fall back to plain order.
export const sortProgramsFavoriteFirst = (programs) => {
  const ordered = sortByOrder(programs);
  const favorite = ordered.find((p) => p.favorite === true);
  if (!favorite) return ordered;
  return [favorite, ...ordered.filter((p) => p !== favorite)];
};

// Id of the favorite program in a list (same winner rule as above), or null.
export const favoriteProgramId = (programs) => {
  const favorite = sortByOrder(programs).find((p) => p.favorite === true);
  return favorite ? favorite.id : null;
};

export const sortExercises = (list) =>
  [...list].sort((a, b) => (a.nameLower || "").localeCompare(b.nameLower || "", "pt"));

// ---------- working load, reference proposals and load insights (v7.8-C) ----------

// Numeric weight of a checked, non-warm-up set, or null. A missing `done`
// counts as done (legacy logs); an explicit false is pending and ignored.
// For assisted exercises (negative weights, 0 = no assistance) every finite
// weight counts; otherwise only weight > 0.
function workingWeight(set, assisted = false) {
  if (!set || set.done === false || isWarmupSet(set)) return null;
  const raw = set.weight;
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") return null;
  const weight = Number(raw);
  return Number.isFinite(weight) && (assisted || weight > 0) ? weight : null;
}

const round2 = (n) => Math.round(n * 100) / 100;

// The load of one session of an exercise: the highest weight reached in at
// least 2 working sets (the SECOND highest weight); a single weighted set is
// its own load. [60,65,62.5] -> 62.5, [60,60,60] -> 60, [65,60] -> 60,
// [70] -> 70. Warm-up, pending and weightless sets are ignored; none -> null.
export function workingLoad(sets, assisted = false) {
  const weights = (Array.isArray(sets) ? sets : [])
    .map((set) => workingWeight(set, assisted))
    .filter((weight) => weight !== null)
    .sort((a, b) => b - a);
  if (weights.length === 0) return null;
  return weights.length === 1 ? weights[0] : weights[1];
}

// Reference-weight proposals for a finished workout. Each plan is
// {exerciseId, name, refWeight, sets} (sets = the recorded sets). A proposal
// exists when at least 2 checked working sets are heavier than the current
// reference (every weighted set counts when there is no reference); the new
// reference is the workingLoad of the sets. One set above never proposes.
// Returns [{exerciseId, name, from (number|null), to, delta (number|null)}],
// plan order kept; if an exercise shows up twice the last plan wins, like
// the log it overwrites.
export function refProposals(plans) {
  const byExercise = new Map();
  for (const plan of plans || []) {
    if (!plan?.exerciseId) continue;
    const assisted = plan.assisted === true;
    const parsed = parseRefWeight(plan.refWeight);
    const from = parsed !== null && (assisted || parsed > 0) ? parsed : null;
    const weights = (Array.isArray(plan.sets) ? plan.sets : [])
      .map((set) => workingWeight(set, assisted))
      .filter((weight) => weight !== null);
    const above = from === null ? weights : weights.filter((weight) => weight > from);
    if (above.length < 2) {
      byExercise.set(plan.exerciseId, null);
      continue;
    }
    const to = workingLoad(plan.sets, assisted);
    byExercise.set(plan.exerciseId, {
      exerciseId: plan.exerciseId,
      name: plan.name || plan.exerciseId,
      assisted,
      from,
      to,
      delta: from === null ? null : round2(to - from),
    });
  }
  return [...byExercise.values()].filter(Boolean);
}

const DAY_MS = 86400000;
const dayNumber = (dateStr) => {
  const [y, m, d] = String(dateStr).slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
};

export const STALL_MIN_DAYS = 30; // best load set at least this long ago
export const STALL_RECENT_DAYS = 21; // and trained within this window
export const STALL_STEP = 2.5; // suggested next load

// Load history of every exercise, derived from the logs only.
//  progressions: sessions whose load is strictly above the best of all earlier
//    sessions of that exercise (the first session never counts, nor does a
//    return to an old load after a drop). Newest first.
//    [{date, exerciseId, name, from, to, delta}]
//  stalled: exercises last trained within STALL_RECENT_DAYS of `today`, whose
//    best load was reached at least STALL_MIN_DAYS ago (date of its last
//    progression, or of its first session) with >= 2 sessions since (the
//    session that set it included). Longest-stalled first.
//    [{exerciseId, name, load, since, days, sessions, suggestion}]
// Two logs of one exercise on the same date count as one session (the max).
// exercisesById may be a Map or a plain object; names fall back to the log
// snapshot.
export function loadInsights(logs, exercisesById, today) {
  const getExercise = (id) =>
    exercisesById && typeof exercisesById.get === "function"
      ? exercisesById.get(id)
      : exercisesById?.[id];

  // assisted = the catalog flag; a deleted exercise falls back to "has any
  // negative weight in its logs"
  const negativeIds = new Set();
  for (const log of logs || []) {
    if ((log?.sets || []).some((s) => Number(s?.weight) < 0 && s?.weight !== null)) {
      negativeIds.add(log.exerciseId);
    }
  }
  const isAssisted = (id) => {
    const ex = getExercise(id);
    return ex ? ex.assisted === true : negativeIds.has(id);
  };

  const byExercise = new Map();
  for (const log of logs || []) {
    if (!log?.exerciseId || !log.date) continue;
    const load = workingLoad(log.sets, isAssisted(log.exerciseId));
    if (load === null) continue;
    let entry = byExercise.get(log.exerciseId);
    if (!entry) {
      entry = { sessions: new Map(), snapshotName: "", snapshotDate: "" };
      byExercise.set(log.exerciseId, entry);
    }
    const current = entry.sessions.get(log.date);
    if (current === undefined || load > current) entry.sessions.set(log.date, load);
    if (log.exerciseName && log.date >= entry.snapshotDate) {
      entry.snapshotName = log.exerciseName;
      entry.snapshotDate = log.date;
    }
  }

  const progressions = [];
  const stalled = [];
  const todayNumber = dayNumber(today);
  for (const [exerciseId, entry] of byExercise) {
    const name = getExercise(exerciseId)?.name || entry.snapshotName || exerciseId;
    const sessions = [...entry.sessions.entries()]
      .map(([date, load]) => ({ date, load }))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    let best = -Infinity;
    let bestDate = null;
    sessions.forEach((session, index) => {
      if (session.load <= best) return;
      if (index > 0) {
        progressions.push({
          date: session.date,
          exerciseId,
          name,
          assisted: isAssisted(exerciseId),
          from: best,
          to: session.load,
          delta: round2(session.load - best),
        });
      }
      best = session.load;
      bestDate = session.date;
    });

    const last = sessions[sessions.length - 1];
    const sinceLast = todayNumber - dayNumber(last.date);
    const days = todayNumber - dayNumber(bestDate);
    const sessionsSince = sessions.filter((session) => session.date >= bestDate).length;
    const assisted = isAssisted(exerciseId);
    // an assisted exercise already at 0 (no counterweight) cannot go lighter
    if (assisted && best >= 0) continue;
    if (sinceLast <= STALL_RECENT_DAYS && days >= STALL_MIN_DAYS && sessionsSince >= 2) {
      stalled.push({
        exerciseId,
        name,
        assisted,
        load: best,
        since: bestDate,
        days,
        sessions: sessionsSince,
        suggestion: assisted ? Math.min(0, round2(best + STALL_STEP)) : round2(best + STALL_STEP),
      });
    }
  }

  progressions.sort(
    (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || a.name.localeCompare(b.name, "pt")
  );
  stalled.sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, "pt"));
  return { stalled, progressions };
}

// ---------- exercise search by name or muscle (v8.1) ----------

// Short synonyms -> normalized muscle-name fragments (resolved against the
// live muscle list by name, with the seed id as a fallback).
const MUSCLE_SYNONYMS = {
  costas: [["dorsais", "mus-dorsais"]],
  trapezio: [["costas superiores", "mus-costas-superiores"]],
  lats: [["dorsais", "mus-dorsais"]],
  dorsal: [["dorsais", "mus-dorsais"]],
  perna: [
    ["quadriceps", "mus-quadriceps"],
    ["posterior de coxa", "mus-posterior"],
    ["gluteos", "mus-gluteos"],
    ["adutores", "mus-adutores"],
    ["panturrilha", "mus-panturrilha"],
  ],
  braco: [
    ["biceps", "mus-biceps"],
    ["triceps", "mus-triceps"],
    ["antebraco", "mus-antebraco"],
  ],
  abs: [["abdomen", "mus-abdomen"]],
  abdominal: [["abdomen", "mus-abdomen"]],
  lombar: [["lombar", "mus-lombar"]],
};

function matchingMuscleIds(muscles, q) {
  const ids = new Set();
  if (q.length < 3) return ids;
  muscles.forEach((m) => {
    const name = normalize(m.name);
    const words = name.split(/[^a-z]+/).filter((w) => w.length >= 4);
    if (name.includes(q) || words.some((w) => q.includes(w))) ids.add(m.id);
  });
  Object.entries(MUSCLE_SYNONYMS).forEach(([key, targets]) => {
    const hit = q === key || q === key + "s" || (q.length >= 4 && key.startsWith(q));
    if (!hit) return;
    targets.forEach(([frag, fallbackId]) => {
      const found = muscles.filter((m) => normalize(m.name).includes(frag));
      if (found.length > 0) found.forEach((m) => ids.add(m.id));
      else if (muscles.some((m) => m.id === fallbackId)) ids.add(fallbackId);
    });
  });
  return ids;
}

// -> [{exercise, match: "name"|"primary"|"secondary", muscleId|null}].
// Name matches first, then primary-muscle, then secondary-muscle; each block
// in sortExercises order; each exercise appears once (best reason).
export function searchExercisesByText(exercises, muscles, query) {
  const q = normalize(query);
  if (!q) return [];
  const muscleIds = matchingMuscleIds(muscles || [], q);
  const blocks = { name: [], primary: [], secondary: [] };
  sortExercises(exercises || []).forEach((ex) => {
    if ((ex.nameLower || normalize(ex.name)).includes(q)) {
      blocks.name.push({ exercise: ex, match: "name", muscleId: null });
    } else if (muscleIds.has(ex.primaryMuscleId)) {
      blocks.primary.push({ exercise: ex, match: "primary", muscleId: ex.primaryMuscleId });
    } else {
      const sec = (ex.secondaryMuscleIds || []).find((id) => muscleIds.has(id));
      if (sec) blocks.secondary.push({ exercise: ex, match: "secondary", muscleId: sec });
    }
  });
  return [...blocks.name, ...blocks.primary, ...blocks.secondary];
}

// ---------- v8.1: muscle review (one-time migration gym:muscles-v8-1) ----------
// Ids are PRODUCTION ids. An update applies only when the exercise's CURRENT
// primary muscle and secondary set (order ignored) equal `before` exactly.
const mus = (key) => `mus-${key}`;
export const MUSCLE_REVIEW_V81 = [
  { id: "ex-remada_alta_articulada_maquina", before: { primary: mus("costas-superiores"), secondary: [mus("ombro-posterior"), mus("biceps")] }, after: { primary: mus("dorsais"), secondary: [mus("costas-superiores"), mus("biceps")] } },
  { id: "MHeFrDckLVAjc2EgTZO9", before: { primary: mus("costas-superiores"), secondary: [] }, after: { primary: mus("costas-superiores"), secondary: [mus("dorsais"), mus("biceps"), mus("ombro-posterior")] } },
  { id: "ex-hack_squat", before: { primary: mus("quadriceps"), secondary: [mus("gluteos")] }, after: { primary: mus("quadriceps"), secondary: [mus("gluteos"), mus("adutores")] } },
  { id: "ex-agachamento_bulgaro", before: { primary: mus("quadriceps"), secondary: [mus("gluteos")] }, after: { primary: mus("quadriceps"), secondary: [mus("gluteos"), mus("adutores")] } },
  { id: "ex-afundo_halteres", before: { primary: mus("quadriceps"), secondary: [] }, after: { primary: mus("quadriceps"), secondary: [mus("gluteos"), mus("adutores")] } },
  { id: "R05NO33JdTeLAIkNlPFb", before: { primary: mus("quadriceps"), secondary: [] }, after: { primary: mus("quadriceps"), secondary: [mus("gluteos"), mus("adutores")] } },
  { id: "mLHZ43JYXVnd5V8A30b0", before: { primary: mus("dorsais"), secondary: [] }, after: { primary: mus("dorsais"), secondary: [mus("biceps")] } },
  { id: "wisiolXcxqhBRs8meVhA", before: { primary: mus("dorsais"), secondary: [] }, after: { primary: mus("dorsais"), secondary: [mus("biceps")] } },
  { id: "6PSpWbhd9vGGo51d5Hrt", before: { primary: mus("dorsais"), secondary: [] }, after: { primary: mus("dorsais"), secondary: [mus("biceps"), mus("costas-superiores")] } },
  { id: "FblqP5FxxNTJG3Isnpho", before: { primary: mus("ombro-anterior"), secondary: [] }, after: { primary: mus("ombro-anterior"), secondary: [mus("ombro-lateral"), mus("triceps")] } },
  { id: "5asqlYxhgSf2Vclo4UPK", before: { primary: mus("biceps"), secondary: [] }, after: { primary: mus("biceps"), secondary: [mus("antebraco")] } },
  { id: "om1q1u94rEnhEdfkjehg", before: { primary: mus("biceps"), secondary: [] }, after: { primary: mus("biceps"), secondary: [mus("antebraco")] } },
  { id: "MjzjOM4mABVL8Fp3gSHQ", before: { primary: mus("biceps"), secondary: [] }, after: { primary: mus("biceps"), secondary: [mus("antebraco")] } },
  { id: "sJWi25Kw1mlIfofjPBXZ", before: { primary: mus("ombro-anterior"), secondary: [] }, after: { primary: mus("ombro-posterior"), secondary: [] } },
];
export const MUSCLE_REVIEW_DELETE_Y_RAISE = "jZL20Eq6MSveybTJ05xc";
export const MUSCLE_REVIEW_DUPLICATE_ID = "ex-rosca_martelo_halteres";
export const MUSCLE_REVIEW_SURVIVOR_ID = "5asqlYxhgSf2Vclo4UPK";

// Returns { updates: [{id, primaryMuscleId, secondaryMuscleIds}],
//   deletes: [{id, dayPatches, similarExerciseIds, twinExerciseIds}],
//   similarSwaps: [{id, similarIds}] (full final array, deleted ids removed),
//   skipped: [{id, reason}] }. Pure: inputs are never mutated.
export function resolveMuscleReview(exercises, days, logs) {
  const exList = Array.isArray(exercises) ? exercises : [];
  const byId = new Map(exList.map((e) => [e.id, e]));
  const updates = [];
  const skipped = [];
  const sameSet = (a, b) => {
    const sa = new Set(a || []);
    const sb = new Set(b || []);
    return sa.size === sb.size && [...sa].every((x) => sb.has(x));
  };

  MUSCLE_REVIEW_V81.forEach(({ id, before, after }) => {
    const ex = byId.get(id);
    if (!ex) return skipped.push({ id, reason: "ausente" });
    if (ex.primaryMuscleId !== before.primary || !sameSet(ex.secondaryMuscleIds, before.secondary)) {
      return skipped.push({ id, reason: "estado atual diferente do esperado" });
    }
    updates.push({ id, primaryMuscleId: after.primary, secondaryMuscleIds: [...after.secondary] });
  });

  // Which exercises to delete.
  const deleteIds = [];
  if (byId.has(MUSCLE_REVIEW_DELETE_Y_RAISE)) deleteIds.push(MUSCLE_REVIEW_DELETE_Y_RAISE);
  const dupId = MUSCLE_REVIEW_DUPLICATE_ID;
  if (byId.has(dupId)) {
    const usedInLogs = (logs || []).some((l) => l.exerciseId === dupId || l.substitutedForId === dupId);
    const usedInDays = (days || []).some((d) => (d.entries || []).some((e) => e.exerciseId === dupId));
    if (usedInLogs || usedInDays) {
      skipped.push({ id: dupId, reason: usedInLogs ? "tem logs" : "está em dias" });
    } else {
      deleteIds.push(dupId);
    }
  }
  const deleteSet = new Set(deleteIds);

  // Working copy of day entries so two deletes touching one day compose.
  const workDays = new Map((days || []).map((d) => [d.id, d.entries || []]));
  const deletes = deleteIds.map((id) => {
    const ex = byId.get(id);
    const dayPatches = [];
    workDays.forEach((entries, dayId) => {
      if (!entries.some((e) => e.exerciseId === id)) return;
      let list = entries;
      for (let i = list.findIndex((e) => e.exerciseId === id); i >= 0; i = list.findIndex((e) => e.exerciseId === id)) {
        list = removeEntryAt(list, i);
      }
      list = sanitizeSupersets(list);
      workDays.set(dayId, list);
      dayPatches.push({ dayId, entries: list });
    });
    const similarExerciseIds = [...new Set([
      ...(ex.similarIds || []),
      ...exList.filter((o) => (o.similarIds || []).includes(id)).map((o) => o.id),
    ])].filter((x) => x !== id && byId.has(x) && !deleteSet.has(x));
    const twinExerciseIds = [...new Set([
      ...(ex.pulleyTwinId ? [ex.pulleyTwinId] : []),
      ...exList.filter((o) => o.pulleyTwinId === id).map((o) => o.id),
    ])].filter((x) => x !== id && byId.has(x) && !deleteSet.has(x));
    return { id, dayPatches, similarExerciseIds, twinExerciseIds };
  });

  // Duplicate deleted: whoever listed it as similar gets the survivor instead.
  const similarSwaps = [];
  if (deleteSet.has(dupId) && byId.has(MUSCLE_REVIEW_SURVIVOR_ID)) {
    exList.forEach((o) => {
      if (deleteSet.has(o.id) || !(o.similarIds || []).includes(dupId)) return;
      const next = [];
      (o.similarIds || []).forEach((sid) => {
        const mapped = sid === dupId ? MUSCLE_REVIEW_SURVIVOR_ID : sid;
        if (deleteSet.has(mapped) || mapped === o.id || next.includes(mapped)) return;
        next.push(mapped);
      });
      similarSwaps.push({ id: o.id, similarIds: next });
    });
  }
  return { updates, deletes, similarSwaps, skipped };
}
