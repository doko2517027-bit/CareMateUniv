import { renderAdminAnalytics } from "./admin-analytics.js?v=2";
import { enableCatalogReorder } from "./catalog-order.js";
import { startReview } from "./exam.js?v=22";
import { auth } from "./firebase.js?v=8";
import {
  applyQuestionReportCorrection,
  cancelInvite,
  createAdminInvite,
  deleteStudyUser,
  getUnit,
  getUnitDraft,
  listProgress,
  listCategories,
  listQuestionReports,
  listSubjects,
  listUnits,
  listUnitsWithDrafts,
  listUsersAndInvites,
  normalizeUnitData,
  removeCategory,
  removeSubject,
  removeUnit,
  resetStudyUserPassword,
  saveCategory,
  saveSubject,
  saveUnit,
  saveUnitDraft,
  publishUnitDraft,
  setUnitPublication,
  saveCatalogOrder,
  updateUserAccess,
  updateStudyUserName,
  callProtectedApi,
  updateQuestionReportStatus,
  requestUnitPublication,
  listPublicationRequests,
  listPublicationHistory,
  listOwnPublicationRequests,
  reviewPublication,
} from "./store.js?v=35";
import { renderAnnouncementManager } from "./notices.js?v=4";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const dateText = (value) => value?.toDate ? value.toDate().toLocaleString("ja-JP") : "—";
const clampPercent = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
const progressBar = (value, label, className = "mini-progress") => {
  const safe = clampPercent(value);
  return `<progress class="progress-meter ${className}" max="100" value="${safe}" aria-label="${escapeHtml(label)} ${safe}%">${safe}%</progress>`;
};
const progressRing = (value, label) => {
  const safe = clampPercent(value);
  return `<span class="progress-ring analytics-progress-ring" role="img" aria-label="${escapeHtml(label)} ${safe}%"><svg viewBox="0 0 42 42" aria-hidden="true"><circle class="progress-ring-track" cx="21" cy="21" r="17" pathLength="100"></circle><circle class="progress-ring-value" cx="21" cy="21" r="17" pathLength="100" stroke-dasharray="${safe} ${100 - safe}"></circle></svg><span><b>${safe}</b><small>%</small></span></span>`;
};

export function renderAdmin(root, context, publicationId = "") {
  if (context.profile.role === "author") return renderAuthorTests(root, context);
  if (publicationId) return renderPublicationQueue(root, context, publicationId);
  renderAdminMenu(root, context);
}

async function renderAuthorTests(root, context) {
  root.innerHTML = `${adminHeader("テスト管理", "区分から科目・単元を選んで問題を作成します。")}<section class="panel"><h2>区分</h2><div id="authorCatalog" class="catalog-navigation"></div></section><section class="panel inline-actions"><button id="authorPending" class="secondary-button" type="button">自分の申請中一覧</button><button id="authorReports" class="secondary-button" type="button">問題の修正依頼を見る</button></section>`;
  bindAdminBack(root, () => renderAdminMenu(root, context));
  root.querySelector(".back-button")?.remove();
  root.querySelector("#authorPending").onclick = () => {
    root.innerHTML = adminHeader("自分の申請中一覧", "申請状況と送信した内容を確認できます。");
    bindAdminBack(root, () => renderAuthorTests(root, context));
    addOwnPublicationHistory(root, true);
  };
  root.querySelector("#authorReports").onclick = () => renderAuthorReports(root, context);
  const [categories, subjectCatalog] = await Promise.all([listCategories(), callProtectedApi("listStudyAuthorSubjects", {})]);
  const subjects = subjectCatalog.subjects;
  const unclassified = subjects.some(subject => !categories.some(category => category.id === subject.categoryId));
  if (unclassified) categories.push({ id: "__other__", name: "その他" });
  const catalog = root.querySelector("#authorCatalog");
  const available = categories.filter(category => subjects.some(subject => category.id === "__other__"
    ? !categories.some(item => item.id === subject.categoryId) : subject.categoryId === category.id));
  catalog.innerHTML = available.map((category, index) => `<button class="catalog-navigation-card" data-author-category="${index}" type="button"><strong>${escapeHtml(category.name)}</strong><i>›</i></button>`).join("") || '<p class="empty">登録された科目はありません。</p>';
  addListSearch(catalog, "区分");
  catalog.querySelectorAll("[data-author-category]").forEach(button => {
    button.onclick = () => renderAuthorSubjects(root, context, available[Number(button.dataset.authorCategory)], subjects.map(subject => ({ ...subject, categoryId: categories.some(item => item.id === subject.categoryId) ? subject.categoryId : "" })));
  });
}

function renderAuthorSubjects(root, context, category, subjects) {
  const selected = subjects.filter(subject => category.id === "__other__" ? !subject.categoryId : subject.categoryId === category.id);
  root.innerHTML = `${adminHeader(category.name, "科目を選択してください。")}<section class="panel"><div id="authorSubjects" class="catalog-navigation"></div></section>`;
  bindAdminBack(root, () => renderAuthorTests(root, context));
  const list = root.querySelector("#authorSubjects");
  list.innerHTML = selected.map((subject, index) => `<button class="catalog-navigation-card" data-subject-index="${index}" type="button"><strong>${escapeHtml(subject.name)}</strong><i>›</i></button>`).join("");
  addListSearch(list, "科目");
  list.querySelectorAll("[data-subject-index]").forEach(button => {
    button.onclick = () => renderAuthorUnits(root, context, category, selected[Number(button.dataset.subjectIndex)], subjects)
      .catch(error => context.toast(error.message, true));
  });
}

async function renderAuthorUnits(root, context, category, subject, subjects) {
  const units = await listUnits(subject.id, { publishedOnly: true, forceServer: true, skipSubjectRead: true });
  root.innerHTML = `${adminHeader(subject.name, "単元を選ぶと、問題の追加・修正を申請できます。")}<section class="panel form-stack"><button id="authorNewUnit" class="primary-button" type="button">新しい単元・問題を作成して申請</button><div id="authorUnits" class="catalog-navigation"></div></section>`;
  const back = () => renderAuthorSubjects(root, context, category, subjects);
  bindAdminBack(root, back);
  const edit = async unit => {
    try {
      const fresh = unit ? await getUnit(subject.id, unit.id) : { name: "", quiz: [], fill_blank: [], published: false };
      if (unit && !fresh?.published) throw new Error("この単元は現在利用できません。");
      const result = await context.unitEditor(fresh, root);
      if (!result) return renderAuthorUnits(root, context, category, subject, subjects);
      delete result._action;
      await requestUnitPublication(subject.id, unit?.id || "", result);
      context.toast("公開申請を送信しました。");
      await renderAuthorUnits(root, context, category, subject, subjects);
    } catch (error) { context.toast(error.message || "申請できませんでした。", true); }
  };
  root.querySelector("#authorNewUnit").onclick = () => edit(null);
  const list = root.querySelector("#authorUnits");
  list.innerHTML = units.map((unit, index) => `<button class="catalog-navigation-card" data-unit-index="${index}" type="button"><span><strong>${escapeHtml(unit.name)}</strong><small>問題を追加・修正して申請</small></span><i>›</i></button>`).join("") || '<p class="empty">新しい単元から問題を作成できます。</p>';
  addListSearch(list, "単元・試験範囲", units.map(unit => unit.range));
  list.querySelectorAll("[data-unit-index]").forEach(button => {
    button.onclick = () => edit(units[Number(button.dataset.unitIndex)]);
  });
}

async function renderAuthorReports(root, context) {
  root.innerHTML = `${adminHeader("問題の修正依頼", "公開中の問題に届いた修正依頼を確認できます。")}<section class="panel admin-list" aria-live="polite">読み込み中…</section>`;
  bindAdminBack(root, () => renderAuthorTests(root, context));
  const list = root.querySelector(".admin-list");
  try {
    const { reports } = await callProtectedApi("listStudyAuthorReports", {});
    list.innerHTML = reports.map(row => `<article class="card"><span class="chip">${row.status === "resolved" ? "修正済み" : "未対応"}</span><h3>${escapeHtml(row.subject)} / ${escapeHtml(row.unit)}</h3><p>${escapeHtml(row.question)}</p><p>${escapeHtml(row.reason)}</p></article>`).join("")
      || '<p class="empty">表示できる修正依頼はありません。</p>';
  } catch (error) { list.textContent = error.message || "修正依頼を読み込めませんでした。"; }
}

function addOwnPublicationHistory(root, pendingOnly = false) {
  const panel = document.createElement("section");
  panel.className = "panel form-stack";
  panel.innerHTML = '<h2>自分の公開申請</h2><button class="secondary-button" type="button">最新の状況を確認</button><div class="admin-list" aria-live="polite"></div>';
  root.append(panel);
  const refresh = panel.querySelector("button");
  const list = panel.querySelector(".admin-list");
  const labels = { pending: "審査待ち", approved: "公開済み", rejected: "差し戻し" };
  refresh.onclick = async () => {
    refresh.disabled = true;
    try {
      const allRequests = await listOwnPublicationRequests();
      const requests = pendingOnly ? allRequests.filter(request => request.status === "pending") : allRequests;
      list.innerHTML = requests.map(request =>
        `<article class="admin-row"><div style="overflow-wrap:anywhere"><strong>${escapeHtml(request.payload?.name || "単元")}</strong><p>${escapeHtml(dateText(request.createdAt))}</p></div><span class="chip${request.status === "rejected" ? " danger" : ""}">${labels[request.status] || "確認中"}</span></article>${publicationDetails(request)}`
      ).join("") || '<p class="empty">公開申請はありません。</p>';
    } catch {
      list.textContent = "申請状況を読み込めませんでした。もう一度お試しください。";
    } finally { refresh.disabled = false; }
  };
  refresh.click();
}

function publicationDetails(record) {
  const next = record.after || record.payload;
  const previous = record.before;
  const knownAddition = (Object.hasOwn(record, "before") && previous === null)
    || (record.payload && record.unitId === "");
  if (!next || (!previous && !knownAddition)) {
    return '<p class="hint">当時の変更前後を確認できる記録がないため、差分を表示できません。</p>';
  }
  const line = (label, value) => `<p style="white-space:pre-wrap;overflow-wrap:anywhere"><strong>${label}</strong><br>${escapeHtml(value === "" || value == null ? "—" : value)}</p>`;
  const text = value => Array.isArray(value) ? value.join("\n") : value;
  const fields = [["name", "単元名"], ["range", "試験範囲"], ["order", "表示順"], ["summary", "要約"], ["important_points", "重要ポイント"]];
  const blocks = [];
  const add = (label, before, after) => {
    if (previous && before === after) return;
    if (!previous && (after === "" || after == null)) return;
    blocks.push(`<article class="card"><h4>${label}</h4>${previous ? line("変更前", before) : ""}${line(previous ? "変更後" : "内容", after)}</article>`);
  };
  const displayed = next;
  if (displayed) {
    fields.forEach(([key, label]) => add(label, text(previous?.[key]), text(displayed[key])));
    for (const [key, label] of [["fill_blank", "穴埋め"], ["quiz", "選択問題"]]) {
      const before = Array.isArray(previous?.[key]) ? previous[key] : [];
      const after = Array.isArray(displayed[key]) ? displayed[key] : [];
      const indices = new Map(before.flatMap((item, i) => item?.id ? [[item.id, i]] : []));
      const used = new Set();
      function compare(oldQuestion, newQuestion, title) {
        const first = blocks.length;
        for (const [field, name] of [["question", "問題文"], ["explanation", "解説"], ["source", "出典"], ["imageUrl", "画像"], ["imageDescription", "画像の説明"]]) {
          add(name, oldQuestion?.[field] || "", newQuestion?.[field] || "");
        }
        const oldChoices = oldQuestion?.choices || [];
        const newChoices = newQuestion?.choices || [];
        for (let i = 0; i < Math.max(oldChoices.length, newChoices.length); i++) {
          add(`選択肢 ${i + 1}`, oldChoices[i] || "", newChoices[i] || "");
        }
        const answers = item => {
          if (!item) return "";
          if (key === "quiz") return (item.answers || [item.answer]).filter(Number.isInteger).sort((a, b) => a - b).map(index => `選択肢 ${index + 1}`).join(" / ");
          return text(item.answers || item.answer) || "";
        };
        add("正解", answers(oldQuestion), answers(newQuestion));
        if (blocks.length > first) {
          const items = blocks.splice(first).join("");
          blocks.push(`<section class="panel form-stack"><h3>${title}</h3>${items}</section>`);
        }
      }
      after.forEach((item, i) => {
        const match = (item?.id ? indices.get(item.id) : undefined)
          ?? (before[i] && (!item?.id || !before[i].id) && !used.has(i) ? i : undefined);
        if (match !== undefined) used.add(match);
        compare(before[match], item, `${label} ${i + 1}${previous && match === undefined ? "（追加）" : ""}`);
      });
      before.forEach((item, i) => {
        if (!used.has(i)) compare(item, null, `${label} ${i + 1}（削除）`);
      });
    }
  }
  return `<details><summary>${previous ? "変更前 → 変更後" : "追加内容を見る"}</summary><div class="form-stack">${blocks.join("") || '<p class="hint">表示対象の変更はありません。</p>'}</div></details>`;
}

async function renderPublicationQueue(root, context, publicationId = "") {
  root.innerHTML = adminHeader("公開申請", "内容を確認して公開を承認します。");
  bindAdminBack(root, () => renderAdminMenu(root, context));
  const rows = await listPublicationRequests();
  addOwnPublicationHistory(root);
  const history = document.createElement("details");
  history.className = "panel";
  history.innerHTML = '<summary>公開・差し戻し履歴</summary><div class="admin-list" aria-live="polite"></div>';
  root.append(history);
  history.addEventListener("toggle", async () => {
    if (!history.open || history.dataset.loaded) return;
    history.dataset.loaded = "true";
    const list = history.querySelector(".admin-list");
    list.textContent = "履歴を読み込み中…";
    try {
      const [{ subjects, rows }, directory] = await Promise.all([listPublicationHistory(), listUsersAndInvites()]);
      const subjectNames = new Map(subjects.map(subject => [subject.id, subject.name]));
      const userNames = new Map(directory.users.map(user => [user.id, user.name]));
      const roles = { owner: "主管理者", staff: "教職員", admin: "管理者" };
      const labels = { approved: "承認して公開", rejected: "差し戻し", direct: "直接公開", legacy: "公開（過去の記録）" };
      list.innerHTML = rows.map(row => {
        const actor = row.actorName || userNames.get(row.actorUid) || "記録なし";
        const role = roles[row.actorRole] || "当時の権限は記録なし";
        const applicant = row.authorUid ? `<p>申請者：${escapeHtml(userNames.get(row.authorUid) || "記録なし")}</p>` : "";
        return `<article class="card"><span class="chip${row.status === "rejected" ? " danger" : ""}">${labels[row.status]}</span><h3 style="overflow-wrap:anywhere">${escapeHtml(row.name || "単元")}</h3><p>${escapeHtml(subjectNames.get(row.subjectId) || "科目名の記録なし")}</p><p>担当：${escapeHtml(actor)}（${escapeHtml(role)}）</p>${applicant}<p>${row.recordedAt ? escapeHtml(dateText(row.recordedAt)) : "処理日時の記録なし"}</p>${publicationDetails(row)}</article>`;
      }).join("") || '<p class="empty">履歴はありません。</p>';
    } catch {
      delete history.dataset.loaded;
      list.textContent = "履歴を読み込めませんでした。閉じてから開き直してください。";
    }
  });
  if (!rows.length) root.insertAdjacentHTML("beforeend", '<p class="empty">未審査の申請はありません。</p>');
  if (publicationId && !rows.some(request => request.id === publicationId)) {
    root.insertAdjacentHTML("beforeend", '<p class="panel">通知の申請はすでに処理されたか、一覧にありません。</p>');
  }
  for (const request of rows) {
    const panel = document.createElement("section");
    panel.className = "panel form-stack";
    panel.innerHTML = `<h2 style="overflow-wrap:anywhere">${escapeHtml(request.payload.name)}</h2>${publicationDetails(request)}`;
    if (request.authorUid === auth.currentUser.uid && context.profile.studentNumber !== "2510044") panel.insertAdjacentHTML("beforeend", "<p>別の管理者の審査を待っています。</p>");
    else for (const [label, approved] of [["承認して公開", true], ["差し戻す", false]]) {
      const button = document.createElement("button");
      button.className = approved ? "primary-button" : "secondary-button";
      button.textContent = label;
      button.onclick = async () => {
        if (approved && !await context.confirm(
          "公開前に、問題文・解説・画像に無断コピーや無断転載がないこと、出典と利用許可を確認したことをお確かめください。内容を確認したうえで公開しますか？",
          "公開",
        )) return;
        button.disabled = true;
        try { await reviewPublication(request, approved); await renderPublicationQueue(root, context); }
        catch (error) { context.toast(error.message, true); button.disabled = false; }
      };
      panel.append(button);
    }
    root.append(panel);
    if (request.id === publicationId) {
      const details = panel.querySelector("details");
      if (details) details.open = true;
      panel.tabIndex = -1;
      panel.focus();
      panel.scrollIntoView({ block: "start" });
    }
  }
}

function adminHeader(title, description, onBack) {
  return `<div class="study-header"><button class="back-button" data-admin-back type="button" aria-label="管理メニューへ戻る">‹</button><div><span class="brand-mini">ADMIN</span><h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p></div></div>`;
}

function bindAdminBack(root, callback) {
  root.querySelector("[data-admin-back]")?.addEventListener("click", callback);
}

function renderAdminMenu(root, context) {
  const primary = context.profile?.studentNumber === "2510044";
  const notificationAvailable = "Notification" in window;
  const notificationGranted = notificationAvailable && Notification.permission === "granted";
  root.innerHTML = `<section class="hero admin-hero"><div><span class="chip">${primary ? "主管理者" : "管理者"}</span><h2>管理メニュー</h2><p>行う作業を選んで専用画面へ移動します。</p></div><span class="hero-badge">${primary ? "OWNER" : "ADMIN"}</span></section>${notificationGranted ? "" : `<section class="admin-notification-banner"><div><strong>修正依頼の通知</strong><p>${notificationAvailable ? "通知を許可すると、新しい修正依頼をすぐ確認できます。" : "このブラウザは通知に対応していません。"}</p></div>${notificationAvailable ? `<button id="enableAdminNotifications" class="primary-button" type="button">通知を有効にする</button>` : ""}</section>`}<section class="admin-menu-grid"><button data-admin-page="tests" type="button"><span>📚</span><div><strong>テスト管理</strong><small>区分・科目・単元・問題</small></div><i>›</i></button><button data-admin-page="analytics" type="button"><span>📊</span><div><strong>全体の学習分析</strong><small>正答率・苦手問題・解答数</small></div><i>›</i></button><button data-admin-page="users" type="button"><span>👥</span><div><strong>ユーザー管理</strong><small>管理者と学生を分けて管理</small></div><i>›</i></button><button data-admin-page="notices" type="button"><span>📣</span><div><strong>お知らせ管理</strong><small>即時通知・写真・PDF・書式</small></div><i>›</i></button><button class="report-menu-button" data-admin-page="reports" type="button"><span>✎</span><div><strong>修正依頼</strong><small>問題・答え・解説の報告</small></div><em data-report-menu-badge class="notification-count-badge" ${context.reportCount ? "" : "hidden"}>${context.reportCount || 0}</em><i>›</i></button></section>`;
  root.querySelector('[data-admin-page="tests"]').onclick = () => renderTestManager(root, context);
  const review = document.createElement("button");
  review.type = "button";
  review.innerHTML = "<span>✓</span><div><strong>公開申請</strong><small>審査・公開</small></div><i>›</i>";
  review.onclick = () => renderPublicationQueue(root, context).catch(error => context.toast(error.message, true));
  root.querySelector(".admin-menu-grid").append(review);
  root.querySelector('[data-admin-page="analytics"]').onclick = () => renderAnalytics(root, context, { back: () => renderAdminMenu(root, context) });
  root.querySelector('[data-admin-page="users"]').onclick = () => renderUserManager(root, context);
  root.querySelector('[data-admin-page="notices"]').onclick = () => renderAnnouncementManager(root, context, () => renderAdminMenu(root, context));
  root.querySelector('[data-admin-page="reports"]').onclick = () => renderReports(root, context);
  root.querySelector("#enableAdminNotifications")?.addEventListener("click", async () => { await context.enableAdminNotifications(); renderAdminMenu(root, context); });
}

async function renderUserManager(root, context) {
  const isPrimaryAdmin = context.profile?.studentNumber === "2510044";
  root.innerHTML = `${adminHeader("ユーザー管理", "管理者と学生を分けて表示", () => renderAdminMenu(root, context))}<section class="panel"><div class="panel-header"><div><h2>新しいユーザーを登録</h2><p>学籍番号と氏名を入力し、登録する役割を選択してください。</p></div></div><form id="inviteForm" class="form-stack"><div class="split"><label>学籍番号<input name="studentNumber" inputmode="numeric" pattern="[0-9]{7}" maxlength="7" required></label><label>氏名<input name="name" maxlength="80" required></label></div><button class="primary-button" type="submit">管理者登録コードを発行</button></form></section><section class="panel user-group-panel"><div class="panel-header"><div><h2>管理者一覧</h2><p>主管理者2510044の権限は固定されています。</p></div><span id="adminCount" class="chip">—</span></div><div id="adminUserList" class="admin-list"><p class="empty">読み込み中…</p></div></section><section class="panel user-group-panel"><div class="panel-header"><div><h2>学生一覧</h2><p>${isPrimaryAdmin ? "主管理者は学生の登録削除もできます。" : "利用停止・再開と仮パスワード設定ができます。"}</p></div><span id="studentCount" class="chip">—</span></div><div id="studentUserList" class="admin-list"><p class="empty">読み込み中…</p></div></section><section class="panel"><div class="panel-header"><div><h2>未使用の管理者登録コード</h2><p>コードは対象者へ安全な方法で渡してください。</p></div></div><div id="inviteList" class="admin-list"></div></section>`;
  bindAdminBack(root, () => renderAdminMenu(root, context));
  const registration = root.querySelector("#inviteForm");
  registration.insertAdjacentHTML("afterbegin", '<label>登録する役割<select name="role"><option value="student">学生</option><option value="author">問題作成者</option><option value="admin">管理者</option><option value="staff">教職員</option></select></label>');
  const roleField = registration.elements.role;
  const submitRegistration = registration.querySelector('[type="submit"]');
  const checkRegistration = document.createElement("button");
  checkRegistration.type = "button";
  checkRegistration.className = "secondary-button";
  checkRegistration.textContent = "メール認証を確認して登録を完了";
  registration.append(checkRegistration);
  const roleNames = { admin: "管理者", staff: "教職員", student: "学生", author: "問題作成者" };
  const usesEmail = () => ["student", "author"].includes(roleField.value);
  const updateRegistrationLabel = () => {
    submitRegistration.textContent = usesEmail() ? "認証メールを送信" : `${roleNames[roleField.value]}登録コードを発行`;
    checkRegistration.hidden = !usesEmail();
  };
  roleField.onchange = updateRegistrationLabel;
  updateRegistrationLabel();
  checkRegistration.onclick = async () => {
    const studentNumber = registration.elements.studentNumber.value.trim();
    if (!/^\d{7}$/.test(studentNumber)) { context.toast("学籍番号を7桁で入力してください。", true); return; }
    checkRegistration.disabled = true;
    try {
      const result = await callProtectedApi("manageStudyEmailRegistration", { action: "status", studentNumber });
      if (!result.verified) { context.toast("大学メールの認証を確認できていません。", true); return; }
      const data = await context.form("初期パスワードを設定", [
        { name: "password", label: "新規パスワード", type: "password", required: true },
        { name: "passwordConfirm", label: "再度パスワードを入力", type: "password", required: true },
      ], "登録を完了");
      if (!data) return;
      await callProtectedApi("manageStudyEmailRegistration", { action: "finish", studentNumber, ...data });
      context.toast("ユーザー登録が完了しました。");
      await renderUserManager(root, context);
    } catch (error) { context.toast(error.message, true); }
    finally { checkRegistration.disabled = false; }
  };
  root.querySelector("#inviteForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      if (usesEmail()) {
        context.loading(true, "認証メールを送信中…");
        await callProtectedApi("manageStudyEmailRegistration", { action: "send", ...Object.fromEntries(form) });
        context.toast("認証メールを送信しました。本人の確認後に登録を完了してください。");
        return;
      }
      context.loading(true, "登録コードを発行中…");
      const code = await createAdminInvite(Object.fromEntries(form));
      await context.show(`<h2>管理者登録コード</h2><p>対象者：${escapeHtml(form.get("studentNumber"))}</p><div class="code-box">${escapeHtml(code)}</div><p class="hint">1回だけ使用できます。新規登録画面ではメールアドレスを空欄にし、このコードをパスワード欄と再入力欄へ入力します。</p>`);
      formElement.reset();
      await renderUserManager(root, context);
    } catch (error) { context.toast(error.message, true); } finally { context.loading(false); }
  });
  const data = await listUsersAndInvites();
  const userRow = (user) => {
    const isPrimary = user.studentNumber === "2510044";
    const identity = user.role === "admin" ? (isPrimary ? "主管理者" : "管理者") : user.role === "author" ? "問題作成者" : user.role === "staff" ? "教職員" : "学生";
    const canReset = isPrimary ? isPrimaryAdmin : !["admin", "staff"].includes(user.role) || isPrimaryAdmin || user.id === auth.currentUser?.uid;
    return `<article class="admin-row user-account-row"><div><strong>${escapeHtml(user.name || "名前未設定")}（${escapeHtml(user.studentNumber)}）</strong><p>${identity} / ${user.active === false ? "利用停止" : "利用中"}</p></div><div class="inline-actions">${canReset ? `<button class="secondary-button" data-reset-user="${escapeHtml(user.id)}" type="button">仮パスワード設定</button>` : ""}${isPrimary ? `<span class="chip">権限固定</span>` : `<button class="${user.active === false ? "primary-button" : "secondary-button"}" data-active="${escapeHtml(user.id)}" type="button">${user.active === false ? "利用再開" : "利用停止"}</button>${isPrimaryAdmin ? `<button class="danger-button" data-delete-user="${escapeHtml(user.id)}" type="button">登録削除</button>` : ""}`}</div></article>`;
  };
  const administrators = data.users.filter((user) => user.role === "admin");
  const staff = data.users.filter((user) => user.role === "staff");
  const authors = data.users.filter(user => user.role === "author");
  const students = data.users.filter(user => user.role === "student");
  root.querySelector("#studentUserList").closest(".user-group-panel").insertAdjacentHTML("beforebegin",
    '<section class="panel user-group-panel"><div class="panel-header"><h2>教職員一覧</h2><span id="staffCount" class="chip"></span></div><div id="staffUserList" class="admin-list"></div></section>');
  root.querySelector("#staffCount").textContent = `${staff.length}人`;
  root.querySelector("#staffUserList").innerHTML = staff.length ? staff.map(userRow).join("") : '<div class="empty">教職員はいません。</div>';
  root.querySelector("#studentUserList").closest(".user-group-panel").insertAdjacentHTML("beforebegin",
    '<section class="panel user-group-panel"><div class="panel-header"><h2>問題作成者一覧</h2><span id="authorCount" class="chip"></span></div><div id="authorUserList" class="admin-list"></div></section>');
  root.querySelector("#authorCount").textContent = `${authors.length}人`;
  root.querySelector("#authorUserList").innerHTML = authors.length ? authors.map(userRow).join("") : '<div class="empty">問題作成者はいません。</div>';
  root.querySelector("#adminCount").textContent = `${administrators.length}人`;
  root.querySelector("#studentCount").textContent = `${students.length}人`;
  root.querySelector("#adminUserList").innerHTML = administrators.length ? administrators.map(userRow).join("") : `<div class="empty">管理者はいません。</div>`;
  root.querySelector("#studentUserList").innerHTML = students.length ? students.map(userRow).join("") : `<div class="empty">学生はいません。</div>`;
  const inviteList = root.querySelector("#inviteList");
  const displayedUsers = [...administrators, ...staff, ...authors, ...students];
  for (const [index, row] of [...root.querySelectorAll(".user-group-panel .user-account-row")].entries()) {
    const user = displayedUsers[index];
    if (user.studentNumber === "2510044" && user.id !== auth.currentUser.uid) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary-button";
    button.textContent = "名前を変更";
    button.onclick = async () => {
      const result = await context.form("名前を変更", [
        { name: "name", label: "名前", value: user.name || "", required: true },
      ]);
      if (!result) return;
      try {
        await updateStudyUserName(user.id, result.name);
        if (user.id === auth.currentUser.uid) context.profile.name = result.name.trim();
        context.toast("名前を変更しました。");
        await renderUserManager(root, context);
      } catch (error) { context.toast(error.message, true); }
    };
    row.querySelector(".inline-actions").append(button);
  }
  for (const user of data.users.filter(item => item.studentNumber !== "2510044")) {
    const row = [...root.querySelectorAll("[data-active]")].find(button => button.dataset.active === user.id)?.parentElement;
    if (!row) continue;
    const roles = document.createElement("select");
    roles.className = "field";
    roles.setAttribute("aria-label", `${user.name}の権限`);
    for (const [value, label] of [["student", "学生"], ["author", "問題作成者"], ["admin", "管理者"], ["staff", "教職員"]]) {
      roles.add(new Option(label, value));
    }
    roles.value = user.role;
    roles.onchange = async () => {
      if (!await context.confirm(`${user.name}の権限を${roles.selectedOptions[0].text}に変更しますか？`)) { roles.value = user.role; return; }
      try {
        await updateUserAccess(user.id, {
          role: roles.value,
          invitedStudent: roles.value === "student" && Boolean(user.inviteCode),
        });
        await renderUserManager(root, context);
      }
      catch (error) { roles.value = user.role; context.toast(error.message, true); }
    };
    row.append(roles);
  }
  inviteList.innerHTML = data.invites.length ? data.invites.map((invite) => `<article class="admin-row"><div><strong>${escapeHtml(invite.name)}（${escapeHtml(invite.studentNumber)}）</strong><p>${({ admin: "管理者", staff: "教職員", author: "問題作成者" })[invite.role] || "学生"}</p><div class="code-inline">${escapeHtml(invite.code)}</div></div><button class="danger-button" data-cancel="${escapeHtml(invite.code)}" type="button">無効化</button></article>`).join("") : `<div class="empty">未使用コードはありません。</div>`;
  root.querySelectorAll("[data-active]").forEach((button) => button.addEventListener("click", async () => {
    const user = data.users.find((item) => item.id === button.dataset.active);
    if (!await context.confirm(`${user.name}を${user.active === false ? "利用再開" : "利用停止"}しますか？`)) return;
    await updateUserAccess(user.id, { active: user.active === false });
    renderUserManager(root, context);
  }));
  root.querySelectorAll("[data-delete-user]").forEach((button) => button.addEventListener("click", async () => {
    const user = data.users.find((item) => item.id === button.dataset.deleteUser);
    if (!await context.confirm(`${user.name}（${user.studentNumber}）の登録と学習履歴を削除しますか？この操作は元に戻せません。`)) return;
    try {
      context.loading(true, "登録情報を削除中…");
      await deleteStudyUser(user.id, user.studentNumber);
      context.toast("登録情報を削除しました。");
      await renderUserManager(root, context);
    } catch (error) { context.toast(error.message, true); } finally { context.loading(false); }
  }));
  root.querySelectorAll("[data-reset-user]").forEach((button) => button.addEventListener("click", async () => {
    const user = data.users.find((item) => item.id === button.dataset.resetUser);
    const result = await context.form(`${user.studentNumber} の仮パスワード`, [{ name: "nextPassword", label: "仮パスワード（8文字以上）", type: "password", required: true }, { name: "confirmPassword", label: "仮パスワード再入力", type: "password", required: true }]);
    if (!result) return;
    if (result.nextPassword !== result.confirmPassword || result.nextPassword.length < 8) { context.toast("8文字以上の同じパスワードを入力してください。", true); return; }
    try {
      context.loading(true, "パスワードを変更中…");
      await resetStudyUserPassword(user.id, result.nextPassword);
      await context.show(`<h2>仮パスワードを設定しました</h2><p>${escapeHtml(user.studentNumber)}へ安全な方法で伝えてください。</p><p class="hint">ログイン後、設定画面からすぐに本人用パスワードへ変更するよう伝えてください。</p>`);
    } catch (error) { context.toast(error.message, true); } finally { context.loading(false); }
  }));
  inviteList.querySelectorAll("[data-cancel]").forEach((button) => button.addEventListener("click", async () => {
    if (!await context.confirm("この登録コードを無効化しますか？")) return;
    await cancelInvite(button.dataset.cancel);
    renderUserManager(root, context);
  }));
}

export async function renderPersonalAnalytics(root, context) {
  return renderAnalytics(root, context, { uid: auth.currentUser?.uid || "" });
}

async function renderAnalytics(root, context, options = {}) {
  const personal = Boolean(options.uid);
  root.innerHTML = `${options.back ? adminHeader("全体の学習分析", "学生全体の正答率と苦手傾向", options.back) : ""}<section class="panel"><div class="panel-header"><div><h2>${personal ? "自分の学習分析" : "学生全体の学習分析"}</h2><p>問題ごとの正答率、解答回数、苦手傾向を確認できます。</p></div><span class="chip">集計中</span></div><div class="empty">学習結果を読み込んでいます…</div></section>`;
  if (options.back) bindAdminBack(root, options.back);
  try {
    const [subjects, directory] = await Promise.all([listSubjects({ publishedOnly: personal }), personal ? Promise.resolve(null) : listUsersAndInvites()]);
    const progress = personal
      ? await listProgress(options.uid)
      : (await Promise.all(directory.users.map((user) => listProgress(user.id)))).flat();
    const unitsBySubject = new Map();
    await Promise.all(subjects.map(async (subject) => {
      unitsBySubject.set(subject.id, await listUnits(subject.id, { publishedOnly: personal }));
    }));
    const subjectMap = new Map(subjects.map((item) => [item.id, item]));
    const unitMap = new Map();
    unitsBySubject.forEach((units, subjectId) => units.forEach((unit) => unitMap.set(`${subjectId}/${unit.id}`, unit)));

    const users = new Set();
    const questions = new Map();
    let totalAttempts = 0;
    let totalCorrect = 0;
    let legacySessions = 0;
    progress.forEach((entry) => {
      if (entry.uid) users.add(entry.uid);
      const stats = entry.questionStats && typeof entry.questionStats === "object" ? entry.questionStats : {};
      if (!Object.keys(stats).length && Number(entry.answered || 0) > 0) legacySessions += 1;
      Object.entries(stats).forEach(([questionKey, value]) => {
        const attempts = Math.max(0, Number(value?.attempts || 0));
        const correct = Math.min(attempts, Math.max(0, Number(value?.correct || 0)));
        if (!attempts) return;
        const key = `${entry.subjectId}/${entry.unitId}/${questionKey}`;
        const aggregate = questions.get(key) || { subjectId: entry.subjectId, unitId: entry.unitId, questionKey, attempts: 0, correct: 0 };
        aggregate.attempts += attempts;
        aggregate.correct += correct;
        questions.set(key, aggregate);
        totalAttempts += attempts;
        totalCorrect += correct;
      });
    });

    const rows = [...questions.values()].map((item) => {
      const unit = unitMap.get(`${item.subjectId}/${item.unitId}`) || {};
      const [type, rawIndex] = item.questionKey.split(":");
      const source = type === "quiz" ? unit.quiz : unit.fill_blank;
      const question = Array.isArray(source) ? source[Number(rawIndex)]?.question : "";
      return {
        ...item,
        subject: subjectMap.get(item.subjectId)?.name || "削除済み科目",
        unit: unit.name || "削除済み単元",
        question: question || `問題 ${Number(rawIndex) + 1}`,
        rate: item.attempts ? Math.round((item.correct / item.attempts) * 100) : 0,
      };
    }).sort((a, b) => a.rate - b.rate || b.attempts - a.attempts);
    if (!personal) {
      root.innerHTML = adminHeader("全体の学習分析", "科目・単元・問題ごとの学習結果", options.back) + '<div id="adminAnalytics"></div>';
      if (options.back) bindAdminBack(root, options.back);
      renderAdminAnalytics(root.querySelector("#adminAnalytics"), context, { rows, subjects, unitsBySubject, progress, escapeHtml, onBack: root.querySelector(".back-button") });
      return;
    }
    const overall = totalAttempts ? Math.round((totalCorrect / totalAttempts) * 100) : 0;
    const fillRows = rows.filter((item) => item.questionKey.startsWith("fill_blank:"));
    const quizRows = rows.filter((item) => item.questionKey.startsWith("quiz:"));
    const typeRate = (items) => {
      const attempts = items.reduce((sum, item) => sum + item.attempts, 0);
      const correct = items.reduce((sum, item) => sum + item.correct, 0);
      return attempts ? Math.round((correct / attempts) * 100) : 0;
    };
    const rowHtml = rows.map((item) => `<article class="analytics-row"><div class="analytics-copy"><span>${escapeHtml(item.subject)} / ${escapeHtml(item.unit)}</span><strong>${escapeHtml(item.question)}</strong><small>${item.correct} / ${item.attempts}回正解</small></div><div class="analytics-rate"><b>${item.rate}%</b>${progressBar(item.rate, `${item.question} 正答率`, "analytics-bar")}</div></article>`).join("");
    const aggregate = (items) => {
      const attempts = items.reduce((sum, item) => sum + item.attempts, 0);
      const correct = items.reduce((sum, item) => sum + item.correct, 0);
      return { attempts, correct, rate: attempts ? Math.round((correct / attempts) * 100) : 0 };
    };
    const subjectSummaries = subjects.map((subject) => {
      const relatedRows = rows.filter((item) => item.subjectId === subject.id);
      const result = aggregate(relatedRows);
      const entries = progress.filter((entry) => entry.subjectId === subject.id);
      const units = unitsBySubject.get(subject.id) || [];
      const total = units.reduce((sum, unit) => sum + Math.max((unit.fill_blank || []).length + (unit.quiz || []).length, Number(entries.find((entry) => entry.unitId === unit.id)?.total || 0)), 0);
      const answered = units.reduce((sum, unit) => {
        const entry = entries.find((item) => item.unitId === unit.id) || {};
        const unitTotal = Math.max((unit.fill_blank || []).length + (unit.quiz || []).length, Number(entry.total || 0));
        return sum + Math.min(unitTotal, Math.max(Number(entry.answered || 0), Object.keys(entry.questionStats || {}).length));
      }, 0);
      return { ...result, subject, answered, total, progressRate: total ? Math.min(100, Math.round((answered / total) * 100)) : 0 };
    });
    const unitSummaries = subjects.flatMap((subject) => (unitsBySubject.get(subject.id) || []).map((unit) => {
      const relatedRows = rows.filter((item) => item.subjectId === subject.id && item.unitId === unit.id);
      const result = aggregate(relatedRows);
      const entry = progress.find((item) => item.subjectId === subject.id && item.unitId === unit.id) || {};
      const total = Math.max((unit.fill_blank || []).length + (unit.quiz || []).length, Number(entry.total || 0));
      const answered = Math.min(total, Math.max(Number(entry.answered || 0), Object.keys(entry.questionStats || {}).length));
      return { ...result, subject, unit, answered, total, progressRate: total ? Math.min(100, Math.round((answered / total) * 100)) : 0 };
    }));
    const reviewRows = rows.filter(row => {
      const [kind, index] = row.questionKey.split(":");
      const unit = unitMap.get(`${row.subjectId}/${row.unitId}`);
      return row.rate < 60 && unit?.published === true
        && ["quiz", "fill_blank"].includes(kind) && !!unit[kind]?.[Number(index)]?.question;
    });
    const summaryHtml = `<section class="analytics-summary"><article><span>${personal ? "解答単元" : "参加学生"}</span><strong>${personal ? progress.filter((entry) => Number(entry.answered || 0) > 0 || Object.keys(entry.questionStats || {}).length).length : users.size}</strong><small>${personal ? "単元" : "人"}</small></article><article><span>${personal ? "正答率" : "全体正答率"}</span><strong>${overall}</strong><small>%</small></article><article><span>総解答数</span><strong>${totalAttempts}</strong><small>回</small></article><article><span>要復習</span><strong>${reviewRows.length}</strong><small>問</small></article></section>`;
    const overallHtml = `${summaryHtml}<section class="panel"><div class="panel-header"><div><h2>形式別の正答率</h2><p>穴埋めと選択問題の理解度を比較します。</p></div></div><div class="type-chart"><div><b>穴埋め</b>${progressBar(typeRate(fillRows), "穴埋め 正答率", "analytics-bar")}<strong>${typeRate(fillRows)}%</strong></div><div><b>選択問題</b>${progressBar(typeRate(quizRows), "選択問題 正答率", "analytics-bar")}<strong>${typeRate(quizRows)}%</strong></div></div></section><section class="panel"><div class="panel-header"><div><h2>問題ごとの正答率</h2><p>正答率の低い問題から表示しています。</p></div><span class="chip">${rows.length}問</span></div>${rowHtml || `<div class="empty"><strong>問題別データはまだありません</strong><p>問題へ解答すると自動集計されます。</p></div>`}${legacySessions ? `<p class="hint">旧形式の学習記録 ${legacySessions}件は、問題単位の内訳がないため全体集計に含めていません。</p>` : ""}</section>`;
    const subjectHtml = `<section class="panel"><div class="panel-header"><div><h2>科目ごとの分析</h2><p>解答進捗と正答率を科目単位で比較します。</p></div></div><div class="analysis-card-grid">${subjectSummaries.map((item) => `<article class="analysis-progress-card"><div class="analysis-progress-heading"><div><strong>${escapeHtml(item.subject.name)}</strong><small>${item.attempts}回解答・${item.correct}回正解</small></div>${progressRing(item.rate, `${item.subject.name} 正答率`)}</div><div class="analysis-metric"><span>解答進捗</span><b>${item.progressRate}%</b></div>${progressBar(item.progressRate, `${item.subject.name} 解答進捗`)}<p>${item.answered} / ${item.total}問を解答</p></article>`).join("") || `<div class="empty">科目がまだありません。</div>`}</div></section>`;
    const unitHtml = `<section class="panel"><div class="panel-header"><div><h2>単元ごとの分析</h2><p>単元ごとの理解度と残り問題を確認します。</p></div></div><div class="analysis-unit-list">${unitSummaries.map((item) => `<article class="analysis-unit-row"><div class="analytics-copy"><span>${escapeHtml(item.subject.name)}</span><strong>${escapeHtml(item.unit.name)}</strong><small>${item.correct} / ${item.attempts}回正解・${item.answered} / ${item.total}問解答</small></div>${progressRing(item.rate, `${item.unit.name} 正答率`)}<div class="analysis-unit-bars"><div><span>解答進捗</span><b>${item.progressRate}%</b></div>${progressBar(item.progressRate, `${item.unit.name} 解答進捗`)}<div><span>正答率</span><b>${item.rate}%</b></div>${progressBar(item.rate, `${item.unit.name} 正答率`, "mini-progress accuracy")}</div></article>`).join("") || `<div class="empty">単元がまだありません。</div>`}</div></section>`;
    const switchHtml = personal ? `<div class="analysis-view-switch" role="tablist" aria-label="分析表示"><button class="active" data-analysis-view="overall" type="button">全体</button><button data-analysis-view="subjects" type="button">科目ごと</button><button data-analysis-view="units" type="button">単元ごと</button></div>` : "";
    root.innerHTML = `${options.back ? adminHeader("全体の学習分析", "学生全体の正答率と苦手傾向", options.back) : ""}${switchHtml}<div id="analyticsView">${overallHtml}</div>`;
    if (personal) {
      if (reviewRows.length) {
        root.querySelector(".analysis-view-switch").insertAdjacentHTML("beforebegin", `<form id="reviewForm" class="panel form-stack"><h2>要復習</h2><p>正答率が60%未満の問題をシャッフルして解きます。</p><div class="split"><label>科目<select name="subject">${subjects.filter(subject => reviewRows.some(row => row.subjectId === subject.id)).map(subject => `<option value="${escapeHtml(subject.id)}">${escapeHtml(subject.name)}</option>`).join("")}</select></label><label>単元<select name="unit"></select></label></div><button class="primary-button" type="submit">要復習の問題を解く</button></form>`);
        const form = root.querySelector("#reviewForm");
        const subjectSelect = form.elements.namedItem("subject");
        const unitSelect = form.elements.namedItem("unit");
        const updateUnits = () => {
          const subjectId = subjectSelect.value;
          unitSelect.replaceChildren(new Option("科目全体", ""));
          for (const unit of unitsBySubject.get(subjectId) || []) {
            if (reviewRows.some(row => row.subjectId === subjectId && row.unitId === unit.id)) {
              unitSelect.add(new Option(unit.name, unit.id));
            }
          }
        };
        subjectSelect.onchange = updateUnits;
        updateUnits();
        form.onsubmit = async event => {
          event.preventDefault();
          const subject = subjectMap.get(subjectSelect.value);
          if (!subject) return context.toast("復習する科目を選んでください。", true);
          const units = (unitsBySubject.get(subject.id) || []).filter(unit => unitSelect.value
            ? unit.id === unitSelect.value
            : reviewRows.some(row => row.subjectId === subject.id && row.unitId === unit.id));
          const button = form.querySelector("button");
          button.disabled = true;
          context.loading(true, "要復習の問題を読み込み中…");
          try {
            await startReview(root, context, subject, units, async () => {
              await renderPersonalAnalytics(root, context);
              root.querySelector("#reviewForm")?.scrollIntoView({ block: "start" });
            }, reviewRows.filter(row => row.subjectId === subject.id));
          } catch (error) {
            context.toast(error.message || "復習を始められませんでした。", true);
          } finally {
            context.loading(false);
            button.disabled = false;
          }
        };
      }
      const views = { overall: overallHtml, subjects: subjectHtml, units: unitHtml };
      root.querySelectorAll("[data-analysis-view]").forEach((button) => button.addEventListener("click", () => {
        root.querySelectorAll("[data-analysis-view]").forEach((item) => item.classList.toggle("active", item === button));
        root.querySelector("#analyticsView").innerHTML = views[button.dataset.analysisView] || overallHtml;
      }));
    }
    if (options.back) bindAdminBack(root, options.back);
  } catch (error) {
    root.innerHTML = `${options.back ? adminHeader("全体の学習分析", "学生全体の正答率と苦手傾向", options.back) : ""}<section class="panel"><div class="empty"><strong>分析データを読み込めませんでした</strong><p>${escapeHtml(error.message)}</p><button id="retryAnalytics" class="primary-button" type="button">再読み込み</button></div></section>`;
    if (options.back) bindAdminBack(root, options.back);
    root.querySelector("#retryAnalytics")?.addEventListener("click", () => renderAnalytics(root, context, options));
  }
}

async function renderTestManager(root, context) {
  root.innerHTML = `${adminHeader("テスト管理", "最初に編集する区分を選択します", () => renderAdminMenu(root, context))}<section class="panel"><div class="panel-header"><div><h2>区分</h2><p>年度・学期など、科目をまとめる区分を設定します。</p></div></div><form id="categoryCreateForm" class="inline-create-form"><input name="name" maxlength="80" placeholder="例：2026年度 後期" required><button class="primary-button" type="submit">区分を追加</button></form><div id="categoryList" class="admin-list"><p class="empty">読み込み中…</p></div></section>`;
  bindAdminBack(root, () => renderAdminMenu(root, context));
  const categories = await listCategories({ forceServer: true });
  const categoryList = root.querySelector("#categoryList");
  categoryList.innerHTML = categories.length ? categories.map((category) => `<article class="admin-row navigation-row" data-catalog-id="${escapeHtml(category.id)}"><button class="row-main-button" data-open-category="${category.id}" type="button"><span class="row-icon">🗂️</span><span><strong>${escapeHtml(category.name)}</strong><small>科目一覧へ</small></span><i>›</i></button><div class="inline-actions"><button class="secondary-button compact-button" data-edit-category="${category.id}" type="button">編集</button><button class="danger-button compact-button" data-delete-category="${category.id}" type="button">削除</button></div></article>`).join("") : `<div class="empty">区分はまだありません。上の入力欄から追加してください。</div>`;

  addListSearch(categoryList, "区分");
  enableCatalogReorder(categoryList, ids => saveCatalogOrder("categories", ids), context.toast);
  const categoryForm = async (category = {}) => {
    const result = await context.form("区分", [{ name: "name", label: "区分名", value: category.name || "", required: true }]);
    if (!result) return; await saveCategory({ id: category.id, order: category.order, ...result }); renderTestManager(root, context);
  };
  root.querySelector("#categoryCreateForm").addEventListener("submit", async (event) => { event.preventDefault(); const values = Object.fromEntries(new FormData(event.currentTarget)); await saveCategory(values); renderTestManager(root, context); });
  categoryList.querySelectorAll("[data-edit-category]").forEach((button) => button.addEventListener("click", () => categoryForm(categories.find((item) => item.id === button.dataset.editCategory))));
  categoryList.querySelectorAll("[data-delete-category]").forEach((button) => button.addEventListener("click", async () => { if (await context.confirm("この区分を削除しますか？科目は自動削除されません。")) { await removeCategory(button.dataset.deleteCategory); renderTestManager(root, context); } }));
  categoryList.querySelectorAll("[data-open-category]").forEach((button) => button.addEventListener("click", () => renderSubjectManager(root, context, categories.find((item) => item.id === button.dataset.openCategory))));
}

async function renderSubjectManager(root, context, category) {
  const subjects = (await listSubjects({ forceServer: true })).filter((item) => item.categoryId === category.id);
  root.innerHTML = `${adminHeader(category.name, "科目の登録", () => renderTestManager(root, context))}<section class="panel"><div class="panel-header"><div><h2>科目一覧</h2><p>科目を選ぶと単元の登録画面へ進みます。公開は問題編集画面で行います。</p></div><span class="chip">${subjects.length}科目</span></div><form id="subjectCreateForm" class="inline-create-form publication-unified-form"><input name="name" maxlength="100" placeholder="科目名" required><button class="primary-button" type="submit">科目を追加</button></form><div id="subjectList" class="admin-list">${subjects.length ? subjects.map((subject) => `<article class="admin-row navigation-row" data-catalog-id="${escapeHtml(subject.id)}"><button class="row-main-button" data-open-subject="${subject.id}" type="button"><span class="row-icon">📘</span><span><strong>${escapeHtml(subject.name)}</strong><small>${subject.published ? "公開中の単元あり" : "公開前"}・単元一覧へ</small></span><i>›</i></button><div class="inline-actions"><button class="secondary-button compact-button" data-edit-subject="${subject.id}" type="button">設定</button><button class="danger-button compact-button" data-delete-subject="${subject.id}" type="button">削除</button></div></article>`).join("") : `<div class="empty">この区分に科目はありません。</div>`}</div></section>`;
  bindAdminBack(root, () => renderTestManager(root, context));
  addListSearch(root.querySelector("#subjectList"), "科目");
  enableCatalogReorder(root.querySelector("#subjectList"), ids => saveCatalogOrder("subjects", ids), context.toast);
  const subjectForm = async (subject = {}) => {
    const result = await context.form("科目設定", [{ name: "name", label: "科目名", value: subject.name || "", required: true }]);
    if (!result) return; await saveSubject({ id: subject.id, categoryId: category.id, order: subject.order, published: subject.published === true, ...result }); renderSubjectManager(root, context, category);
  };
  root.querySelector("#subjectCreateForm").addEventListener("submit", async (event) => { event.preventDefault(); const values = Object.fromEntries(new FormData(event.currentTarget)); await saveSubject({ ...values, categoryId: category.id, published: false }); renderSubjectManager(root, context, category); });
  root.querySelectorAll("[data-edit-subject]").forEach((button) => button.addEventListener("click", () => subjectForm(subjects.find((item) => item.id === button.dataset.editSubject))));
  root.querySelectorAll("[data-delete-subject]").forEach((button) => button.addEventListener("click", async () => { if (await context.confirm("この科目を削除しますか？配下の単元も見えなくなります。")) { await removeSubject(button.dataset.deleteSubject); renderSubjectManager(root, context, category); } }));
  root.querySelectorAll("[data-open-subject]").forEach((button) => button.addEventListener("click", () => renderUnitManager(root, context, category, subjects.find((item) => item.id === button.dataset.openSubject))));
}

async function renderUnitManager(root, context, category, subject) {
  const units = await listUnitsWithDrafts(subject.id);
  root.innerHTML = `${adminHeader(subject.name, `${category.name} / 単元と問題`, () => renderSubjectManager(root, context, category))}<section class="panel"><div class="panel-header"><div><h2>単元一覧</h2><p>公開中の単元は保存すると学生側にも反映されます。未公開の単元は公開操作まで学生には表示されません。</p></div><span class="chip">${units.length}単元</span></div><form id="unitCreateForm" class="unit-create-form"><div class="split"><label>単元名<input name="name" required maxlength="100"></label><label>試験範囲<input name="range" maxlength="300"></label></div><div class="inline-create-form publication-unified-form"><button class="primary-button" type="submit">単元を追加</button></div></form><div id="unitList" class="admin-list">${units.length ? units.map((unit) => `<article class="admin-row unit-management-row" data-catalog-id="${escapeHtml(unit.id)}"><div><strong>${escapeHtml(unit.name)}</strong><p>${unit.published ? "公開中" : "非公開"}${unit.hasUnpublishedChanges ? " / 下書き変更あり" : ""} / 管理画面：穴埋め ${(unit.fill_blank || []).length}問 / 選択 ${(unit.quiz || []).length}問</p></div><div class="inline-actions"><button class="primary-button" data-edit-questions="${unit.id}" type="button">問題を編集</button><button class="secondary-button compact-button" data-edit-unit="${unit.id}" type="button">単元設定</button><button class="danger-button compact-button" data-delete-unit="${unit.id}" type="button">削除</button></div></article>`).join("") : `<div class="empty">単元はまだありません。</div>`}</div></section>`;
  bindAdminBack(root, () => renderSubjectManager(root, context, category));
  root.querySelector("#unitCreateForm").addEventListener("submit", async (event) => { event.preventDefault(); const values = Object.fromEntries(new FormData(event.currentTarget)); await saveUnit(subject.id, { ...values, published: false, fill_blank: [], quiz: [] }); renderUnitManager(root, context, category, subject); });
  addListSearch(root.querySelector("#unitList"), "単元・試験範囲", units.map(unit => unit.range));
  enableCatalogReorder(root.querySelector("#unitList"), ids => saveCatalogOrder("units", ids, subject.id), context.toast);
  const editSettings = async (unit) => {
    const draft = await getUnitDraft(subject.id, unit.id);
    const editable = draft ? { ...unit, ...draft, id: unit.id, published: unit.published === true } : unit;
    const result = await context.form("単元設定", [{ name: "name", label: "単元名", value: editable.name || "", required: true }, { name: "range", label: "試験範囲", value: editable.range || "" }]);
    if (!result) return;
    if (editable.published) {
      if (context.profile.studentNumber === "2510044" || context.profile.role === "staff") await publishUnitDraft(subject.id, { ...editable, ...result });
      else await requestUnitPublication(subject.id, unit.id, { ...editable, ...result });
      context.toast("単元設定を保存し、学生側へ反映しました。");
    } else {
      await saveUnitDraft(subject.id, { ...editable, ...result });
      context.toast("単元設定を保存しました。");
    }
    renderUnitManager(root, context, category, subject);
  };
  root.querySelectorAll("[data-edit-unit]").forEach((button) => button.addEventListener("click", () => editSettings(units.find((item) => item.id === button.dataset.editUnit))));
  root.querySelectorAll("[data-edit-questions]").forEach((button) => button.addEventListener("click", async () => {
    let editing = true;
    while (editing) {
      const fresh = await getUnit(subject.id, button.dataset.editQuestions);
      const draft = await getUnitDraft(subject.id, fresh.id);
      const editable = draft ? { ...fresh, ...draft, id: fresh.id, published: fresh.published === true } : fresh;
      const result = await context.unitEditor(editable, root);
      if (!result) { editing = false; break; }
      const action = result._action;
      delete result._action;
      if (action === "publish" || (fresh.published && action !== "unpublish")) {
        if (context.profile.studentNumber === "2510044" || context.profile.role === "staff") {
          await publishUnitDraft(subject.id, { ...result, id: fresh.id });
          context.toast("公開しました。");
        } else {
          await requestUnitPublication(subject.id, fresh.id, result);
          context.toast("公開申請を送信しました。");
        }
      } else if (action === "unpublish") {
        await setUnitPublication(subject.id, fresh.id, false);
        context.toast("公開を停止しました。");
      } else {
        await saveUnitDraft(subject.id, { id: fresh.id, ...result });
        context.toast("編集内容を保存しました。");
      }
    }
    await renderUnitManager(root, context, category, subject);
  }));
  root.querySelectorAll("[data-delete-unit]").forEach((button) => button.addEventListener("click", async () => { if (await context.confirm("この単元と問題を削除しますか？")) { await removeUnit(subject.id, button.dataset.deleteUnit); renderUnitManager(root, context, category, subject); } }));
}

function reportCorrectionChoiceRow(choice = "", checked = false) {
  return `<div class="report-choice-edit-row">
    <label class="report-choice-correct"><input data-correction-correct type="checkbox" ${checked ? "checked" : ""}><span>正解</span></label>
    <input data-correction-choice class="field" maxlength="500" value="${escapeHtml(choice)}" required aria-label="選択肢">
    <button type="button" data-correction-remove class="secondary-button compact-button">削除</button>
  </div>`;
}

async function openReportQuestionEditor(button, report, context, refresh) {
  const row = button.closest(".report-row");
  if (!row) return;
  const oldPanel = row.querySelector(".report-correction-panel");
  if (oldPanel) {
    oldPanel.remove();
    button.textContent = "問題・答え・解説を修正";
    return;
  }
  const panel = document.createElement("section");
  panel.className = "report-correction-panel";
  panel.setAttribute("aria-label", "修正依頼から問題を直接編集");
  panel.innerHTML = '<p class="hint">対象の問題を読み込んでいます…</p>';
  row.append(panel);
  button.textContent = "編集を閉じる";
  try {
    if (!report.subjectId || !report.unitId || !["quiz", "fill_blank"].includes(report.type)) {
      throw new Error("この修正依頼には編集できる問題の情報がありません。");
    }
    const unit = await getUnit(report.subjectId, report.unitId);
    if (!unit) throw new Error("対象の単元が見つかりません。");
    const items = Array.isArray(unit[report.type]) ? unit[report.type] : [];
    let index = Number(report.index);
    if (report.questionId) {
      const byId = items.findIndex((item) => item.id === report.questionId);
      if (byId >= 0) index = byId;
    }
    if (!Number.isInteger(index) || index < 0 || items[index]?.question !== report.question) {
      const matches = items.map((item, i) => item.question === report.question ? i : -1).filter((i) => i >= 0);
      if (matches.length === 1) {
        index = matches[0];
      } else if (!Number.isInteger(index) || index < 0 || !items[index]) {
        throw new Error("報告された問題を特定できません。テスト管理から確認してください。");
      } else {
        const accepted = await context.confirm(
          "報告時の問題文と現在の問題文が異なります。同じ問題への別の修正依頼が処理された可能性があります。現在の「" +
          items[index].question.slice(0, 80) + "」を編集してよいか確認してください。"
        );
        if (!accepted) {
          panel.remove();
          button.textContent = "問題・答え・解説を修正";
          return;
        }
      }
    }
    const original = JSON.parse(JSON.stringify(items[index]));
    const answers = Array.isArray(original.answers) && original.answers.length ? original.answers : [original.answer ?? 0];
    const questionFields = report.type === "quiz"
      ? `<div class="report-edit-choices"><div class="editor-section-heading"><strong>選択肢と正解</strong><small>正解は複数選択可</small></div>
          <div class="report-choice-edit-list">${(original.choices || []).map((choice, i) => reportCorrectionChoiceRow(choice, answers.map(Number).includes(i))).join("")}</div>
          <button class="secondary-button" data-correction-add type="button">＋ 選択肢を追加</button></div>`
      : `<label>空欄ごとの正解（1行につき1つ）<textarea name="fillAnswers" rows="4" required>${escapeHtml((original.answers || []).join("\n"))}</textarea></label>
         <label>採点後に表示する答え<input name="displayAnswer" maxlength="500" required value="${escapeHtml(original.answer || (original.answers || []).join("・"))}"></label>`;
    panel.innerHTML = `<form class="form-stack report-correction-form">
      <div class="editor-section-heading"><strong>${escapeHtml(unit.name || "単元")} / ${report.type === "quiz" ? "選択問題" : "穴埋め問題"} ${index + 1}</strong><span class="chip">修正依頼から編集</span></div>
      <p class="hint">問題文・正解・解説を直接修正できます。保存すると学生側に反映され、この依頼は「修正済み」に移ります。</p>
      <label>問題文<textarea name="question" maxlength="1000" rows="3" required>${escapeHtml(original.question || "")}</textarea></label>
      ${questionFields}
      <label>解説<textarea name="explanation" maxlength="2000" rows="4">${escapeHtml(original.explanation || "")}</textarea></label>
      <p class="status" data-correction-error role="alert"></p>
      <div class="inline-actions"><button type="button" class="secondary-button" data-correction-cancel>キャンセル</button><button type="submit" class="primary-button">修正して保存</button></div>
    </form>`;
    const form = panel.querySelector("form");
    form.querySelector("[data-correction-cancel]").addEventListener("click", () => {
      panel.remove();
      button.textContent = "問題・答え・解説を修正";
    });
    if (report.type === "quiz") {
      const rows = form.querySelector(".report-choice-edit-list");
      form.querySelector("[data-correction-add]").addEventListener("click", () => {
        if (rows.children.length >= 50) return;
        rows.insertAdjacentHTML("beforeend", reportCorrectionChoiceRow());
        rows.lastElementChild.querySelector("[data-correction-choice]").focus();
      });
      rows.addEventListener("click", (event) => {
        if (!event.target.closest("[data-correction-remove]")) return;
        if (rows.children.length <= 2) {
          form.querySelector("[data-correction-error]").textContent = "選択肢は2個以上必要です。";
          return;
        }
        event.target.closest(".report-choice-edit-row").remove();
      });
    } else {
      const answerField = form.elements.fillAnswers;
      const displayField = form.elements.displayAnswer;
      let customDisplay = (original.answer || "") !== (original.answers || []).join("・");
      answerField.addEventListener("input", () => {
        if (!customDisplay) {
          displayField.value = answerField.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join("・");
        }
      });
      displayField.addEventListener("input", () => { customDisplay = true; });
    }
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const output = form.querySelector("[data-correction-error]");
      output.textContent = "";
      try {
        const updated = {
          question: form.elements.question.value.trim(),
          explanation: form.elements.explanation.value.trim(),
        };
        if (report.type === "quiz") {
          const rows = [...form.querySelectorAll(".report-choice-edit-row")];
          updated.choices = rows.map((entry) => entry.querySelector("[data-correction-choice]").value.trim());
          updated.answers = rows.flatMap((entry, i) => entry.querySelector("[data-correction-correct]").checked ? [i] : []);
          if (updated.choices.some((choice) => !choice)) throw new Error("選択肢をすべて入力してください。");
          if (!updated.answers.length) throw new Error("正解を1つ以上選択してください。");
        } else {
          updated.answers = form.elements.fillAnswers.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          updated.answer = form.elements.displayAnswer.value.trim();
          if (!updated.answers.length) throw new Error("穴埋めの解答を入力してください。");
        }
        const submit = form.querySelector('[type="submit"]');
        submit.disabled = true;
        try {
          await applyQuestionReportCorrection({ reportId: report.id, questionIndex: index, original, updated });
          context.toast("問題を保存し、修正依頼を修正済みにしました。");
          await refresh();
        } finally {
          submit.disabled = false;
        }
      } catch (error) {
        output.textContent = error.message || "保存できませんでした。もう一度お試しください。";
      }
    });
  } catch (error) {
    panel.innerHTML = `<p class="status error" role="alert">${escapeHtml(error.message || "問題を取得できませんでした。")}</p>
      <button class="secondary-button" type="button">閉じる</button>`;
    panel.querySelector("button").addEventListener("click", () => {
      panel.remove();
      button.textContent = "問題・答え・解説を修正";
    });
  }
}

async function renderReports(root, context) {
  root.innerHTML = `${adminHeader("問題の修正依頼", "学生・管理者から届いた報告", () => renderAdminMenu(root, context))}<div class="report-view-switch" role="tablist" aria-label="修正依頼の状態"><button class="active" data-report-view="open" type="button">未対応 <b id="openReportCount">0</b></button><button data-report-view="resolved" type="button">修正済み <b id="resolvedReportCount">0</b></button></div><section class="panel"><div class="panel-header"><div><h2 id="reportListTitle">未対応の修正依頼</h2><p>「問題・答え・解説を修正」から直接編集して保存できます。内容を変更せず依頼のみ完了する場合は「修正せず対応済み」を選んでください。</p></div></div><div id="reportList" class="admin-list"><p class="empty">読み込み中…</p></div></section>`;
  bindAdminBack(root, () => renderAdminMenu(root, context));
  const reportList = root.querySelector("#reportList");
  try {
    const reports = await listQuestionReports();
    const openReports = reports.filter((item) => (item.status || "open") === "open");
    const resolvedReports = reports.filter((item) => item.status === "resolved");
    root.querySelector("#openReportCount").textContent = openReports.length;
    root.querySelector("#resolvedReportCount").textContent = resolvedReports.length;
    let selectedReportView = "open";
    let currentResolvedData = null;
    const loadCurrentResolved = async () => {
      if (currentResolvedData) return currentResolvedData;
      const targets = new Map();
      for (const item of resolvedReports) {
        if (item.subjectId && item.unitId && ["quiz", "fill_blank"].includes(item.type)) {
          targets.set(JSON.stringify([item.subjectId, item.unitId]), [item.subjectId, item.unitId]);
        }
      }
      const units = new Map(await Promise.all([...targets.entries()].map(async ([key, [subjectId, unitId]]) => {
        try { return [key, await getUnit(subjectId, unitId)]; }
        catch { return [key, null]; }
      })));
      const data = new Map();
      for (const item of resolvedReports) {
        const unit = units.get(JSON.stringify([item.subjectId, item.unitId]));
        let questionIndex = Number(item.index);
        if (item.questionId && Array.isArray(unit?.[item.type])) {
          const byId = unit[item.type].findIndex((question) => question.id === item.questionId);
          if (byId >= 0) questionIndex = byId;
        }
        const itemData = Number.isInteger(questionIndex) && questionIndex >= 0 ? unit?.[item.type]?.[questionIndex] : null;
        if (!itemData) continue;
        const answers = item.type === "quiz"
          ? (Array.isArray(itemData.answers) && itemData.answers.length ? itemData.answers : [itemData.answer])
              .map((i) => itemData.choices?.[i]).filter(Boolean).join(" / ")
          : itemData.answer || (itemData.answers || []).join("・");
        data.set(item.id, { question: itemData.question, answer: answers, explanation: itemData.explanation || "" });
      }
      currentResolvedData = data;
      return data;
    };
    const showList = async (view) => {
      selectedReportView = view;
      const resolved = view === "resolved";
      const items = resolved ? resolvedReports : openReports;
      root.querySelector("#reportListTitle").textContent = resolved ? "修正済み一覧" : "未対応の修正依頼";
      root.querySelectorAll("[data-report-view]").forEach((button) => button.classList.toggle("active", button.dataset.reportView === view));
      if (resolved && items.length) {
        reportList.innerHTML = '<div class="empty">現在の掲載内容を確認中…</div>';
        await loadCurrentResolved();
        if (selectedReportView !== view || !reportList.isConnected) return;
      }
       reportList.innerHTML = items.length ? items.map((item) => { const current = resolved ? currentResolvedData?.get(item.id) : null; return `<article class="admin-row report-row"><div><strong>${escapeHtml(item.reason)}</strong><p class="report-question">${escapeHtml(current?.question || item.question)}</p>${resolved && current ? `<div class="report-correction-summary"><strong>現在掲載されている内容</strong><p><b>答え：</b>${escapeHtml(current.answer)}</p><p><b>解説：</b>${escapeHtml(current.explanation || "解説なし")}</p></div>` : ""}${resolved && item.originalQuestion && item.originalQuestion !== item.question ? `<p class="hint"><b>報告時の問題文：</b>${escapeHtml(item.originalQuestion)}</p>` : ""}${resolved && !current && Object.prototype.hasOwnProperty.call(item, "correctedAnswer") ? `<div class="report-correction-summary"><strong>保存した修正内容</strong><p><b>答え：</b>${escapeHtml(item.correctedAnswer || "")}</p><p><b>解説：</b>${escapeHtml(item.correctedExplanation || "解説なし")}</p></div>` : ""}${item.details ? `<div class="report-details"><b>修正内容</b><p>${escapeHtml(item.details)}</p></div>` : `<p class="hint">修正内容の入力はありません。</p>`}<p>${dateText(item.createdAt)} / ${escapeHtml(item.type)} ${Number(item.index) + 1}</p><small>${escapeHtml(item.reporterName || "学生")} ${item.reporterStudentNumber ? `（${escapeHtml(item.reporterStudentNumber)}）` : ""} / ${escapeHtml(item.subjectId || "")} / ${escapeHtml(item.unitId || "")}</small></div><div class="report-actions"><span class="chip ${resolved ? "" : "danger"}">${resolved ? "修正済み" : "未対応"}</span>${resolved ? "" : `<button class="secondary-button compact-button" data-report-edit="${escapeHtml(item.id)}" type="button">問題・答え・解説を修正</button>`}<button class="${resolved ? "secondary-button" : "primary-button"} compact-button" data-report-status="${escapeHtml(item.id)}" data-next-status="${resolved ? "open" : "resolved"}" type="button">${resolved ? "未対応へ戻す" : "修正せず対応済み"}</button></div></article>`; }).join("") : `<div class="empty">${resolved ? "修正済みの依頼はありません。" : "未対応の修正依頼はありません。"}</div>`;
      reportList.querySelectorAll("[data-report-edit]").forEach((button) => button.addEventListener("click", () => {
        const report = items.find((item) => item.id === button.dataset.reportEdit);
        if (report) openReportQuestionEditor(button, report, context, () => renderReports(root, context));
      }));
      reportList.querySelectorAll("[data-report-status]").forEach((button) => button.addEventListener("click", async () => {
        try {
          context.loading(true, "修正依頼を更新中…");
          await updateQuestionReportStatus(button.dataset.reportStatus, button.dataset.nextStatus);
          context.toast(button.dataset.nextStatus === "resolved" ? "修正済み一覧へ移動しました。" : "未対応へ戻しました。");
          await renderReports(root, context);
        } catch (error) { context.toast(error.message || "状態を更新できませんでした。", true); } finally { context.loading(false); }
      }));
    };
    root.querySelectorAll("[data-report-view]").forEach((button) => button.addEventListener("click", () => showList(button.dataset.reportView)));
    showList("open");
  } catch (error) {
    reportList.innerHTML = `<div class="empty"><strong>修正依頼を読み込めませんでした</strong><p>${escapeHtml(error.message || "権限と通信状態を確認してください。")}</p><button id="retryReports" class="primary-button" type="button">再読み込み</button></div>`;
    root.querySelector("#retryReports")?.addEventListener("click", () => renderReports(root, context));
  }
}

export function parseUnitJson(text) {
  const value = JSON.parse(text);
  const source = Array.isArray(value) ? value[0] : value;
  if (!source || typeof source !== "object") throw new Error("JSONの内容を確認してください。");
  return normalizeUnitData(source);
}
import { addListSearch } from "./test-search.js?v=3";
