import { registerPush, pushApi, pushEnvironmentMessage, enablePushFromTap } from "./push.js?v=2";
import { auth, isAdminAuthEmail } from "./firebase.js?v=8";
import { renderDictionary } from "./dictionary.js?v=4";
import {
  authErrorMessage,
  authReady,
  beginAdminRegistration,
  changeOwnPassword,
  completeStudentRegistration,
  discardIncompleteAdminAccount,
  finishAdminRegistration,
  getCurrentProfile,
  loginAccount,
  linkUniversityEmail,
  prepareLoginConnection,
  logout,
  requestPasswordReset,
  refreshVerification,
  registerStudentAccount,
  resendVerification,
} from "./auth.js?v=17";
import { renderTestHome, stopStudyUnitWatch } from "./exam.js?v=22";
import { parseUnitJson, renderAdmin, renderPersonalAnalytics } from "./admin.js?v=50";
import { renderStudentNotices, stopNoticeViewWatch } from "./notices.js?v=6";
import { watchAnnouncementReads, watchAnnouncements, watchOpenQuestionReports } from "./store.js?v=17";
import { watchPendingPublications } from "./store.js?v=30";
import { uploadStudyFile } from "./upload.js?v=1";
import {
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
  SESSION_WARNING_MS,
  createStoredSession,
  ensureStoredSession,
  evaluateSession,
  readStoredSession,
  touchStoredSession,
} from "./session.js?v=3";

const $ = (selector, root = document) => root.querySelector(selector);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const backToTop = $("#backToTop");
function updateBackToTop() {
  backToTop.hidden = window.scrollY < 160;
}
window.addEventListener("scroll", updateBackToTop, { passive: true });
window.addEventListener("pageshow", updateBackToTop);
backToTop.addEventListener("click", () => {
  window.scrollTo({ top: 0, behavior: "instant" });
  $("#pageTitle").focus({ preventScroll: true });
});
updateBackToTop();

const screens = ["#authScreen", "#verifyScreen", "#activationScreen", "#adminPasswordScreen", "#appShell"];
let profile = null;
let currentPage = "test";
let toastTimer = null;
let stopReportWatch = null;
let stopPublicationWatch = null;
let knownOpenReportIds = new Set();
let stopNoticeBadgeWatch = null;
let stopNoticeReadWatch = null;
let knownAnnouncementRevisions = new Map();
let latestAnnouncements = [];
let latestAnnouncementReads = new Map();
let registrationMode = "student";
let sessionTimer = null;
let sessionEnding = false;
let sessionWarningKey = "";
let lastActivityWrite = 0;

const SESSION_END_MESSAGE_KEY = "cmuSessionEndMessage";
const activityEvents = ["pointerdown", "keydown", "touchstart", "scroll"];

function sessionDurationText(milliseconds) {
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  return hours ? `${hours}時間${minutes ? `${minutes}分` : ""}` : `${minutes}分`;
}

function recordSessionActivity() {
  const uid = auth.currentUser?.uid;
  if (!uid || sessionEnding) return;
  const now = Date.now();
  if (now - lastActivityWrite < 15_000) return;
  lastActivityWrite = now;
  touchStoredSession(uid, now);
  sessionWarningKey = "";
}

async function endExpiredSession(reason) {
  if (sessionEnding) return;
  sessionEnding = true;
  stopSessionGuard();
  sessionStorage.setItem(SESSION_END_MESSAGE_KEY, reason === "absolute"
    ? "安全のためログインから12時間が経過したため、自動的にログアウトしました。もう一度ログインしてください。"
    : "3時間操作がなかったため、自動的にログアウトしました。もう一度ログインしてください。");
  loading(true, "安全のためログアウトしています…");
  await logout().catch(() => {});
  location.reload();
}

function checkSessionExpiry() {
  const uid = auth.currentUser?.uid;
  if (!uid || sessionEnding) return;
  const stored = readStoredSession(uid);
  if (!stored) { endExpiredSession("idle"); return; }
  const state = evaluateSession(stored);
  if (state.expired) { endExpiredSession(state.reason); return; }
  if (state.remainingMs <= SESSION_WARNING_MS) {
    const key = `${state.reason}:${Math.ceil(state.remainingMs / 60_000)}`;
    if (sessionWarningKey !== key) {
      sessionWarningKey = key;
      toast(state.reason === "absolute"
        ? "安全のため、まもなくログイン期限になります。作業を保存してください。"
        : "まもなく自動ログアウトします。操作を続けると利用時間が更新されます。", true);
    }
  }
}

function startSessionGuard(uid) {
  stopSessionGuard();
  ensureStoredSession(uid);
  sessionEnding = false;
  sessionWarningKey = "";
  lastActivityWrite = Date.now();
  activityEvents.forEach((eventName) => window.addEventListener(eventName, recordSessionActivity, { passive: true }));
  document.addEventListener("visibilitychange", checkSessionExpiry);
  window.addEventListener("storage", checkSessionExpiry);
  sessionTimer = window.setInterval(checkSessionExpiry, 15_000);
  checkSessionExpiry();
}

function stopSessionGuard() {
  if (sessionTimer) window.clearInterval(sessionTimer);
  sessionTimer = null;
  activityEvents.forEach((eventName) => window.removeEventListener(eventName, recordSessionActivity));
  document.removeEventListener("visibilitychange", checkSessionExpiry);
  window.removeEventListener("storage", checkSessionExpiry);
}

async function ensureCurrentSession(user) {
  const stored = readStoredSession(user.uid);
  if (!stored) { createStoredSession(user.uid); return true; }
  const state = evaluateSession(stored);
  if (!state.expired) return true;
  await endExpiredSession(state.reason);
  return false;
}

function showOnly(selector) { screens.forEach((item) => { $(item).hidden = item !== selector; }); }
function loading(show, message = "読み込み中…") { $("#loadingMessage").textContent = message; $("#loadingOverlay").hidden = !show; }
function status(element, message = "", error = false) { element.textContent = message; element.className = `status${message ? error ? " error" : " success" : ""}`; }
function toast(message, error = false) {
  const element = $("#toast");
  element.textContent = message;
  element.className = `toast${error ? " error" : ""}`;
  element.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { element.hidden = true; }, 3400);
}

function openDialog(html) {
  $("#dialogContent").innerHTML = html;
  const dialog = $("#appDialog");
  if (!dialog.open) dialog.showModal();
  return dialog;
}
function closeDialog() { if ($("#appDialog").open) $("#appDialog").close(); }
function show(html) { return new Promise((resolve) => { openDialog(html); const finish = () => { $("#appDialog").removeEventListener("close", finish); resolve(); }; $("#appDialog").addEventListener("close", finish); }); }
function confirmDialog(message, confirmLabel = "続ける") {
  return new Promise((resolve) => {
    const dialog = openDialog(`<h2>確認</h2><p>${escapeHtml(message)}</p><div class="inline-actions"><button id="dialogCancel" class="secondary-button" type="button">キャンセル</button><button id="dialogConfirm" class="primary-button" type="button">${escapeHtml(confirmLabel)}</button></div>`);
    const done = (value) => { dialog.onclose = null; closeDialog(); resolve(value); };
    $("#dialogCancel").onclick = () => done(false); $("#dialogConfirm").onclick = () => done(true); dialog.onclose = () => resolve(false);
  });
}
function chooseDialog(title, choices) {
  return new Promise((resolve) => {
    const dialog = openDialog(`<h2>${escapeHtml(title)}</h2><div class="choice-list">${choices.map((choice, index) => `<button class="choice-button" data-select="${index}" type="button">${escapeHtml(choice)}</button>`).join("")}</div>`);
    const done = (value) => { dialog.onclose = null; closeDialog(); resolve(value); };
    dialog.querySelectorAll("[data-select]").forEach((button) => button.addEventListener("click", () => done(choices[Number(button.dataset.select)])));
    dialog.onclose = () => resolve(null);
  });
}
function reportDialog() {
  return new Promise((resolve) => {
    const dialog = openDialog(`<form id="reportForm" class="form-stack report-form"><h2>何が違いますか？</h2><p class="hint">該当する項目を選び、必要なら修正内容を入力してください。</p><div class="report-reason-grid" role="group" aria-label="修正する項目"><button data-report-reason="問題が違います" type="button">問題が違います</button><button data-report-reason="答えが違います" type="button">答えが違います</button><button data-report-reason="解説が違います" type="button">解説が違います</button></div><label>修正内容（任意）<textarea name="details" rows="5" maxlength="1200" placeholder="どこが違うか、正しい内容などを入力できます"></textarea><small class="field-note">1,200文字まで</small></label><div class="inline-actions"><button id="reportCancel" class="secondary-button" type="button">キャンセル</button><button class="primary-button" type="submit">管理者へ送信</button></div><p id="reportFormStatus" class="status"></p></form>`);
    let reason = "";
    const done = (value) => { dialog.onclose = null; closeDialog(); resolve(value); };
    dialog.querySelectorAll("[data-report-reason]").forEach((button) => button.addEventListener("click", () => {
      reason = button.dataset.reportReason;
      dialog.querySelectorAll("[data-report-reason]").forEach((item) => item.classList.toggle("active", item === button));
    }));
    $("#reportCancel").onclick = () => done(null);
    $("#reportForm").onsubmit = (event) => {
      event.preventDefault();
      if (!reason) { status($("#reportFormStatus"), "違う箇所を選択してください。", true); return; }
      done({ reason, details: event.currentTarget.elements.details.value.trim() });
    };
    dialog.onclose = () => resolve(null);
  });
}
async function enableAdminNotifications() {
  const permission = await enablePushFromTap();
  toast("この端末への通知を登録しました。");
  return permission;
}

function promptRegistrationNotificationPermission() {
  if (!("Notification" in window)) return Promise.resolve("unsupported");
  if (Notification.permission !== "default") { if (Notification.permission === "granted") void registerPush().catch(error => toast(error.message, true)); return Promise.resolve(Notification.permission); }
  return new Promise((resolve) => {
    const dialog = openDialog(`<section class="notification-onboarding"><span class="hero-badge">登録完了</span><h2>通知を許可しますか？</h2><p>新しいお知らせや、管理者の場合は問題の修正依頼をすぐに確認できます。通知はブラウザの設定からいつでも変更できます。</p><div class="inline-actions"><button id="notificationLater" class="secondary-button" type="button">あとで</button><button id="notificationAllow" class="primary-button" type="button">通知を許可</button></div></section>`);
    const done = (value) => { dialog.onclose = null; closeDialog(); resolve(value); };
    $("#notificationLater").onclick = () => done("default");
    $("#notificationAllow").onclick = async () => {
      try {
        const permission = await Notification.requestPermission();
        if (permission === "granted") await registerPush();
        toast(permission === "granted" ? "通知を有効にしました。" : "通知は許可されませんでした。", permission !== "granted");
        done(permission);
      } catch (_) {
        toast("通知設定を開けませんでした。ブラウザ設定をご確認ください。", true);
        done("error");
      }
    };
    dialog.onclose = () => resolve("default");
  });
}
function formDialog(title, fields, submitLabel = "保存") {
  return new Promise((resolve) => {
    const inputHtml = fields.map((field) => {
      if (field.type === "checkbox") return `<label class="checkbox-row"><input name="${escapeHtml(field.name)}" type="checkbox" ${field.value ? "checked" : ""}>${escapeHtml(field.label)}</label>`;
      if (field.type === "select") return `<label>${escapeHtml(field.label)}<select name="${escapeHtml(field.name)}">${field.options.map((option) => `<option value="${escapeHtml(option.value)}" ${String(option.value) === String(field.value) ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select></label>`;
      return `<label>${escapeHtml(field.label)}${field.hint ? `<small class="field-note">${escapeHtml(field.hint)}</small>` : ""}<input name="${escapeHtml(field.name)}" type="${escapeHtml(field.type || "text")}" value="${escapeHtml(field.value || "")}" ${field.required ? "required" : ""}></label>`;
    }).join("");
    const dialog = openDialog(`<form id="modalForm" class="form-stack"><h2>${escapeHtml(title)}</h2>${inputHtml}<div class="inline-actions"><button id="modalCancel" class="secondary-button" type="button">キャンセル</button><button class="primary-button" type="submit">${escapeHtml(submitLabel)}</button></div></form>`);
    const done = (value) => { dialog.onclose = null; closeDialog(); resolve(value); };
    $("#modalCancel").onclick = () => done(null);
    $("#modalForm").onsubmit = (event) => { event.preventDefault(); const result = Object.fromEntries(new FormData(event.currentTarget)); fields.filter((field) => field.type === "checkbox").forEach((field) => { result[field.name] = event.currentTarget.elements[field.name].checked; }); done(result); };
    dialog.onclose = () => resolve(null);
  });
}

function questionImageEditor(item = {}) {
  const url = String(item.imageUrl || "");
  const description = String(item.imageDescription || "");
  return `<section class="question-image-editor">
    <div class="editor-section-heading"><strong>問題画像</strong><small>任意・10MB以下</small></div>
    <input data-role="image-file" type="file" accept="image/*">
    <input data-role="image-url" type="hidden" value="${escapeHtml(url)}">
    <input data-role="image-public-id" type="hidden" value="${escapeHtml(item.imagePublicId || "")}">
    <label>画像の説明<textarea data-role="image-description" rows="2" placeholder="画像の内容を文章で説明">${escapeHtml(description)}</textarea></label>
    <div class="question-image-preview" data-role="image-preview">${url ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(description || "問題画像")}"><button class="danger-button" data-action="remove-image" type="button">画像を削除</button>` : `<small>画像は登録されていません。</small>`}</div>
  </section>`;
}

function fillQuestionEditor(item = {}, index = 0, originalIndex = "") {
  const answers = Array.isArray(item.answers) && item.answers.length ? item.answers : [item.answer || ""];
  return `<article class="question-editor" data-kind="fill" data-question-id="${escapeHtml(item.id || crypto.randomUUID())}" data-original-index="${originalIndex}">
    <div class="editor-section-heading"><strong>穴埋め問題 ${index + 1}</strong><button class="danger-button compact-button" data-action="delete-question" type="button">削除</button></div>
    <label>公開設定<select data-role="question-publication"><option value="public">公開</option><option value="private" ${item.published === false ? "selected" : ""}>非公開</option></select></label>
    <label>問題文<textarea data-role="question" rows="3" placeholder="問題文を入力してください">${escapeHtml(item.question || "")}</textarea></label>
    ${questionImageEditor(item)}
    <label>模範解答の表示<input data-role="display-answer" value="${escapeHtml(item.answer || answers.join("・"))}" placeholder="例：心拍出量"></label>
    <div class="answer-editor" data-role="fill-answers"><div class="editor-section-heading"><strong>穴埋め解答欄</strong><small>複数の空欄にも対応</small></div>${answers.map((answer, answerIndex) => `<div class="editor-input-row"><input data-role="fill-answer" value="${escapeHtml(answer)}" placeholder="解答 ${answerIndex + 1}"><button class="danger-button compact-button" data-action="delete-fill-answer" type="button" aria-label="解答欄を削除">−</button></div>`).join("")}</div>
    <button class="secondary-button" data-action="add-fill-answer" type="button">＋ 解答欄を追加</button>
    <label>解説<textarea data-role="explanation" rows="3" placeholder="答えの理由や補足を入力">${escapeHtml(item.explanation || "")}</textarea></label>
    <label>出典・ソース（必須）<textarea data-role="source" rows="2" maxlength="1000" placeholder="例：第3回講義資料 p.12、教科書名・ページ、参考URL" required>${escapeHtml(item.source || "")}</textarea><small class="field-note">この問題の根拠となる資料やページを必ず入力してください。</small></label>
  </article>`;
}

function quizChoiceEditor(choice = "", correct = false, index = 0) {
  return `<div class="editor-input-row quiz-choice-row"><label class="correct-choice"><input data-role="quiz-correct" type="checkbox" ${correct ? "checked" : ""}><span>正解</span></label><input data-role="quiz-choice" value="${escapeHtml(choice)}" placeholder="選択肢 ${index + 1}"><button class="danger-button compact-button" data-action="delete-choice" type="button" aria-label="選択肢を削除">−</button></div>`;
}

function quizQuestionEditor(item = {}, index = 0, originalIndex = "") {
  const choices = Array.isArray(item.choices) && item.choices.length ? item.choices : ["", "", "", ""];
  const correct = Array.isArray(item.answers) && item.answers.length ? item.answers.map(Number) : [Number(item.answer) || 0];
  return `<article class="question-editor" data-kind="quiz" data-question-id="${escapeHtml(item.id || crypto.randomUUID())}" data-original-index="${originalIndex}">
    <div class="editor-section-heading"><strong>選択問題 ${index + 1}</strong><button class="danger-button compact-button" data-action="delete-question" type="button">削除</button></div>
    <label>公開設定<select data-role="question-publication"><option value="public">公開</option><option value="private" ${item.published === false ? "selected" : ""}>非公開</option></select></label>
    <label>問題文<textarea data-role="question" rows="3" placeholder="問題文を入力してください">${escapeHtml(item.question || "")}</textarea></label>
    ${questionImageEditor(item)}
    <div class="answer-editor" data-role="quiz-choices"><div class="editor-section-heading"><strong>選択肢・答え</strong><small>正解を複数選択できます</small></div>${choices.map((choice, choiceIndex) => quizChoiceEditor(choice, correct.includes(choiceIndex), choiceIndex)).join("")}</div>
    <button class="secondary-button" data-action="add-choice" type="button">＋ 選択肢を追加</button>
    <label>解説<textarea data-role="explanation" rows="3" placeholder="答えの理由や補足を入力">${escapeHtml(item.explanation || "")}</textarea></label>
    <label>出典・ソース（必須）<textarea data-role="source" rows="2" maxlength="1000" placeholder="例：第3回講義資料 p.12、教科書名・ページ、参考URL" required>${escapeHtml(item.source || "")}</textarea><small class="field-note">この問題の根拠となる資料やページを必ず入力してください。</small></label>
  </article>`;
}

function readQuestionImage(card) {
  return {
    imageUrl: card.querySelector('[data-role="image-url"]')?.value.trim() || "",
    imagePublicId: card.querySelector('[data-role="image-public-id"]')?.value.trim() || "",
    imageDescription: card.querySelector('[data-role="image-description"]')?.value.trim() || "",
  };
}

async function uploadQuestionImage(file, editor, context) {
  const preview = editor.querySelector('[data-role="image-preview"]');
  preview.innerHTML = `<small>画像をアップロードしています…</small>`;
  const result = await uploadStudyFile(file, "question");
  editor.querySelector('[data-role="image-url"]').value = result.secureUrl;
  editor.querySelector('[data-role="image-public-id"]').value = result.publicId;
  const description = editor.querySelector('[data-role="image-description"]').value.trim();
  preview.innerHTML = `<img src="${escapeHtml(result.secureUrl)}" alt="${escapeHtml(description || "問題画像")}"><button class="danger-button" data-action="remove-image" type="button">画像を削除</button>`;
  context.toast("画像を追加しました。");
}

function addQuestionEditorHelp(form, inDialog) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `question-editor-help primary-button${inDialog ? " in-dialog" : ""}`;
  button.textContent = "？";
  button.setAttribute("aria-label", "問題の入力方法");
  button.setAttribute("aria-haspopup", "dialog");
  const help = document.createElement("dialog");
  help.className = "app-dialog";
  help.setAttribute("aria-labelledby", "questionEditorHelpTitle");
  help.innerHTML = `<div class="form-stack">
    <h2 id="questionEditorHelpTitle">問題の入力方法</h2>
    <ol class="content-list">
      <li><strong>単元情報</strong><br>単元名を入力します。必要に応じて、試験範囲・要約・重要ポイントを入力してください。</li>
      <li><strong>穴埋め問題</strong><br>問題文の空欄を「（　）」などで示し、解答欄に正解を入力します。空欄が複数ある場合は、問題文に出てくる順番で解答欄を追加します。</li>
      <li><strong>選択問題</strong><br>問題文と選択肢を2つ以上入力し、正しい選択肢の「正解」にチェックを入れます。正解が複数なら、すべてにチェックを入れます。</li>
      <li><strong>解説・出典・画像</strong><br>解説には正解の理由を書きます。出典・ソースは各問題に必須です。資料名、ページ番号、URLなどを入力してください。画像と画像の説明は必要に応じて追加できます。</li>
      <li><strong>保存・公開</strong><br>画面下のボタンで編集内容を保存、公開、または公開申請します。</li>
    </ol>
  </div><button class="secondary-button" type="button" autofocus>閉じる</button>`;
  button.onclick = () => help.showModal();
  help.querySelector("button").onclick = () => help.close();
  help.addEventListener("close", () => { if (button.isConnected) button.focus({ preventScroll: true }); });
  form.append(button, help);
}

function unitEditor(unit = {}, context, target = null) {
  return new Promise((resolve) => {
    const saveAction = unit.published ? "publish" : "save";
    const author = context.profile?.role === "author";
    const directPublisher = context.profile?.studentNumber === "2510044" || context.profile?.role === "staff";
    const publicationLabel = directPublisher ? "学生に公開" : "公開を申請";
    const publicationHint = directPublisher
      ? "各問題の公開設定を確認し、学生向けに反映できます。"
      : "各問題の公開設定は「公開を申請」で審査に送られ、承認後に学生側へ反映されます。";
    const saveLabel = unit.published || author ? publicationLabel : "編集内容を保存";
    const publishButton = unit.published || author ? "" : `<button id="publishQuestions" class="primary-button" type="submit" data-submit-action="publish">${publicationLabel}</button>`;
    const editorHtml = `<form id="unitEditorForm" class="form-stack admin-editor"><div class="editor-title"><div><span class="chip">問題編集</span><h2>${escapeHtml(unit.name || "単元")}</h2></div></div><section class="editor-publish-panel" aria-labelledby="editorPublishTitle"><div><span class="chip ${unit.published ? "" : "danger"}">${unit.published ? "公開中" : "非公開"}</span><h3 id="editorPublishTitle">保存・公開</h3><p>${publicationHint}</p></div><div class="editor-publish-actions"><button id="saveEditedQuestions" class="${unit.published ? "primary-button" : "secondary-button"}" type="submit" data-submit-action="${saveAction}">${saveLabel}</button>${publishButton}${unit.published && !author ? `<button id="unpublishQuestions" class="danger-button" type="button">非公開にする</button>` : ""}</div></section><section class="editor-block"><div class="split"><label>単元名<input name="name" value="${escapeHtml(unit.name || "")}" required maxlength="100"></label></div><label>試験範囲<input name="range" value="${escapeHtml(unit.range || "")}" maxlength="300"></label></section><details class="editor-block" open><summary>要約・重要ポイント</summary><label>要約（1行につき1項目）<textarea name="summary" rows="4">${escapeHtml((unit.summary || []).join("\n"))}</textarea></label><label>重要ポイント（1行につき1項目）<textarea name="important_points" rows="4">${escapeHtml((unit.important_points || []).join("\n"))}</textarea></label></details><details class="editor-block" open><summary>穴埋め問題 <span id="fillCount" class="chip"></span></summary><div id="fillQuestionList" class="editor-question-list"></div><button id="addFillQuestion" class="secondary-button" type="button">＋ 穴埋め問題を作成</button></details><details class="editor-block" open><summary>選択問題 <span id="quizCount" class="chip"></span></summary><div id="quizQuestionList" class="editor-question-list"></div><button id="addQuizQuestion" class="secondary-button" type="button">＋ 選択問題を作成</button></details><details class="editor-block"><summary>JSON一括読み込み</summary><textarea id="fullJson" class="code-area" rows="8" placeholder='{
  "summary": [
    "呼吸器系は酸素を取り込み、二酸化炭素を排出する。"
  ],
  "important_points": [
    "肺胞と毛細血管の間でガス交換が行われる。"
  ],
  "fill_blank": [
    {
      "question": "肺でガス交換が行われる場所は（　）である。",
      "answers": [
        "肺胞"
      ],
      "explanation": "肺胞と毛細血管の間でガス交換が行われる。",
      "source": "資料名・ページ番号"
    }
  ],
  "quiz": [
    {
      "question": "肺でガス交換が行われる場所はどれか。",
      "choices": [
        "気管",
        "肺胞",
        "咽頭",
        "喉頭"
      ],
      "answer": 1,
      "explanation": "肺胞がガス交換を担う。",
      "source": "資料名・ページ番号"
    },
    {
      "question": "肺胞で交換される気体を2つ選べ。",
      "choices": [
        "酸素",
        "窒素",
        "二酸化炭素",
        "ヘリウム"
      ],
      "answers": [
        0,
        2
      ],
      "explanation": "酸素は血液へ、二酸化炭素は肺胞へ移動する。",
      "source": "資料名・ページ番号"
    }
  ]
}'></textarea><button id="applyJson" class="secondary-button" type="button">JSONを編集画面へ反映</button></details><div class="editor-sticky-actions"><button id="unitCancel" class="secondary-button" type="button">単元一覧へ戻る</button><span>${directPublisher ? "公開操作は画面上部の「保存・公開」から行います。" : "画面上部の「公開を申請」から審査に送れます。"}</span></div><p id="unitStatus" class="status"></p></form>`;
    let dialog = null;
    const host = target || $("#dialogContent");
    if (target) host.innerHTML = editorHtml;
    else dialog = openDialog(editorHtml);
    const form = $("#unitEditorForm", host);
    addQuestionEditorHelp(form, Boolean(dialog));
    const fillList = $("#fillQuestionList");
    const quizList = $("#quizQuestionList");
    let submitAction = saveAction;
    const originalCounts = {
      fill_blank: Array.isArray(unit.fill_blank) ? unit.fill_blank.length : 0,
      quiz: Array.isArray(unit.quiz) ? unit.quiz.length : 0,
    };
    const updateLabels = () => {
      fillList.querySelectorAll('[data-kind="fill"]').forEach((card, index) => { card.querySelector(".editor-section-heading strong").textContent = `穴埋め問題 ${index + 1}`; });
      quizList.querySelectorAll('[data-kind="quiz"]').forEach((card, index) => { card.querySelector(".editor-section-heading strong").textContent = `選択問題 ${index + 1}`; });
      $("#fillCount").textContent = `${fillList.children.length}問`;
      $("#quizCount").textContent = `${quizList.children.length}問`;
    };
    const renderQuestions = (data = {}, trackOriginal = false) => {
      fillList.innerHTML = (data.fill_blank || []).map((item, index) => fillQuestionEditor(item, index, trackOriginal ? index : "")).join("");
      quizList.innerHTML = (data.quiz || []).map((item, index) => quizQuestionEditor(item, index, trackOriginal ? index : "")).join("");
      updateLabels();
    };
    const done = (value) => { if (dialog) { dialog.onclose = null; closeDialog(); } resolve(value); };
    renderQuestions(unit, true);
    $("#unitCancel").onclick = () => done(null);
    form.querySelectorAll("[data-submit-action]").forEach((button) => button.addEventListener("click", () => { submitAction = button.dataset.submitAction; }));
    $("#unpublishQuestions")?.addEventListener("click", async () => {
      if (await context.confirm("この単元を非公開にしますか？")) done({ _action: "unpublish" });
    });
    $("#addFillQuestion").onclick = () => { fillList.insertAdjacentHTML("beforeend", fillQuestionEditor({}, fillList.children.length)); updateLabels(); };
    $("#addQuizQuestion").onclick = () => { quizList.insertAdjacentHTML("beforeend", quizQuestionEditor({}, quizList.children.length)); updateLabels(); };
    form.addEventListener("click", (event) => {
      const action = event.target.closest("[data-action]")?.dataset.action;
      if (!action) return;
      const card = event.target.closest(".question-editor");
      if (action === "delete-question") { card.remove(); updateLabels(); }
      if (action === "add-fill-answer") {
        const area = card.querySelector('[data-role="fill-answers"]');
        const index = area.querySelectorAll('[data-role="fill-answer"]').length;
        area.insertAdjacentHTML("beforeend", `<div class="editor-input-row"><input data-role="fill-answer" placeholder="解答 ${index + 1}"><button class="danger-button compact-button" data-action="delete-fill-answer" type="button" aria-label="解答欄を削除">−</button></div>`);
      }
      if (action === "delete-fill-answer") {
        const area = event.target.closest('[data-role="fill-answers"]');
        if (area.querySelectorAll('[data-role="fill-answer"]').length > 1) event.target.closest(".editor-input-row").remove();
        else context.toast("解答欄は1つ以上必要です。", true);
      }
      if (action === "add-choice") {
        const area = card.querySelector('[data-role="quiz-choices"]');
        const index = area.querySelectorAll(".quiz-choice-row").length;
        area.insertAdjacentHTML("beforeend", quizChoiceEditor("", false, index));
      }
      if (action === "delete-choice") {
        const area = event.target.closest('[data-role="quiz-choices"]');
        if (area.querySelectorAll(".quiz-choice-row").length > 2) event.target.closest(".quiz-choice-row").remove();
        else context.toast("選択肢は2つ以上必要です。", true);
      }
      if (action === "remove-image") {
        const editor = event.target.closest(".question-image-editor");
        editor.querySelector('[data-role="image-url"]').value = "";
        editor.querySelector('[data-role="image-public-id"]').value = "";
        editor.querySelector('[data-role="image-file"]').value = "";
        editor.querySelector('[data-role="image-preview"]').innerHTML = `<small>画像は登録されていません。</small>`;
      }
    });
    form.addEventListener("change", async (event) => {
      if (!event.target.matches('[data-role="image-file"]') || !event.target.files?.[0]) return;
      event.target.disabled = true;
      try { await uploadQuestionImage(event.target.files[0], event.target.closest(".question-image-editor"), context); }
      catch (error) { context.toast(error.message, true); event.target.closest('[data-role="image-preview"]').innerHTML = `<small>アップロードに失敗しました。</small>`; }
      finally { event.target.disabled = false; }
    });
    $("#applyJson").onclick = () => {
      try {
        const parsed = parseUnitJson($("#fullJson").value);
        form.elements.summary.value = parsed.summary.join("\n");
        form.elements.important_points.value = parsed.important_points.join("\n");
        renderQuestions(parsed);
        status($("#unitStatus"), "JSONを編集画面へ反映しました。");
      } catch (error) { status($("#unitStatus"), error.message, true); }
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      const fill_blank = [...fillList.querySelectorAll('[data-kind="fill"]')].map((card) => {
        const answers = [...card.querySelectorAll('[data-role="fill-answer"]')].map((input) => input.value.trim()).filter(Boolean);
        return { id: card.dataset.questionId, published: card.querySelector('[data-role="question-publication"]').value === "public", question: card.querySelector('[data-role="question"]').value.trim(), answer: card.querySelector('[data-role="display-answer"]').value.trim() || answers.join("・"), answers, explanation: card.querySelector('[data-role="explanation"]').value.trim(), source: card.querySelector('[data-role="source"]').value.trim(), ...readQuestionImage(card) };
      });
      const quiz = [...quizList.querySelectorAll('[data-kind="quiz"]')].map((card) => {
        const rows = [...card.querySelectorAll(".quiz-choice-row")];
        const choices = rows.map((row) => row.querySelector('[data-role="quiz-choice"]').value.trim());
        const answers = rows.map((row, index) => row.querySelector('[data-role="quiz-correct"]').checked ? index : -1).filter((index) => index >= 0);
        return { id: card.dataset.questionId, published: card.querySelector('[data-role="question-publication"]').value === "public", question: card.querySelector('[data-role="question"]').value.trim(), choices, answer: answers[0] ?? 0, ...(answers.length > 1 ? { answers } : {}), explanation: card.querySelector('[data-role="explanation"]').value.trim(), source: card.querySelector('[data-role="source"]').value.trim(), ...readQuestionImage(card) };
      });
      if (fill_blank.some((item) => !item.question || !item.answers.length)) { status($("#unitStatus"), "穴埋め問題の問題文と解答を入力してください。", true); return; }
      if (quiz.some((item) => !item.question || item.choices.length < 2 || item.choices.some((choice) => !choice) || !Array.isArray(item.answers) && !Number.isInteger(item.answer))) { status($("#unitStatus"), "選択問題の問題文・2つ以上の選択肢・正解を入力してください。", true); return; }
      const missingFillSource = fill_blank.findIndex((item) => !item.source);
      if (missingFillSource >= 0) { status($("#unitStatus"), `穴埋め問題 ${missingFillSource + 1} の出典・ソースを入力してください。`, true); fillList.children[missingFillSource]?.querySelector('[data-role="source"]')?.focus(); return; }
      const missingQuizSource = quiz.findIndex((item) => !item.source);
      if (missingQuizSource >= 0) { status($("#unitStatus"), `選択問題 ${missingQuizSource + 1} の出典・ソースを入力してください。`, true); quizList.children[missingQuizSource]?.querySelector('[data-role="source"]')?.focus(); return; }
      const quizWithoutAnswer = [...quizList.querySelectorAll('[data-kind="quiz"]')].some((card) => !card.querySelector('[data-role="quiz-correct"]:checked'));
      if (quizWithoutAnswer) { status($("#unitStatus"), "選択問題ごとに正解を1つ以上選んでください。", true); return; }
      const data = new FormData(form);
      const buildMap = (list, size) => {
        const map = Array(size).fill(-1);
        [...list.children].forEach((card, newIndex) => {
          const oldIndex = Number(card.dataset.originalIndex);
          if (card.dataset.originalIndex !== "" && Number.isInteger(oldIndex) && oldIndex >= 0 && oldIndex < size) map[oldIndex] = newIndex;
        });
        return map;
      };
      if (submitAction === "publish" && !window.confirm("この問題を学生へ公開しますか？")) { submitAction = "save"; return; }
      done({ _action: submitAction, name: data.get("name"), order: Number(unit.order) || 0, range: data.get("range"), summary: data.get("summary"), important_points: data.get("important_points"), fill_blank, quiz, _questionMaps: { fill_blank: buildMap(fillList, originalCounts.fill_blank), quiz: buildMap(quizList, originalCounts.quiz) } });
    };
    if (dialog) dialog.onclose = () => resolve(null);
  });
}

const context = { loading, toast, show, confirm: confirmDialog, choose: chooseDialog, report: reportDialog, enableAdminNotifications, form: formDialog, unitEditor: (unit, target) => unitEditor(unit, context, target), profile: null, reportCount: 0 };

function updateReportBadge(count) {
  const safe = Math.max(0, Number(count) || 0);
  context.reportCount = safe;
  const badge = $("#adminReportBadge");
  badge.textContent = safe > 99 ? "99+" : String(safe);
  badge.hidden = safe === 0;
  document.querySelectorAll("[data-report-menu-badge]").forEach((item) => {
    item.textContent = safe > 99 ? "99+" : String(safe);
    item.hidden = safe === 0;
  });
}

async function showAdminReportNotification(report) {
  const title = "新しい修正依頼";
  const body = `${report.reporterName || "学生"}：${report.reason || "問題の修正依頼"}`;
  toast(`${title}が届きました。`);
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const registration = await navigator.serviceWorker?.ready;
    if (registration) await registration.showNotification(title, { body, icon: "assets/cmu-icon.png", badge: "assets/cmu-icon.png", data: { url: `${location.origin}${location.pathname}?page=admin` }, tag: `study-report-${report.id}` });
    else new Notification(title, { body, icon: "assets/cmu-icon.png", tag: `study-report-${report.id}` });
  } catch (_) {}
}

function startAdminReportWatch() {
  stopReportWatch?.();
  stopReportWatch = null;
  knownOpenReportIds = new Set();
  if (!["admin", "staff"].includes(profile?.role)) { updateReportBadge(0); return; }
  let initialized = false;
  stopReportWatch = watchOpenQuestionReports((reports) => {
    updateReportBadge(reports.length);
    if (initialized) reports.filter((report) => !knownOpenReportIds.has(report.id)).forEach(showAdminReportNotification);
    knownOpenReportIds = new Set(reports.map((report) => report.id));
    initialized = true;
  }, (error) => console.warn("修正依頼の通知を更新できませんでした。", error));
}

function startPublicationWatch() {
  stopPublicationWatch?.();
  stopPublicationWatch = null;
  const uid = auth.currentUser?.uid;
  if (!uid || profile?.role !== "admin") return;
  const storageKey = `cmu-checked-publications-${uid}`;
  let seen;
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored !== null) seen = new Set(JSON.parse(stored));
  } catch {}
  const notify = async request => {
    const hourInJapan = time => Number(new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Tokyo", hour: "2-digit", hourCycle: "h23",
    }).format(time));
    const createdAt = request.createdAt?.toDate?.();
    if (!createdAt || hourInJapan(createdAt) < 7 || hourInJapan(createdAt) >= 22
      || hourInJapan(new Date()) < 7 || hourInJapan(new Date()) >= 22) return;
    toast("新しい問題公開申請が届きました。");
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const url = new URL(location.pathname, location.origin);
      url.searchParams.set("page", "admin");
      url.searchParams.set("publication", request.id);
      const options = { body: "タップして公開申請を確認", icon: "assets/cmu-icon.png", tag: `cmu-publication-${request.id}`, data: { url: url.href } };
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration?.active) await registration.showNotification("問題公開申請", options);
      else {
        const notification = new Notification("問題公開申請", options);
        notification.onclick = () => { window.focus(); location.href = url.href; };
      }
    } catch (error) { console.warn("公開申請の通知を表示できませんでした。", error); }
  };
  stopPublicationWatch = watchPendingPublications(rows => {
    if (auth.currentUser?.uid !== uid) return;
    if (seen) rows.filter(row => row.authorUid !== uid && !seen.has(row.id)).forEach(notify);
    seen = new Set(rows.map(row => row.id));
    try { localStorage.setItem(storageKey, JSON.stringify([...seen])); } catch {}
  }, error => console.warn("公開申請を監視できませんでした。", error));
}

function updateNoticeBadge() {
  const count = latestAnnouncements.filter((item) => !latestAnnouncementReads.has(item.id)
    || Number(latestAnnouncementReads.get(item.id) || 0) < Number(item.notificationRevision || 0)).length;
  const badge = $("#noticeUnreadBadge");
  badge.textContent = count > 99 ? "99+" : String(count);
  badge.hidden = count === 0;
}

async function showStudentNoticeNotification(item) {
  toast(`新しいお知らせ：${item.title}`);
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const url = `${location.origin}${location.pathname}?page=notices&notice=${encodeURIComponent(item.id)}`;
    const registration = await navigator.serviceWorker?.ready;
    if (registration) await registration.showNotification(item.title, { body: String(item.bodyText || "").slice(0, 120), icon: "assets/cmu-icon.png", badge: "assets/cmu-icon.png", data: { url }, tag: `study-notice-${item.id}` });
    else new Notification(item.title, { body: String(item.bodyText || "").slice(0, 120), icon: "assets/cmu-icon.png", tag: `study-notice-${item.id}` });
  } catch (_) {}
}

function startStudentNoticeWatch() {
  stopNoticeBadgeWatch?.();
  stopNoticeReadWatch?.();
  stopNoticeBadgeWatch = null;
  stopNoticeReadWatch = null;
  knownAnnouncementRevisions = new Map();
  latestAnnouncements = [];
  latestAnnouncementReads = new Map();
  updateNoticeBadge();
  if (!auth.currentUser) return;
  let initialized = false;
  stopNoticeBadgeWatch = watchAnnouncements({}, (items) => {
    latestAnnouncements = items;
    updateNoticeBadge();
    if (initialized) items.filter((item) => {
      const revision = Number(item.notificationRevision || 0);
      const previous = knownAnnouncementRevisions.get(item.id);
      return revision > 0 && (previous === undefined || revision > previous);
    });
    knownAnnouncementRevisions = new Map(items.map((item) => [item.id, Number(item.notificationRevision || 0)]));
    initialized = true;
  }, (error) => console.warn("お知らせを更新できませんでした。", error));
  stopNoticeReadWatch = watchAnnouncementReads(auth.currentUser.uid, (reads) => {
    latestAnnouncementReads = reads;
    updateNoticeBadge();
  }, (error) => console.warn("既読状態を更新できませんでした。", error));
}

function setTheme(theme) {
  const dark = theme === "dark";
  document.documentElement.classList.add("theme-changing");
  document.documentElement.classList.toggle("dark", dark);
  localStorage.setItem("caremateTestTheme", dark ? "dark" : "light");
  $("#themeToggle").textContent = dark ? "☀" : "☾";
  $("#themeToggle").setAttribute("aria-label", dark ? "ライトモードへ切り替える" : "ダークモードへ切り替える");
  $("meta[name=theme-color]").content = dark ? "#050505" : "#08aeb8";
  clearTimeout(setTheme.timer);
  setTheme.timer = setTimeout(() => document.documentElement.classList.remove("theme-changing"), 320);
}

async function renderSettings(root) {
  const accountLine = ["admin", "staff"].includes(profile.role) ? profile.studentNumber : `${profile.studentNumber} / ${profile.email}`;
  root.innerHTML = `<section class="hero"><div><span class="chip">アカウント</span><h2>${escapeHtml(profile.name)}</h2><p>${escapeHtml(accountLine)}</p><p>3時間操作がないと自動でログアウトします。</p></div><span class="hero-badge">${profile.studentNumber === "2510044" ? "主管理者" : ["admin", "staff"].includes(profile.role) ? (profile.role === "staff" ? "教職員" : "管理者") : profile.role === "author" ? "問題作成者" : "学生"}</span></section><section class="panel"><div class="panel-header"><div><h2>ログイン保護</h2><p>共有端末や置き忘れから学習情報を守ります。</p></div><span class="chip">自動</span></div><div class="security-summary"><p><strong>操作がない場合</strong><span>${sessionDurationText(SESSION_IDLE_MS)}で自動ログアウト</span></p><p><strong>連続ログイン</strong><span>最長${sessionDurationText(SESSION_ABSOLUTE_MS)}</span></p></div><p class="hint">期限が切れた後は、学籍番号とパスワードでもう一度ログインしてください。</p></section><section class="panel"><div class="panel-header"><div><h2>パスワード変更</h2><p>現在のパスワードを確認して変更します。</p></div></div><form id="passwordForm" class="form-stack"><label>現在のパスワード<input name="currentPassword" type="password" autocomplete="current-password" required minlength="8"></label><label>新しいパスワード<input name="nextPassword" type="password" autocomplete="new-password" required minlength="8"></label><label>新しいパスワード（再入力）<input name="confirmPassword" type="password" autocomplete="new-password" required minlength="8"></label><button class="primary-button" type="submit">パスワードを変更</button><p id="passwordStatus" class="status"></p></form></section><section class="panel"><div class="panel-header"><div><h2>ログアウト</h2><p>この端末のログイン状態を終了します。</p></div></div><button id="logoutButton" class="danger-button" type="button">ログアウト</button></section>`;
  root.insertAdjacentHTML("afterbegin", `<section class="panel form-stack"><h2>お知らせ通知</h2><p>通知は端末ごとの登録が必要です。</p><button id="enableNoticePush" class="primary-button" type="button">この端末の通知を登録</button>${profile.studentNumber === '2510044' ? '<button id="testOwnerPush" class="secondary-button" type="button">自分だけにテスト通知</button>' : ''}<p id="noticePushStatus" class="status" role="status">${escapeHtml(pushEnvironmentMessage() || 'この端末の通知登録を確認しています…')}</p></section>`);
  const output = root.querySelector('#noticePushStatus');
  const updatePushStatus = async () => {
    const reason = pushEnvironmentMessage();
    if (reason) { output.textContent = reason; return; }
    if (Notification.permission !== 'granted') { output.textContent = 'この端末の通知は未登録です。上のボタンから許可してください。'; return; }
    try { output.textContent = await registerPush() ? 'この端末は通知先として登録済みです。' : 'この端末の通知は未登録です。'; }
    catch (error) { output.textContent = error.message; }
  };
  void updatePushStatus();
  root.querySelector('#enableNoticePush').onclick = async event => {
    event.currentTarget.disabled = true;
    try { await enableAdminNotifications(); output.textContent = 'この端末への通知を登録しました。'; }
    catch (error) { output.textContent = error.message; }
    finally { if (root.isConnected) root.querySelector('#enableNoticePush').disabled = false; }
  };
  root.querySelector('#testOwnerPush')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await enablePushFromTap();
      const result = await pushApi('testStudyOwnerNotification');
      output.textContent = result.sent > 0 ? `2510044だけに送信しました（${result.sent}台）。このスマホへの到着をご確認ください。` : '通知を送信できませんでした。端末登録をご確認ください。';
    } catch (error) { output.textContent = error.message; }
    finally { button.disabled = false; }
  });
  $("#passwordForm", root).addEventListener("submit", async (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const output = $("#passwordStatus", root); if (form.get("nextPassword") !== form.get("confirmPassword")) { status(output, "新しいパスワードが一致しません。", true); return; } try { loading(true, "パスワードを変更中…"); await changeOwnPassword(form.get("currentPassword"), form.get("nextPassword")); event.currentTarget.reset(); status(output, "パスワードを変更しました。"); } catch (error) { status(output, authErrorMessage(error), true); } finally { loading(false); } });
  if (profile.inviteCode && !profile.invitedStudent && !profile.universityEmailConfirmed && profile.studentNumber !== "2510044") {
    root.insertAdjacentHTML("beforeend", '<section class="panel form-stack"><h2>大学メールの確認</h2><p>学生の役職に変更する前に、大学メールへ届くリンクを開き、もう一度このボタンを押してください。</p><button id="linkUniversityEmail" class="secondary-button">大学メールを確認</button><p id="universityEmailStatus" role="status"></p></section>');
    const button = $("#linkUniversityEmail", root);
    button.onclick = async () => {
      button.disabled = true;
      try {
        const linked = await linkUniversityEmail(profile.studentNumber);
        if (linked) profile.universityEmailConfirmed = true;
        status($("#universityEmailStatus", root), linked ? "大学メールの確認が完了しました。管理者が学生に変更できます。" : "確認メールを送信しました。");
      } catch (error) { status($("#universityEmailStatus", root), authErrorMessage(error), true); }
      finally { button.disabled = false; }
    };
  }
  $("#logoutButton", root).addEventListener("click", async () => { if (await confirmDialog("ログアウトしますか？")) { loading(true, "ログアウト中…"); await logout(); location.reload(); } });
}

async function navigate(page, publicationId = "") {
  if (page === 'dictionary' && profile.studentNumber !== '2510044') page = 'test';
  stopStudyUnitWatch();
  stopNoticeViewWatch();
  if (page === "admin" && !["admin", "staff", "author"].includes(profile.role)) page = "test";
  currentPage = page;
  $("#pageTitle").textContent = page === "test" ? "試験対策" : page === "analytics" ? "学習分析" : page === "notices" ? "お知らせ" : page === "settings" ? "設定" : "管理";
  $("#bottomNav").querySelectorAll("[data-page]").forEach((button) => button.classList.toggle("active", button.dataset.page === page));
  const previous = $("#appContent");
  const root = previous.cloneNode(false);
  root.innerHTML = '<p class="empty" role="status">読み込み中…</p>';
  previous.replaceWith(root);
  try {
    if (page === 'dictionary') { $('#pageTitle').textContent = '辞書'; await renderDictionary(root, profile); }
    if (page === "test") await renderTestHome(root, context);
    if (page === "analytics") await renderPersonalAnalytics(root, context);
    if (page === "settings") await renderSettings(root);
    if (page === "notices") renderStudentNotices(root, context, { focusId: new URLSearchParams(location.search).get("notice") || "" });
    if (page === "admin") await renderAdmin(root, context, publicationId);
    if (root.isConnected && !publicationId) window.scrollTo({ top: 0, behavior: "instant" });
  } catch (error) {
    if (!root.isConnected) return;
    root.innerHTML = `<section class="panel"><div class="empty"><strong>画面を読み込めませんでした</strong><p>${escapeHtml(error.message)}</p><button id="retryPage" class="primary-button">再読み込み</button></div></section>`;
    root.querySelector("#retryPage").onclick = () => navigate(page);
  }
}

async function enterApp(foundProfile) {
  profile = foundProfile; context.profile = foundProfile;
  if (profile.active === false) { await logout(); throw new Error("このアカウントは管理者により利用停止されています。"); }
  $("#adminNav").hidden = !["admin", "staff", "author"].includes(profile.role);
  $("#adminNav b").textContent = profile.role === "author" ? "作成" : "管理";
  $('#dictionaryNav').hidden = profile.studentNumber !== '2510044';
  $("#noticesNav").hidden = false;
  startAdminReportWatch();
  startPublicationWatch();
  startStudentNoticeWatch();
  void registerPush().catch(error => toast(`通知登録：${error.message}`, true));
  startSessionGuard(auth.currentUser.uid);
  showOnly("#appShell");
  const requestedPage = new URLSearchParams(location.search).get("page");
  const canReview = requestedPage === "admin" && ["admin", "staff"].includes(profile.role);
  const publicationId = new URLSearchParams(location.search).get("publication") || "";
  void navigate(canReview ? "admin" : requestedPage === "notices" ? "notices" : "test", canReview ? publicationId : "");
}

async function routeAuthenticatedUser(user) {
  if (!await ensureCurrentSession(user)) return;
  const foundProfile = await getCurrentProfile();
  if (foundProfile) {
    const invitedAccess = isAdminAuthEmail(user.email) && (
      ["admin", "staff", "author"].includes(foundProfile.role)
      || (foundProfile.role === "student" && foundProfile.invitedStudent === true)
    );
    if (invitedAccess || user.emailVerified) { await enterApp(foundProfile); return; }
    $("#verifyEmail").textContent = user.email || ""; showOnly("#verifyScreen"); return;
  }
  const pending = JSON.parse(sessionStorage.getItem("caremateTestPending") || "{}");
  if (pending.mode === "admin") {
    showOnly("#adminPasswordScreen");
    return;
  }
  if (isAdminAuthEmail(user.email)) {
    await discardIncompleteAdminAccount();
    throw new Error("管理者登録が完了していません。発行された登録コードで最初から登録してください。");
  }
  if (!user.emailVerified) {
    $("#verifyEmail").textContent = user.email || ""; showOnly("#verifyScreen"); return;
  }
  const studentNumber = pending.studentNumber || String(user.email || "").split("@")[0];
  const completed = await completeStudentRegistration(studentNumber);
  sessionStorage.removeItem("caremateTestPending");
  await enterApp(completed);
  promptRegistrationNotificationPermission();
}

function bindEvents() {
  $("#showLogin").onclick = () => { $("#loginForm").hidden = false; $("#registerForm").hidden = true; $("#showLogin").classList.add("active"); $("#showRegister").classList.remove("active"); status($("#authStatus")); };
  $("#showRegister").onclick = () => { $("#loginForm").hidden = true; $("#registerForm").hidden = false; $("#showLogin").classList.remove("active"); $("#showRegister").classList.add("active"); status($("#authStatus")); };
  $("#toggleAdminRegistration").onclick = () => {
    registrationMode = registrationMode === "student" ? "admin" : "student";
    const admin = registrationMode === "admin";
    $("#registerHint").textContent = admin ? "管理者から発行された登録コードで登録します。" : "大学メールへ本人確認メールを送信します。メールアドレスは学籍番号から自動設定されます。";
    $("#registerPasswordLabel").textContent = admin ? "管理者登録コード" : "パスワード";
    $("#registerSubmit").textContent = admin ? "管理者登録を続ける" : "確認メールを送信";
    $("#toggleAdminRegistration").textContent = admin ? "学生として登録する" : "問題作成者・管理者として登録する";
    $("#registerForm").reset();
  };
  $("#loginForm").onsubmit = async (event) => { event.preventDefault(); const submit = event.submitter || $("#loginForm button[type=submit]"); if (submit?.disabled) return; if (submit) submit.disabled = true; try { status($("#authStatus")); loading(true, "ログイン中…"); const user = await loginAccount({ studentNumber: $("#loginStudentNumber").value, password: $("#loginPassword").value }); createStoredSession(user.uid); await routeAuthenticatedUser(user); } catch (error) { status($("#authStatus"), authErrorMessage(error), true); } finally { if (submit) submit.disabled = false; loading(false); } };
  $("#forgotPassword").onclick = async () => {
    const result = await formDialog("パスワードを忘れた方", [{ name: "studentNumber", label: "学籍番号", value: "", required: true }], "送信");
    if (!result) return;
    try {
      loading(true, "再設定メールを送信中…");
      await requestPasswordReset(result.studentNumber);
      await show(`<h2>メールを確認してください</h2><p>登録されているActive!Mailへ、パスワード再設定用のメールを送信しました。</p><p class="hint">安全のため、登録の有無にかかわらず同じ案内を表示しています。メール内のリンクから新しいパスワードを設定してください。</p>`);
    } catch (error) { status($("#authStatus"), authErrorMessage(error), true); } finally { loading(false); }
  };
  $("#registerForm").onsubmit = async (event) => {
    event.preventDefault();
    const studentNumber = $("#registerStudentNumber").value.trim();
    const password = $("#registerPassword").value;
    if (password !== $("#registerPasswordConfirm").value) { status($("#authStatus"), "入力内容が一致しません。", true); return; }
    try {
      if (registrationMode === "student") {
        loading(true, "確認メールを送信中…");
        sessionStorage.setItem("caremateTestPending", JSON.stringify({ mode: "student", studentNumber }));
        const user = await registerStudentAccount({ studentNumber, password });
        createStoredSession(user.uid);
        await routeAuthenticatedUser(user);
      } else {
        loading(true, "管理者権限を確認中…");
        sessionStorage.setItem("caremateTestPending", JSON.stringify({ mode: "admin", studentNumber, registrationCode: password }));
        const user = await beginAdminRegistration({ studentNumber, registrationCode: password });
        createStoredSession(user.uid);
        await routeAuthenticatedUser(user);
      }
    } catch (error) {
      sessionStorage.removeItem("caremateTestPending");
      status($("#authStatus"), authErrorMessage(error), true);
    } finally { loading(false); }
  };
  $("#checkVerification").onclick = async () => { try { loading(true, "確認状態を取得中…"); const user = await refreshVerification(); if (!user?.emailVerified) { status($("#verifyStatus"), "まだ確認が完了していません。メール内のリンクを開いてください。", true); return; } await routeAuthenticatedUser(user); } catch (error) { status($("#verifyStatus"), authErrorMessage(error), true); } finally { loading(false); } };
  $("#resendVerification").onclick = async () => { try { await resendVerification(); status($("#verifyStatus"), "確認メールを再送しました。"); } catch (error) { status($("#verifyStatus"), authErrorMessage(error), true); } };
  $("#verifyLogout").onclick = $("#activationLogout").onclick = async () => { sessionStorage.removeItem("caremateTestPending"); await logout(); location.reload(); };
  $("#activationForm").onsubmit = async (event) => { event.preventDefault(); try { loading(true, "利用登録を完了中…"); const found = await completeStudentRegistration($("#activationStudentNumber").value); sessionStorage.removeItem("caremateTestPending"); await enterApp(found); promptRegistrationNotificationPermission(); } catch (error) { status($("#activationStatus"), authErrorMessage(error), true); } finally { loading(false); } };
  $("#adminPasswordForm").onsubmit = async (event) => {
    event.preventDefault();
    const nextPassword = $("#adminNewPassword").value;
    if (nextPassword !== $("#adminNewPasswordConfirm").value) { status($("#adminPasswordStatus"), "新しいパスワードが一致しません。", true); return; }
    const pending = JSON.parse(sessionStorage.getItem("caremateTestPending") || "{}");
    try {
      loading(true, "管理者登録を完了中…");
      const found = await finishAdminRegistration({ studentNumber: pending.studentNumber, registrationCode: pending.registrationCode, nextPassword });
      sessionStorage.removeItem("caremateTestPending");
      await enterApp(found);
      promptRegistrationNotificationPermission();
    } catch (error) { status($("#adminPasswordStatus"), authErrorMessage(error), true); } finally { loading(false); }
  };
  $("#adminRegistrationCancel").onclick = async () => { sessionStorage.removeItem("caremateTestPending"); await discardIncompleteAdminAccount(); location.reload(); };
  $("#bottomNav").querySelectorAll("[data-page]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.page)));
  $("#themeToggle").onclick = () => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark");
  $("#closeDialog").onclick = closeDialog;
}

async function start() {
  bindEvents();

  setTheme(localStorage.getItem("caremateTestTheme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  const sessionEndMessage = sessionStorage.getItem(SESSION_END_MESSAGE_KEY) || "";
  sessionStorage.removeItem(SESSION_END_MESSAGE_KEY);
  loading(true, "利用状態を確認中…");
  try {
    const user = await authReady();
    if (user) await routeAuthenticatedUser(user);
    else {
      showOnly("#authScreen");
      prepareLoginConnection();
      if (sessionEndMessage) status($("#authStatus"), sessionEndMessage, true);
    }
  } catch (error) { await logout().catch(() => {}); showOnly("#authScreen"); status($("#authStatus"), authErrorMessage(error), true); }
  finally { loading(false); }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
}

start();
