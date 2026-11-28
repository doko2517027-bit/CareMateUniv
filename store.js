import { auth, db } from "./firebase.js?v=8";
import {
  addDoc,
  collection,
  collectionGroup,
  deleteField,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  increment,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";

export const COLLECTIONS = Object.freeze({
  users: "studyAppUsers",
  invites: "studyAppInvites",
  categories: "studyAppCategories",
  subjects: "studyAppSubjects",
  reports: "studyAppReports",
  announcements: "studyAppAnnouncements",
});

export function cleanLines(value) {
  return String(value || "").split("\n").map((line) => line.trim()).filter(Boolean);
}
export function safeText(value, limit = 500) { return String(value ?? "").trim().slice(0, limit); }
export function newCode(length = 24) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
}

async function readDocs(reference, forceServer = false) {
  return forceServer ? getDocsFromServer(reference) : getDocs(reference);
}

function compareCatalogOrder(a, b) {
  return (a.catalogOrder ?? Infinity) - (b.catalogOrder ?? Infinity);
}

export async function saveCatalogOrder(kind, ids, subjectId) {
  if (kind === "units") {
    await updateDoc(doc(db, COLLECTIONS.subjects, subjectId), { catalogUnitOrder: ids });
    return;
  }
  const reference = collection(db, COLLECTIONS[kind]);
  const batch = writeBatch(db);
  ids.forEach((id, index) => batch.update(doc(reference, id), { catalogOrder: index }));
  await batch.commit();
}

export async function listCategories({ forceServer = false } = {}) {
  const snapshots = await readDocs(query(collection(db, COLLECTIONS.categories), orderBy("order", "asc")), forceServer);
  return snapshots.docs.map((item) => ({ id: item.id, ...item.data() })).sort(compareCatalogOrder);
}
export async function saveCategory({ id, name, order = 0 }) {
  const data = { name: safeText(name, 80), order: Number(order) || 0, updatedAt: serverTimestamp() };
  if (!data.name) throw new Error("区分名を入力してください。");
  if (id) { await setDoc(doc(db, COLLECTIONS.categories, id), data, { merge: true }); return id; }
  return (await addDoc(collection(db, COLLECTIONS.categories), { ...data, createdAt: serverTimestamp() })).id;
}
export async function removeCategory(id) { await deleteDoc(doc(db, COLLECTIONS.categories, id)); }

export async function listSubjects({ publishedOnly = false, forceServer = false } = {}) {
  const constraints = publishedOnly ? [where("published", "==", true)] : [];
  const snapshots = await readDocs(query(collection(db, COLLECTIONS.subjects), ...constraints), forceServer);
  const items = snapshots.docs.map((item) => ({ id: item.id, ...item.data() }));
  return items.sort((a, b) => compareCatalogOrder(a, b) || (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.name).localeCompare(String(b.name), "ja"));
}
export async function saveSubject({ id, name, categoryId, published = false, order = 0 }) {
  const data = { name: safeText(name, 100), categoryId: safeText(categoryId, 100), published: published === true, order: Number(order) || 0, updatedAt: serverTimestamp() };
  if (!data.name || !data.categoryId) throw new Error("科目名と区分を入力してください。");
  if (id) { await setDoc(doc(db, COLLECTIONS.subjects, id), data, { merge: true }); return id; }
  return (await addDoc(collection(db, COLLECTIONS.subjects), { ...data, createdAt: serverTimestamp() })).id;
}
export async function removeSubject(id) { await deleteDoc(doc(db, COLLECTIONS.subjects, id)); }

export async function listUnits(subjectId, { publishedOnly = false, forceServer = false, skipSubjectRead = false } = {}) {
  const unitsRef = collection(db, COLLECTIONS.subjects, subjectId, "units");
  const subjectRef = doc(db, COLLECTIONS.subjects, subjectId);
  const [snapshots, subject] = await Promise.all([
    readDocs(publishedOnly ? query(unitsRef, where("published", "==", true)) : unitsRef, forceServer),
    skipSubjectRead ? Promise.resolve({ data: () => ({}) }) : forceServer ? getDocFromServer(subjectRef) : getDoc(subjectRef),
  ]);
  const ranks = new Map((subject.data()?.catalogUnitOrder || []).map((id, index) => [id, index]));
  return snapshots.docs.map((item) => ({ id: item.id, ...item.data() }))
    .filter((item) => !publishedOnly || item.published === true)
    .sort((a, b) => (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity) || (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.name).localeCompare(String(b.name), "ja"));
}
export async function getUnit(subjectId, unitId) {
  const snapshot = await getDocFromServer(doc(db, COLLECTIONS.subjects, subjectId, "units", unitId));
  return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
}
export function watchUnit(subjectId, unitId, onChange, onError = () => {}) {
  return onSnapshot(doc(db, COLLECTIONS.subjects, subjectId, "units", unitId), (snapshot) => {
    if (snapshot.metadata.fromCache) return;
    onChange(snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null);
  }, onError);
}
export function normalizeUnitData(input = {}) {
  const requireSources = (items, label) => {
    items.forEach((item, index) => {
      if (!safeText(item?.source, 1000)) throw new Error(`${label} ${index + 1} の出典・ソースを入力してください。`);
    });
  };
  requireSources(Array.isArray(input.fill_blank) ? input.fill_blank : [], "穴埋め問題");
  requireSources(Array.isArray(input.quiz) ? input.quiz : [], "選択問題");
  const imageFields = (item) => ({
    imageUrl: safeText(item.imageUrl, 1500),
    imagePublicId: safeText(item.imagePublicId, 500),
    imageDescription: safeText(item.imageDescription, 1000),
  });
  const quiz = Array.isArray(input.quiz) ? input.quiz.map((item) => {
    const choices = Array.isArray(item.choices) ? item.choices.map((choice) => safeText(choice, 500)).filter(Boolean) : [];
    const fallback = Math.max(0, Number(item.answer) || 0);
    const answers = (Array.isArray(item.answers) && item.answers.length ? item.answers : [fallback])
      .map(Number).filter((value, index, values) => Number.isInteger(value) && value >= 0 && value < choices.length && values.indexOf(value) === index);
    return { id: safeText(item.id, 80) || crypto.randomUUID(), question: safeText(item.question, 1000), choices, answer: answers[0] ?? 0, ...(answers.length > 1 ? { answers } : {}), explanation: safeText(item.explanation, 2000), source: safeText(item.source, 1000), ...(item.published === false ? { published: false } : {}), ...imageFields(item) };
  }).filter((item) => item.question && item.choices.length >= 2 && item.answer < item.choices.length) : [];
  const fillBlank = Array.isArray(input.fill_blank) ? input.fill_blank.map((item) => {
    const answers = Array.isArray(item.answers) ? item.answers.map((answer) => safeText(answer, 300)).filter(Boolean) : cleanLines(item.answer);
    return { id: safeText(item.id, 80) || crypto.randomUUID(), question: safeText(item.question, 1000), answer: safeText(item.answer, 500) || answers.join("・"), answers, explanation: safeText(item.explanation, 2000), source: safeText(item.source, 1000), ...(item.published === false ? { published: false } : {}), ...imageFields(item) };
  }).filter((item) => item.question && item.answers.length) : [];
  return {
    summary: Array.isArray(input.summary) ? input.summary.map((item) => safeText(item, 1000)).filter(Boolean) : cleanLines(input.summary),
    important_points: Array.isArray(input.important_points) ? input.important_points.map((item) => safeText(item, 1000)).filter(Boolean) : cleanLines(input.important_points),
    fill_blank: fillBlank,
    quiz,
  };
}
export async function saveUnit(subjectId, { id, name, range = "", published = false, order = 0, _questionMaps = null, ...content }) {
  const data = { name: safeText(name, 100), range: safeText(range, 300), published: published === true, order: Number(order) || 0, ...normalizeUnitData(content), updatedAt: serverTimestamp() };
  if (!data.name) throw new Error("単元名を入力してください。");
  if (id) {
    await setDoc(doc(db, COLLECTIONS.subjects, subjectId, "units", id), data, { merge: true });
    if (_questionMaps) {
      const changed = ["quiz", "fill_blank"].some((type) =>
        _questionMaps[type]?.some((nextIndex, oldIndex) => nextIndex !== oldIndex));
      if (changed) {
        await callProtectedApi("cleanupStudyAppQuestionDeletion", {
          subjectId,
          unitId: id,
          maps: _questionMaps,
          total: data.quiz.length + data.fill_blank.length,
        });
      }
    }
    return id;
  }
  return (await addDoc(collection(db, COLLECTIONS.subjects, subjectId, "units"), { ...data, createdAt: serverTimestamp() })).id;
}
function editableUnitPayload({ name, range = "", order = 0, ...content }) {
  return {
    name: safeText(name, 100),
    range: safeText(range, 300),
    order: Number(order) || 0,
    ...normalizeUnitData(content),
  };
}

function publicUnitPayload(draft) {
  return {
    ...draft,
    quiz: draft.quiz.filter(question => question.published !== false),
    fill_blank: draft.fill_blank.filter(question => question.published !== false),
  };
}
function publicationSnapshot(unit) {
  return Object.fromEntries(["name", "range", "order", "summary", "important_points", "quiz", "fill_blank"]
    .filter(key => unit[key] !== undefined).map(key => [key, unit[key]]));
}
function questionIndexMap(before = [], after = []) {
  const nextById = new Map(after.map((item, index) => [safeText(item?.id, 80), index]).filter(([id]) => id));
  return before.map((item, oldIndex) => {
    const id = safeText(item?.id, 80);
    if (id && nextById.has(id)) return nextById.get(id);
    const next = after.findIndex((candidate, index) => index === oldIndex && JSON.stringify(candidate) === JSON.stringify(item));
    return next;
  });
}
export async function getUnitDraft(subjectId, unitId) {
  const snapshot = await getDocFromServer(doc(db, COLLECTIONS.subjects, subjectId, "units", unitId, "drafts", "edited"));
  return snapshot.exists() ? snapshot.data() : null;
}
function comparableUnit(input = {}) {
  return JSON.stringify({
    name: safeText(input.name, 100),
    range: safeText(input.range, 300),
    order: Number(input.order) || 0,
    summary: input.summary || [],
    important_points: input.important_points || [],
    fill_blank: input.fill_blank || [],
    quiz: input.quiz || [],
  });
}
export async function listUnitsWithDrafts(subjectId) {
  const units = await listUnits(subjectId, { forceServer: true });
  const drafts = await Promise.all(units.map((unit) => getUnitDraft(subjectId, unit.id)));
  return units.map((unit, index) => {
    const draft = drafts[index];
    if (!draft) return { ...unit, hasUnpublishedChanges: false };
    return {
      ...unit,
      ...draft,
      id: unit.id,
      published: unit.published === true,
      hasUnpublishedChanges: comparableUnit(unit) !== comparableUnit(draft),
    };
  });
}
export async function saveUnitDraft(subjectId, { id, _questionMaps: _unused, ...input }) {
  if (!id) throw new Error("保存する単元が見つかりません。");
  const draft = editableUnitPayload(input);
  if (!draft.name) throw new Error("単元名を入力してください。");
  await setDoc(doc(db, COLLECTIONS.subjects, subjectId, "units", id, "drafts", "edited"), {
    ...draft,
    updatedAt: serverTimestamp(),
    updatedBy: auth.currentUser?.uid || "",
  });
  return id;
}
export async function publishUnitDraft(subjectId, { id, _questionMaps: _unused, ...input }) {
  if (!id) throw new Error("公開する単元が見つかりません。");
  const unitRef = doc(db, COLLECTIONS.subjects, subjectId, "units", id);
  const currentSnapshot = await getDocFromServer(unitRef);
  if (!currentSnapshot.exists()) throw new Error("公開する単元が見つかりません。");
  const current = currentSnapshot.data();
  const draft = editableUnitPayload(input);
  const published = publicUnitPayload(draft);
  if (!published.name) throw new Error("単元名を入力してください。");
  const maps = {
    quiz: questionIndexMap(current.quiz || [], published.quiz || []),
    fill_blank: questionIndexMap(current.fill_blank || [], published.fill_blank || []),
  };
  const actor = (await getDocFromServer(doc(db, COLLECTIONS.users, auth.currentUser.uid))).data();
  const historyRef = doc(collection(db, "studyAppDirectPublications"));
  const batch = writeBatch(db);
  batch.set(unitRef, {
    ...published,
    draft: deleteField(),
    published: true,
    publishedAt: serverTimestamp(),
    publishedBy: auth.currentUser?.uid || "",
    directPublicationId: historyRef.id,
    updatedAt: serverTimestamp(),
  }, { merge: true });
  batch.set(doc(db, COLLECTIONS.subjects, subjectId, "units", id, "drafts", "edited"), {
    ...draft,
    updatedAt: serverTimestamp(),
    updatedBy: auth.currentUser?.uid || "",
  });
  batch.set(doc(db, COLLECTIONS.subjects, subjectId), { published: true, updatedAt: serverTimestamp() }, { merge: true });
  batch.set(historyRef, {
    subjectId, unitId: id, name: published.name, actorUid: auth.currentUser.uid,
    actorName: actor.name || "", actorRole: actor.studentNumber === "2510044" ? "owner" : actor.role,
    recordedAt: serverTimestamp(),
    before: current.publishedAt || current.published ? publicationSnapshot(current) : null,
    after: publicationSnapshot(published),
  });
  await batch.commit();
  const hasPrivateQuestions = ["quiz", "fill_blank"].some(type => draft[type].some(question => question.published === false));
  const changed = !hasPrivateQuestions && ["quiz", "fill_blank"].some((type) => maps[type].some((nextIndex, oldIndex) => nextIndex !== oldIndex));
  if (changed) {
    await callProtectedApi("cleanupStudyAppQuestionDeletion", {
      subjectId,
      unitId: id,
      maps,
      total: published.quiz.length + published.fill_blank.length,
    });
  }
  return id;
}

export async function requestUnitPublication(subjectId, unitId, input) {
  const draft = editableUnitPayload(input);
  const payload = publicUnitPayload(draft);
  if (!unitId && (draft.quiz.length !== payload.quiz.length || draft.fill_blank.length !== payload.fill_blank.length)) {
    throw new Error("新規単元の申請では全問題を公開にしてください。問題ごとの非公開設定は単元登録後に変更できます。");
  }
  if (!draft.name || !(draft.quiz.length || draft.fill_blank.length)) {
    throw new Error("単元名と問題を入力してください。");
  }
  const current = unitId ? await getUnit(subjectId, unitId) : null;
  const before = current && (current.publishedAt || current.published) ? publicationSnapshot(current) : null;
  if (unitId) {
    const actor = await getDocFromServer(doc(db, COLLECTIONS.users, auth.currentUser.uid));
    if (["admin", "staff"].includes(actor.data()?.role)) {
      await saveUnitDraft(subjectId, { ...draft, id: unitId });
    }
  }
  await addDoc(collection(db, "studyAppPublicationRequests"), {
    authorUid: auth.currentUser.uid, subjectId, unitId, payload,
    before,
    status: "pending", createdAt: serverTimestamp(),
  });
}

export async function listPublicationRequests() {
  const rows = await getDocsFromServer(query(collection(db, "studyAppPublicationRequests"), where("status", "==", "pending")));
  return rows.docs.map(row => ({ ...row.data(), id: row.id }));
}

export function watchPendingPublications(onChange, onError) {
  const pending = query(collection(db, "studyAppPublicationRequests"), where("status", "==", "pending"));
  return onSnapshot(pending, { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.fromCache) onChange(snapshot.docs.map(row => ({ id: row.id, ...row.data() })));
  }, onError);
}

export async function listOwnPublicationRequests() {
  const rows = await getDocsFromServer(query(
    collection(db, "studyAppPublicationRequests"),
    where("authorUid", "==", auth.currentUser.uid),
  ));
  return rows.docs.map(row => row.data())
    .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
}

export async function reviewPublication(request, approved) {
  const ref = doc(db, "studyAppPublicationRequests", request.id);
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(ref);
    const current = snapshot.data();
    if (current?.status !== "pending") throw new Error("この申請は審査済みです。");
    const actor = (await transaction.get(doc(db, COLLECTIONS.users, auth.currentUser.uid))).data();
    if (approved) {
      const subject = doc(db, COLLECTIONS.subjects, current.subjectId);
      const unit = current.unitId ? doc(collection(subject, "units"), current.unitId) : doc(collection(subject, "units"));
      const subjectSnapshot = await transaction.get(subject);
      const unitSnapshot = await transaction.get(unit);
      if (!subjectSnapshot.exists() || (current.unitId && !unitSnapshot.exists())) throw new Error("公開先が見つかりません。");
      transaction.set(unit, {
        ...current.payload, published: true,
        publicationRequestId: ref.id, publishedAt: serverTimestamp(),
        publishedBy: auth.currentUser.uid, updatedAt: serverTimestamp(),
      });
      transaction.update(subject, { published: true, updatedAt: serverTimestamp() });
    }
    transaction.update(ref, {
      status: approved ? "approved" : "rejected", reviewedBy: auth.currentUser.uid,
      reviewerName: actor.name || "", reviewerRole: actor.studentNumber === "2510044" ? "owner" : actor.role,
      reviewedAt: serverTimestamp(),
    });
  });
}

export async function listPublicationHistory() {
  const [requests, direct, subjects] = await Promise.all([
    getDocsFromServer(query(collection(db, "studyAppPublicationRequests"), where("status", "in", ["approved", "rejected"]))),
    getDocsFromServer(collection(db, "studyAppDirectPublications")),
    listSubjects(),
  ]);
  const units = (await Promise.all(subjects.map(async subject =>
    (await listUnits(subject.id)).map(unit => ({ ...unit, subjectId: subject.id })),
  ))).flat();
  const byRequest = new Map(units.filter(unit => unit.publicationRequestId && !unit.directPublicationId)
    .map(unit => [unit.publicationRequestId, unit]));
  const rows = [
    ...direct.docs.map(row => ({ ...row.data(), status: "direct" })),
    ...requests.docs.map(row => {
      const data = row.data();
      const unit = byRequest.get(row.id);
      return { ...data, name: data.payload?.name, actorUid: data.reviewedBy || unit?.publishedBy, actorName: data.reviewerName,
        actorRole: data.reviewerRole, recordedAt: data.reviewedAt || unit?.publishedAt };
    }),
  ];
  return { subjects, rows: rows.sort((a, b) =>
    (b.recordedAt?.toMillis() || b.createdAt?.toMillis() || 0) - (a.recordedAt?.toMillis() || a.createdAt?.toMillis() || 0)) };
}
export async function setUnitPublication(subjectId, unitId, published) {
  await setDoc(doc(db, COLLECTIONS.subjects, subjectId, "units", unitId), {
    published: published === true,
    updatedAt: serverTimestamp(),
  }, { merge: true });
  if (published === true) {
    await setDoc(doc(db, COLLECTIONS.subjects, subjectId), { published: true, updatedAt: serverTimestamp() }, { merge: true });
    return;
  }
  const remaining = await getDocs(query(collection(db, COLLECTIONS.subjects, subjectId, "units"), where("published", "==", true)));
  if (remaining.empty) await setDoc(doc(db, COLLECTIONS.subjects, subjectId), { published: false, updatedAt: serverTimestamp() }, { merge: true });
}
export async function removeUnit(subjectId, unitId) { await deleteDoc(doc(db, COLLECTIONS.subjects, subjectId, "units", unitId)); }

export async function getProgress(uid, subjectId, unitId) {
  const id = `${subjectId}_${unitId}`;
  const snapshot = await getDoc(doc(db, COLLECTIONS.users, uid, "progress", id));
  return snapshot.exists() ? snapshot.data() : {};
}
export async function saveProgress(uid, subjectId, unitId, patch) {
  const id = `${subjectId}_${unitId}`;
  await setDoc(doc(db, COLLECTIONS.users, uid, "progress", id), { ...patch, subjectId, unitId, updatedAt: serverTimestamp() }, { merge: true });
}
export async function listAllProgress() {
  const snapshot = await getDocs(collectionGroup(db, "progress"));
  return snapshot.docs.map((item) => ({
    id: item.id,
    uid: item.ref.parent.parent?.id || "",
    ...item.data(),
  }));
}
export async function listProgress(uid) {
  const snapshot = await getDocs(collection(db, COLLECTIONS.users, uid, "progress"));
  return snapshot.docs.map((item) => ({ id: item.id, uid, ...item.data() }));
}
export async function reportQuestion({ uid, studentNumber = "", reporterName = "", subjectId, unitId, type, index, questionId = "", reason, details = "", question }) {
  const reference = await addDoc(collection(db, COLLECTIONS.reports), { reporterUid: uid, reporterStudentNumber: safeText(studentNumber, 7), reporterName: safeText(reporterName, 80), subjectId, unitId, type, index, questionId: safeText(questionId, 80), reason: safeText(reason, 80), details: safeText(details, 1200), question: safeText(question, 1000), status: "open", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  const confirmation = await getDoc(reference);
  if (!confirmation.exists()) throw new Error("修正依頼の保存を確認できませんでした。もう一度お試しください。");
  return reference.id;
}
export async function applyQuestionReportCorrection({ reportId, questionIndex, original, updated }) {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error("ログインしてください。");
  if (!Number.isInteger(questionIndex) || questionIndex < 0) throw new Error("対象の問題番号が正しくありません。");
  const reportRef = doc(db, COLLECTIONS.reports, reportId);
  await runTransaction(db, async (transaction) => {
    const reportSnap = await transaction.get(reportRef);
    if (!reportSnap.exists()) throw new Error("この修正依頼は見つかりません。");
    const report = reportSnap.data();
    if ((report.status || "open") !== "open") throw new Error("この修正依頼は対応済みです。画面を再読み込みしてください。");
    const type = report.type;
    if (type !== "quiz" && type !== "fill_blank") throw new Error("この問題形式には対応していません。");
    if (!report.subjectId || !report.unitId) throw new Error("対象の単元が指定されていません。");
    const unitRef = doc(db, COLLECTIONS.subjects, report.subjectId, "units", report.unitId);
    const unitSnap = await transaction.get(unitRef);
    if (!unitSnap.exists()) throw new Error("対象の単元が削除されています。");
    const questions = unitSnap.data()[type];
    if (!Array.isArray(questions) || !questions[questionIndex]) throw new Error("対象の問題が見つかりません。");
    const current = questions[questionIndex];
    // The reported text is a historical snapshot. Another report may have
    // already corrected the wording; compare the editor's fresh snapshot
    // rather than rejecting every subsequent report about this question.
    if (JSON.stringify(current) !== JSON.stringify(original)) {
      throw new Error("対象の問題がすでに変更されています。修正依頼を開き直して内容を確認してください。");
    }
    const required = (value, limit, label) => {
      const text = String(value ?? "").trim();
      if (!text || text.length > limit) throw new Error(`${label}を入力し、${limit}文字以内にしてください。`);
      return text;
    };
    const explanation = String(updated.explanation ?? "").trim();
    if (explanation.length > 2000) throw new Error("解説は2000文字以内で入力してください。");
    const corrected = {
      ...current,
      question: required(updated.question, 1000, "問題文"),
      explanation,
    };
    if (type === "quiz") {
      if (!Array.isArray(updated.choices) || updated.choices.length < 2 || updated.choices.length > 50) {
        throw new Error("選択肢は2個以上50個以下にしてください。");
      }
      const choices = updated.choices.map((choice) => required(choice, 500, "選択肢"));
      if (!Array.isArray(updated.answers) || !updated.answers.length ||
          updated.answers.some((answer) => !Number.isInteger(answer) || answer < 0 || answer >= choices.length) ||
          new Set(updated.answers).size !== updated.answers.length) {
        throw new Error("正解の選択肢を1つ以上選んでください。");
      }
      corrected.choices = choices;
      corrected.answer = updated.answers[0];
      if (updated.answers.length > 1) corrected.answers = updated.answers;
      else delete corrected.answers;
    } else {
      if (!Array.isArray(updated.answers) || !updated.answers.length || updated.answers.length > 30) {
        throw new Error("穴埋めの解答を1～30個入力してください。");
      }
      const answers = updated.answers.map((value) => required(value, 300, "穴埋めの解答"));
      corrected.answers = answers;
      corrected.answer = required(updated.answer || answers.join("・"), 500, "表示する答え");
    }
    const next = [...questions];
    next[questionIndex] = corrected;
    const unit = unitSnap.data();
    if (unit.published === true) {
      transaction.set(doc(collection(db, "studyAppPublicationRequests")), {
        authorUid: currentUser.uid, subjectId: report.subjectId, unitId: report.unitId,
        payload: editableUnitPayload({ ...unit, [type]: next }),
        before: publicationSnapshot(unit),
        status: "pending", createdAt: serverTimestamp(),
      });
      return;
    }
    transaction.update(unitRef, { [type]: next, updatedAt: serverTimestamp() });
    transaction.update(reportRef, {
      originalQuestion: report.originalQuestion || report.question,
      question: corrected.question,
      correctedAnswer: type === "quiz"
        ? corrected.answers?.length ? corrected.answers.map((i) => corrected.choices[i]).join(" / ") : corrected.choices[corrected.answer] || ""
        : corrected.answer,
      correctedExplanation: corrected.explanation,
      status: "resolved",
      resolvedAt: serverTimestamp(),
      resolvedByUid: currentUser.uid,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function listQuestionReports() {
  const snapshot = await getDocs(collection(db, COLLECTIONS.reports));
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
    .sort((a, b) => Number(b.createdAt?.seconds || 0) - Number(a.createdAt?.seconds || 0));
}
export function watchOpenQuestionReports(onChange, onError = () => {}) {
  return onSnapshot(query(collection(db, COLLECTIONS.reports), where("status", "==", "open")), (snapshot) => {
    onChange(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
  }, onError);
}
export async function updateQuestionReportStatus(reportId, status) {
  if (!['open', 'resolved'].includes(status)) throw new Error("修正依頼の状態が正しくありません。");
  await updateDoc(doc(db, COLLECTIONS.reports, reportId), {
    status,
    resolvedAt: status === "resolved" ? serverTimestamp() : null,
    resolvedByUid: status === "resolved" ? auth.currentUser?.uid || "" : "",
    updatedAt: serverTimestamp(),
  });
}

function sortedAnnouncements(snapshot) {
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))
    .sort((a, b) => Number(b.publishedAt?.seconds || b.createdAt?.seconds || 0) - Number(a.publishedAt?.seconds || a.createdAt?.seconds || 0));
}
export function watchAnnouncements({ admin = false } = {}, onChange, onError = () => {}) {
  const source = admin
    ? collection(db, COLLECTIONS.announcements)
    : query(collection(db, COLLECTIONS.announcements), where("published", "==", true));
  return onSnapshot(source, (snapshot) => onChange(sortedAnnouncements(snapshot)), onError);
}
export async function listAnnouncements({ admin = false } = {}) {
  const source = admin
    ? collection(db, COLLECTIONS.announcements)
    : query(collection(db, COLLECTIONS.announcements), where("published", "==", true));
  return sortedAnnouncements(await getDocs(source));
}
export async function saveAnnouncement({ id = "", title, bodyHtml, bodyText, attachments = [], published = true, sendNotification = true }) {
  const data = {
    title: safeText(title, 120),
    bodyHtml: String(bodyHtml || "").slice(0, 30_000),
    bodyText: safeText(bodyText, 10_000),
    attachments: Array.isArray(attachments) ? attachments.slice(0, 12).map((item) => ({
      type: item.type === "pdf" ? "pdf" : "image",
      url: safeText(item.url, 1500),
      publicId: safeText(item.publicId, 500),
      name: safeText(item.name, 160),
    })).filter((item) => /^https:\/\/res\.cloudinary\.com\//.test(item.url)) : [],
    published: published === true,
    updatedAt: serverTimestamp(),
    updatedByUid: auth.currentUser?.uid || "",
  };
  if (!data.title || !data.bodyText) throw new Error("見出しと本文を入力してください。");
  if (id) {
    await setDoc(doc(db, COLLECTIONS.announcements, id), {
      ...data,
      ...(sendNotification ? { notificationRevision: increment(1), notifiedAt: serverTimestamp() } : {}),
    }, { merge: true });
    return id;
  }
  return (await addDoc(collection(db, COLLECTIONS.announcements), {
    ...data,
    notificationRevision: sendNotification ? 1 : 0,
    ...(sendNotification ? { notifiedAt: serverTimestamp() } : {}),
    createdAt: serverTimestamp(),
    publishedAt: serverTimestamp(),
    authorUid: auth.currentUser?.uid || "",
  })).id;
}
export async function removeAnnouncement(id) { await deleteDoc(doc(db, COLLECTIONS.announcements, id)); }
export function watchAnnouncementReads(uid, onChange, onError = () => {}) {
  return onSnapshot(collection(db, COLLECTIONS.users, uid, "announcementReads"), (snapshot) => {
    onChange(new Map(snapshot.docs.map((item) => [item.id, Number(item.data().notificationRevision || 0)])));
  }, onError);
}
export async function markAnnouncementRead(uid, announcementId, notificationRevision = 0) {
  await setDoc(doc(db, COLLECTIONS.users, uid, "announcementReads", announcementId), {
    announcementId,
    notificationRevision: Math.max(0, Number(notificationRevision) || 0),
    readAt: serverTimestamp(),
  }, { merge: true });
}
export async function markAllAnnouncementsRead(uid, announcements) {
  await Promise.all(announcements.slice(0, 500).map((item) => markAnnouncementRead(uid, item.id, item.notificationRevision)));
}

export async function callProtectedApi(method, data) {
  const current = auth.currentUser;
  if (!current) throw new Error("ログインしてください。");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(`https://caremate-auth.onrender.com/api/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${await current.getIdToken()}` },
      body: JSON.stringify({ data }),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body?.error?.message || "連動処理を完了できませんでした。");
    return body.data;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("連動処理に時間がかかっています。もう一度保存してください。");
    throw error;
  } finally { clearTimeout(timer); }
}

export async function listUsersAndInvites() {
  const [users, invites] = await Promise.all([getDocs(collection(db, COLLECTIONS.users)), getDocs(collection(db, COLLECTIONS.invites))]);
  return {
    users: users.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => String(a.studentNumber).localeCompare(String(b.studentNumber))),
    invites: invites.docs.map((item) => ({ code: item.id, ...item.data() })).sort((a, b) => String(a.studentNumber).localeCompare(String(b.studentNumber))),
  };
}
export async function createAdminInvite({ studentNumber, name, role = "admin" }) {
  const number = safeText(studentNumber, 7);
  if (!/^\d{7}$/.test(number)) throw new Error("学籍番号は7桁で入力してください。");
  const code = newCode();
  await setDoc(doc(db, COLLECTIONS.invites, code), { studentNumber: number, name: safeText(name, 80) || (role === "author" ? "問題作成者" : role === "staff" ? "教職員" : "管理者"), role, active: true, bootstrap: false, createdAt: serverTimestamp() });
  return code;
}
export async function cancelInvite(code) { await deleteDoc(doc(db, COLLECTIONS.invites, code)); }
export async function updateUserAccess(uid, patch) {
  const allowed = {};
  if (typeof patch.active === "boolean") allowed.active = patch.active;
  if (["student", "author", "staff", "admin"].includes(patch.role)) allowed.role = patch.role;
  if (typeof patch.invitedStudent === "boolean") allowed.invitedStudent = patch.invitedStudent;
  await updateDoc(doc(db, COLLECTIONS.users, uid), { ...allowed, updatedAt: serverTimestamp() });
}

export async function updateStudyUserName(uid, value) {
  const name = String(value ?? "").trim();
  if (!name || name.length > 80) throw new Error("名前は1〜80文字で入力してください。");
  await updateDoc(doc(db, COLLECTIONS.users, uid), { name, updatedAt: serverTimestamp() });
}


export async function deleteStudyUser(uid) {
  const current = auth.currentUser;
  if (!current) throw new Error("ログインしてください。");
  const token = await current.getIdToken();
  const response = await fetch("https://caremate-auth.onrender.com/api/deleteStudyAppUser", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ data: { targetUid: uid } }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error?.message || "登録情報を削除できませんでした。");
  return body.data;
}

export async function resetStudyUserPassword(targetUid, nextPassword) {
  const current = auth.currentUser;
  if (!current) throw new Error("ログインしてください。");
  const token = await current.getIdToken();
  const response = await fetch("https://caremate-auth.onrender.com/api/adminResetStudyAppPassword", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ data: { targetUid, nextPassword } }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error?.message || "パスワードを変更できませんでした。");
  return body.data;
}
