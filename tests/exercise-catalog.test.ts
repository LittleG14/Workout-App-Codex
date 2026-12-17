import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WEIGHT_EXERCISES, CIRCUIT_EXERCISES, YOGA_CORE_POSES, YOGA_FLEX_POSES,
  CARDIO_RUNNING, CARDIO_MIXED, MOBILITY_EXERCISES, WORKOUT_TYPE_MUSCLES,
  generateWorkout, pickRandomNewExercise, findReplacementExercise, rebalanceCircuit,
  type Exercise, type GeneratedWorkout, type WeightLiftingType,
} from '../lib/exercises';
import { isExerciseEligible } from '../lib/equipment-eligibility';
import {
  AVAILABLE_EQUIPMENT_OPTIONS, EQUIPMENT_METADATA_KEY, equipmentPreferencesFromMetadata,
  normalizeEquipment, validateEquipmentPreferences,
} from '../shared/equipment';
import { computePRs } from '../lib/personal-records';
import { createCircuitSession, validateCircuitSession } from '../lib/circuit-session';

const liftingNames = [
  'Single-Arm Landmine Press', 'Half-Kneeling Landmine Press', 'Meadows Row',
  'Landmine Squat', 'Landmine Reverse Lunge', 'Landmine Rotation',
  'Incline Barbell Bench Press', 'Barbell Floor Press', 'Sumo Deadlift',
  'Flat Dumbbell Bench Press', 'Dumbbell Floor Press', 'Chest-Supported Dumbbell Row',
  'Dumbbell Pullover', 'Goblet Squat', 'Dumbbell Romanian Deadlift',
  'Dumbbell Single-Leg Romanian Deadlift', 'Dumbbell Step-Up', 'Dumbbell Reverse Lunge',
  'Standing Dumbbell Calf Raise', 'Suitcase Carry', 'Overhead Cable Triceps Extension',
  'Cable Pull-Through', 'Pallof Press', 'Cable Wood Chop', 'Reverse Pec Deck',
  'Hip Abduction Machine', 'Hip Adduction Machine', 'Nordic Hamstring Curl', 'Side Plank', 'Dead Bug',
];
const circuitNames = [
  'Burpee Broad Jumps', 'Mountain Climbers', 'Bear Crawl', 'Shuttle Runs',
  'Dumbbell Thrusters', 'Dumbbell Devil Press', 'Kettlebell Clean and Press',
  'Kettlebell Front Rack Carry', 'Box Step-Overs', 'Burpee Box Jump-Overs',
  'Single Unders', 'Sandbag Bear-Hug Carry',
];
const pref = (availableEquipment: string[]) => validateEquipmentPreferences({ configured: true, availableEquipment });
const complete = pref([...AVAILABLE_EQUIPMENT_OPTIONS]);
const lifting = (name: string) => WEIGHT_EXERCISES.find(e => e.name === name)!;
const flatten = (w: GeneratedWorkout) => [
  ...w.exercises, ...(w.supersets ?? []).flatMap(p => [p.exerciseA, p.exerciseB]),
  ...(w.circuitBlocks ?? []).flatMap(b => b.exercises),
].map(e => e.exercise);

test('all 42 approved movements occur exactly once in their intended catalog with stable next IDs', () => {
  assert.equal(liftingNames.length, 30); assert.equal(circuitNames.length, 12);
  for (const [names, catalog, prefix, first] of [
    [liftingNames, WEIGHT_EXERCISES, 'e', 71], [circuitNames, CIRCUIT_EXERCISES, 'c', 25],
  ] as const) names.forEach((name, i) => {
    const matches = catalog.filter(e => e.name === name);
    assert.equal(matches.length, 1, name);
    assert.equal(matches[0].id, `${prefix}${first + i}`, name);
    assert.ok(matches[0].muscles.length);
    assert.ok(matches[0].muscles.every(m => Object.values(WORKOUT_TYPE_MUSCLES).some(ms => ms.includes(m)) || m === 'full_body'));
    assert.equal(normalizeEquipment(matches[0].equipment), matches[0].equipment, name);
  });
  assert.equal(WEIGHT_EXERCISES.length, 100); assert.equal(CIRCUIT_EXERCISES.length, 36);
  const all = [...WEIGHT_EXERCISES, ...CIRCUIT_EXERCISES, ...YOGA_CORE_POSES,
    ...YOGA_FLEX_POSES, ...CARDIO_RUNNING, ...CARDIO_MIXED, ...MOBILITY_EXERCISES];
  assert.equal(new Set(all.map(e => e.id)).size, all.length);
  assert.equal(new Set(WEIGHT_EXERCISES.map(e => e.name.toLowerCase())).size, WEIGHT_EXERCISES.length);
  assert.equal(new Set(CIRCUIT_EXERCISES.map(e => e.name.toLowerCase())).size, CIRCUIT_EXERCISES.length);
  // Related movements in other categories keep their original IDs.
  assert.equal(CARDIO_MIXED.find(e => e.name === 'Mountain Climbers')?.id, 'cm10');
  assert.equal(MOBILITY_EXERCISES.find(e => e.name === 'Bear Crawls')?.id, 'mob17');
});

test('Landmine is independently selectable and includes the anchored barbell, while T-Bar remains unchanged', () => {
  assert.ok(AVAILABLE_EQUIPMENT_OPTIONS.includes('Landmine'));
  const landmine = WEIGHT_EXERCISES.filter(e => e.equipment === 'Landmine');
  assert.equal(landmine.length, 6);
  for (const e of landmine) {
    assert.equal(isExerciseEligible(e, pref(['Barbell'])), false, e.name);
    assert.equal(isExerciseEligible(e, pref(['Landmine'])), true, e.name);
    assert.equal(isExerciseEligible(e, pref([])), false, e.name);
  }
  assert.deepEqual(WEIGHT_EXERCISES.find(e => e.id === 'e23'), {
    id: 'e23', name: 'T-Bar Row', muscles: ['back'], category: 'compound', equipment: 'Barbell',
  });
  assert.equal(isExerciseEligible(WEIGHT_EXERCISES.find(e => e.id === 'e23')!, pref(['Barbell'])), true);
});

test('saved singular and plural dumbbell preferences normalize identically for old and new exercises', () => {
  const singular = equipmentPreferencesFromMetadata({ [EQUIPMENT_METADATA_KEY]: { configured: true, availableEquipment: ['Dumbbell'] } });
  const plural = pref(['Dumbbells']);
  assert.deepEqual(singular, plural);
  for (const e of [...WEIGHT_EXERCISES, ...CIRCUIT_EXERCISES]) {
    assert.equal(isExerciseEligible(e, singular), isExerciseEligible(e, plural), e.name);
  }
  assert.equal(isExerciseEligible(WEIGHT_EXERCISES.find(e => e.id === 'e14')!, singular), true);
  assert.equal(isExerciseEligible(lifting('Dumbbell Floor Press'), singular), true);
  assert.equal(isExerciseEligible(lifting('Dead Bug'), singular), true);
});

test('new support requirements require a bench, suitable platform, or explicit secure ankle anchor', () => {
  for (const [name, equipment] of [
    ['Incline Barbell Bench Press', 'Barbell'], ['Flat Dumbbell Bench Press', 'Dumbbells'],
    ['Chest-Supported Dumbbell Row', 'Dumbbells'], ['Dumbbell Pullover', 'Dumbbells'],
  ]) {
    const e = lifting(name);
    assert.equal(isExerciseEligible(e, pref([equipment])), false, name);
    assert.equal(isExerciseEligible(e, pref([equipment, 'Bench'])), true, name);
    assert.equal(isExerciseEligible(e, pref(['Bench'])), false, name);
    assert.equal(isExerciseEligible(e), true); // Original unconfigured API behavior.
  }
  const step = lifting('Dumbbell Step-Up');
  assert.equal(isExerciseEligible(step, pref(['Dumbbells'])), false);
  assert.equal(isExerciseEligible(step, pref(['Dumbbells', 'Bench'])), true);
  assert.equal(isExerciseEligible(step, pref(['Dumbbells', 'Plyo Box'])), true);
  assert.equal(isExerciseEligible(step, pref(['Plyo Box'])), false);
  const nordic = lifting('Nordic Hamstring Curl');
  assert.ok(AVAILABLE_EQUIPMENT_OPTIONS.includes('Ankle Anchor'));
  assert.equal(isExerciseEligible(nordic, pref([])), false);
  assert.equal(isExerciseEligible(nordic, pref(['Bench', 'Barbell'])), false);
  assert.equal(isExerciseEligible(nordic, pref(['Ankle Anchor'])), true);
  // AND across groups, OR inside each group, and fail closed on empty/unknown requirements.
  assert.equal(isExerciseEligible({ equipment: 'Dumbbells', requiredEquipment: [['Bench', 'Plyo Box'], ['Ankle Anchor']] }, pref(['Dumbbells', 'Bench'])), false);
  for (const requiredEquipment of [[[]], [['Unknown']]]) {
    assert.equal(isExerciseEligible({ equipment: 'Bodyweight', requiredEquipment }, complete), false);
  }
});

test('all approved lifting exercises are reachable through the normal generator and selectors', () => {
  for (const name of liftingNames) {
    const e = lifting(name);
    const subtype = (Object.entries(WORKOUT_TYPE_MUSCLES).find(([, muscles]) => e.muscles.some(m => muscles.includes(m)))!)[0] as WeightLiftingType;
    const hidden = WEIGHT_EXERCISES.filter(other => other.id !== e.id).map(other => other.id);
    for (const style of ['strength', 'hypertrophy']) {
      const w = generateWorkout('weight_lifting', subtype, style, 30, false, false, [], hidden, complete);
      assert.deepEqual(w.exercises.map(x => x.exercise.id), [e.id], name);
    }
    assert.equal(pickRandomNewExercise('weight_lifting', subtype, [], [], hidden, complete)?.id, e.id);
    assert.equal(findReplacementExercise(WEIGHT_EXERCISES[0], 'weight_lifting', subtype, [], [], hidden, complete)?.id, e.id);
  }
});

test('all approved circuit exercises are reachable through AMRAP, EMOM and RFT generation and rebalancing', () => {
  for (const name of circuitNames) {
    const e = CIRCUIT_EXERCISES.find(x => x.name === name)!;
    const hidden = CIRCUIT_EXERCISES.filter(other => other.id !== e.id).map(other => other.id);
    for (const style of ['amrap', 'emom', 'rounds_for_time']) {
      const w = generateWorkout('circuit', style, style, 30, false, false, [], hidden, complete);
      assert.deepEqual(w.circuitBlocks![0].exercises.map(x => x.exercise.id), [e.id], `${style}/${name}`);
    }
    assert.equal(pickRandomNewExercise('circuit', 'emom', [], [], hidden, complete)?.id, e.id);
    const base = generateWorkout('circuit', 'emom', 'emom', 30, false, false, [], CIRCUIT_EXERCISES.filter(x => x.id !== 'c3').map(x => x.id), complete);
    const expanded = rebalanceCircuit(base, 'more_movements', [], hidden, complete);
    assert.ok(expanded.exercises.some(x => x.exercise.id === e.id), name);
  }
});

test('generators and replacement selectors respect primary and support equipment for configured accounts', () => {
  for (const available of [['Dumbbells'], ['Barbell'], ['Landmine'], ['Dumbbells', 'Bench'], ['Dumbbells', 'Plyo Box'], []]) {
    const preferences = pref(available);
    for (const subtype of Object.keys(WORKOUT_TYPE_MUSCLES) as WeightLiftingType[]) {
      const eligible = WEIGHT_EXERCISES.filter(e => e.muscles.some(m => WORKOUT_TYPE_MUSCLES[subtype].includes(m)) && isExerciseEligible(e, preferences));
      if (!eligible.length) continue;
      for (const duration of [30, 45, 60, 90]) {
        const w = generateWorkout('weight_lifting', subtype, 'hypertrophy', duration, true, true, [], [], preferences);
        assert.ok(flatten(w).every(e => isExerciseEligible(e, preferences)), `${available}/${subtype}`);
      }
      const chosen = pickRandomNewExercise('weight_lifting', subtype, [], [], [], preferences);
      assert.ok(chosen && isExerciseEligible(chosen, preferences));
    }
    for (const style of ['amrap', 'emom', 'rounds_for_time', 'hyrox']) {
      const w = generateWorkout('circuit', style, style, 30, false, false, [], [], preferences);
      assert.ok(flatten(w).every(e => isExerciseEligible(e, preferences)), `${available}/${style}`);
    }
  }
  // Explicit negative generator checks cannot pass merely by random omission.
  for (const name of liftingNames.filter(n => lifting(n).requiredEquipment)) {
    const e = lifting(name);
    const hidden = WEIGHT_EXERCISES.filter(x => x.id !== e.id).map(x => x.id);
    const subtype = (Object.entries(WORKOUT_TYPE_MUSCLES).find(([, muscles]) => e.muscles.some(m => muscles.includes(m)))!)[0];
    assert.throws(() => generateWorkout('weight_lifting', subtype, 'strength', 30, false, false, [], hidden, pref([e.equipment])), /Available Equipment/);
  }
});

test('HYROX uses distinct Burpee Broad Jumps and exactly one existing 1km segment before each station', () => {
  assert.equal(CIRCUIT_EXERCISES.find(e => e.id === 'c3')?.name, 'Burpees');
  for (const [duration, expected] of [[30, 4], [45, 6], [60, 8], [90, 8]]) {
    const w = generateWorkout('circuit', 'hyrox', 'hyrox', duration, false, false, [], [], complete);
    const exs = w.circuitBlocks![0].exercises;
    assert.equal(exs.length, expected * 2);
    assert.equal(new Set(exs.filter((_, i) => i % 2 === 1).map(x => x.exercise.id)).size, expected);
    exs.forEach((ex, i) => {
      if (i % 2 === 0) {
        assert.equal(ex.exercise.id, 'hx_run'); assert.equal(ex.reps, '1km');
        assert.equal(ex.notes, `Run before station ${i / 2 + 1}`);
      } else {
        assert.notEqual(ex.exercise.id, 'hx_run'); assert.notEqual(ex.exercise.id, 'c3'); assert.notEqual(ex.exercise.name, 'Shuttle Runs');
        assert.equal(ex.notes, `Station ${(i + 1) / 2}`);
      }
    });
    if (expected === 8) assert.equal(exs.filter(x => x.exercise.id === 'c25').length, 1);
    // Stable occurrence identities distinguish repeated hx_run IDs in the existing timing model.
    const owned = { ...w, userId: 'catalog-user' };
    const clock = { wall: 1000, mono: 0, runtime: 'catalog-test' };
    const session = createCircuitSession(owned, clock, 'catalog-session');
    assert.equal(new Set(session.occurrences.map(o => o.id)).size, exs.length);
    assert.deepEqual(validateCircuitSession(session, owned), session);
  }
  const hidden = CIRCUIT_EXERCISES.filter(e => e.id !== 'c25').map(e => e.id);
  const w = generateWorkout('circuit', 'hyrox', 'hyrox', 30, false, false, [], hidden, pref([]));
  assert.deepEqual(w.exercises.map(x => x.exercise.id), ['hx_run', 'c25']);
});

test('saved original IDs still resolve in the catalog and retain history and PR values', () => {
  const original: Exercise = { id: 'e14', name: 'Overhead Tricep Extension', muscles: ['triceps'], category: 'isolation', equipment: 'Dumbbell' };
  assert.deepEqual(WEIGHT_EXERCISES.find(e => e.id === original.id), original);
  const saved: GeneratedWorkout = {
    id: 'saved-before-catalog-expansion', userId: 'catalog-user', name: 'Old beta workout',
    topCategory: 'weight_lifting', subType: 'chest_triceps', style: 'strength', durationMinutes: 30,
    createdAt: '2026-11-01T12:00:00Z', exercises: [{ exercise: original, sets: 3, reps: '8', restSeconds: 60, weight: 30, weightUnit: 'lbs' }],
  };
  const snapshot = JSON.stringify(saved);
  const restored = JSON.parse(snapshot) as GeneratedWorkout;
  const pr = computePRs([restored], WEIGHT_EXERCISES, 'weight_lifting').find(p => p.exercise.id === 'e14')!;
  assert.equal(pr.prWeight, 30); assert.equal(pr.lastWeight, 30); assert.equal(pr.exercise.name, original.name);
  assert.equal(JSON.stringify(saved), snapshot);
  assert.equal(restored.exercises[0].exercise.id, 'e14');
});
